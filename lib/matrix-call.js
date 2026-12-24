'use strict';
/* Kite calls your phone through Matrix, the open chat network behind the Element app: a real incoming call screen on Android and
 * iPhone ("Kite · incoming audio call"), free, and without a phone number. The same call as in the app (lib/call.js), only the
 * microphone and the speaker are your phone's.
 *
 * Kite has a Matrix account of its own (its access token is kept encrypted in config.matrixBot; the password is never stored) and
 * a private chat with your account. A call is a MatrixRTC call as Element makes it:
 *   1. a LiveKit token from the call service your homeserver names (/.well-known → org.matrix.msc4143.rtc_foci, POST <service>/sfu/get)
 *   2. Kite joins that LiveKit room with an audio track (@livekit/rtc-node, loaded only for a call)
 *   3. the call membership as a state event (org.matrix.msc3401.call.member, the format matrix-js-sdk sends without sticky events)
 *   4. a "ring" notification (org.matrix.msc4075.rtc.notification): Element rings, because the room now has a call
 *   5. you pick up: Element Call joins the same LiveKit room; you hang up: you leave it. Declining sends org.matrix.msc4310.rtc.decline.
 * Not picked up within 90 s: Kite writes you the message in the chat instead. You can also write "call" to Kite there.
 * The chat is not end-to-end encrypted (Kite would need its own encryption keys for that); the audio is encrypted on the way
 * (DTLS-SRTP) and passes your homeserver's call service, like any Element call. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RING_MS = 90000;
const MEMBER = 'org.matrix.msc3401.call.member', NOTIFY = 'org.matrix.msc4075.rtc.notification', DECLINE = 'org.matrix.msc4310.rtc.decline', SLOT = 'org.matrix.msc4143.rtc.slot';
const SLOT_ID = 'm.call#ROOM';
const EXPIRES = 3600000; // our membership is valid this long unless we renew it (a crash cannot leave a "call" in the room for longer)
const FRAME = 960; // 20 ms at 48 kHz

// 16-bit mono at any rate → 48 kHz mono samples, what LiveKit sends
function to48k(pcm, rate) {
  const n = pcm.length >> 1, outN = Math.floor(n * 48000 / rate), out = new Int16Array(outN), step = rate / 48000;
  for (let o = 0; o < outN; o++) {
    const x = o * step, i = Math.floor(x), f = x - i;
    const a = pcm.readInt16LE(Math.min(n - 1, i) * 2), b = pcm.readInt16LE(Math.min(n - 1, i + 1) * 2);
    out[o] = Math.round(a + (b - a) * f);
  }
  return out;
}
// the membership Element's own calls send (matrix-js-sdk MembershipManager, legacy state events)
function membership({ user, device, service, room, created }) {
  return { application: 'm.call', call_id: '', scope: 'm.room', device_id: device, membershipID: user + ':' + device, expires: EXPIRES, 'm.call.intent': 'audio',
    focus_active: { type: 'livekit', focus_selection: 'multi_sfu' },
    foci_preferred: [{ type: 'livekit', livekit_service_url: service, livekit_alias: room }],
    ...(created ? { created_ts: created } : {}) };
}
function ringContent({ memberEvent, user, now = Date.now() }) {
  return { slot_id: SLOT_ID, 'm.mentions': { user_ids: user ? [user] : [], room: true }, notification_type: 'ring',
    'm.relates_to': { event_id: memberEvent, rel_type: 'm.reference' }, sender_ts: now, lifetime: RING_MS, msc4354_sticky_key: SLOT_ID, 'm.call.intent': 'audio' };
}
const stateKeyOf = (user, device) => '_' + user + '_' + device + '_m.call';
const validUser = u => /^@[a-z0-9._=\-/+]+:[a-z0-9.\-]+(:\d+)?$/i.test(String(u || ''));

module.exports = function matrixCall({ config, save, encrypt, decrypt, settings, startCall, busy, log = () => {}, avatarFile, LK, fetchImpl, ringMs }) {
  const F = fetchImpl || fetch, RING = ringMs || RING_MS; // both only differ in tests
  const lk = () => { // a native library: loaded with the first call, not with Kite
    if (LK) return LK();
    const m = require('@livekit/rtc-node');
    // it logs every step at debug level unless NODE_ENV is production: only warnings into Kite's log
    for (const k of Object.keys(require.cache)) if (/rtc-node[\\/]dist[\\/]log\.cjs$/.test(k)) try { require.cache[k].exports.log.level = 'warn'; } catch {}
    return m;
  };
  const M = { error: '', synced: false, since: null, stopped: true, ctl: null, tries: 0, retry: null, userIn: '', encrypted: false, focus: null, state: 'idle', lastText: '' };
  let live = null;
  const L = () => config.matrixBot || null;
  const tok = () => { try { return L() && L().token ? decrypt(L().token) : ''; } catch { return ''; } };
  const set = () => settings() || {};
  const userId = () => set().user || '';
  const txn = () => 'kite' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
  const E = encodeURIComponent;

  async function mx(method, p, body, o = {}) {
    const base = o.hs || (L() && L().hs); if (!base) throw new Error('Kite has no Matrix account yet');
    const url = base + (p.startsWith('/_matrix') ? p : '/_matrix/client/v3' + p);
    for (let attempt = 0; ; attempt++) {
      const r = await F(url, { method, headers: { ...(o.noAuth ? {} : { authorization: 'Bearer ' + (o.token || tok()) }), ...(body !== undefined ? { 'content-type': o.type || 'application/json' } : {}) },
        body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body), signal: o.signal || AbortSignal.timeout(o.timeout || 20000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return j;
      if (r.status === 429 && attempt < 2) { await new Promise(res => setTimeout(res, Math.min(5000, j.retry_after_ms || 1000))); continue; }
      const e = new Error(r.status === 401 ? 'Matrix does not accept Kite’s login anymore. Connect it again under Settings → Calls.' : j.error || 'Matrix: HTTP ' + r.status);
      e.status = r.status; e.code = j.errcode; throw e;
    }
  }
  async function post(url, body) {
    const r = await F(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('The call service refused (' + (j.error || j.errcode || 'HTTP ' + r.status) + ')');
    return j;
  }

  /* ── finding the server and its call service ── */
  async function wellKnown(name) {
    try { const r = await F('https://' + name + '/.well-known/matrix/client', { signal: AbortSignal.timeout(10000) }); if (r.ok) return await r.json(); } catch {}
    return null;
  }
  async function discover(server) {
    let s = String(server || '').trim().replace(/\/+$/, '');
    if (s.startsWith('@')) s = s.slice(s.indexOf(':') + 1);
    if (/^https?:\/\//i.test(s)) return s;
    if (!/^[a-z0-9.\-]+(:\d+)?$/i.test(s)) throw new Error('That is not a Matrix server name (for example matrix.org)');
    const wk = await wellKnown(s);
    return (wk && wk['m.homeserver'] && wk['m.homeserver'].base_url ? wk['m.homeserver'].base_url : 'https://' + s).replace(/\/+$/, '');
  }
  async function findFocus() {
    const name = L().user.slice(L().user.indexOf(':') + 1);
    const pick = list => (Array.isArray(list) ? list : []).find(t => t && (t.type === 'livekit' || t.type === 'm.livekit') && typeof t.livekit_service_url === 'string');
    const wk = await wellKnown(name);
    let f = pick(wk && wk['org.matrix.msc4143.rtc_foci']);
    if (!f) f = pick(((await mx('GET', '/_matrix/client/v1/rtc/transports').catch(() => null)) || {}).rtc_transports);
    if (!f) throw new Error('Your Matrix server (' + name + ') offers no call service, so Element calls cannot work there. matrix.org has one.');
    return M.focus = f.livekit_service_url.replace(/\/+$/, '');
  }

  /* ── the account ── */
  async function connect({ server, user, password, token } = {}) {
    user = String(user || '').trim();
    if (!password && !token) throw new Error('Enter the password of Kite’s Matrix account');
    const hs = await discover(server || (user.includes(':') ? user : 'matrix.org'));
    let r;
    if (password) {
      if (!user) throw new Error('Enter Kite’s Matrix user name (for example @kite-calls:matrix.org)');
      r = await mx('POST', '/login', { type: 'm.login.password', identifier: { type: 'm.id.user', user: user.startsWith('@') ? user : user.replace(/^@/, '') }, password, initial_device_display_name: 'Kite calls' }, { hs, noAuth: true })
        .catch(e => { throw e.status === 403 ? new Error('Matrix says the user name or password is wrong') : e; });
    } else {
      const w = await mx('GET', '/account/whoami', undefined, { hs, token });
      r = { access_token: token, user_id: w.user_id, device_id: w.device_id };
    }
    if (!r.device_id) throw new Error('Matrix did not give Kite a device');
    if (validUser(userId()) && userId() === r.user_id) throw new Error('That is your own account. Kite needs a second account of its own to call you.');
    const old = L(), oldTok = tok();
    hangup(); stopSync();
    config.matrixBot = { hs, user: r.user_id, device: r.device_id, token: encrypt(r.access_token) };
    if (old && old.user === r.user_id) { if (old.room) { config.matrixBot.room = old.room; config.matrixBot.roomUser = old.roomUser; } if (old.avatar) config.matrixBot.avatar = old.avatar; }
    save();
    if (old && oldTok && old.device !== r.device_id && password) mx('POST', '/logout', {}, { hs: old.hs, token: oldTok }).catch(() => {});
    M.error = ''; M.focus = null;
    await profile().catch(e => log('matrix profile: ' + e.message));
    await findFocus();
    if (validUser(userId())) await chat(userId()).catch(e => { M.error = e.message; });
    boot();
  }
  async function profile() {
    const me = L();
    await mx('PUT', '/profile/' + E(me.user) + '/displayname', { displayname: 'Kite' });
    if ((me.avatar && me.named === 'Kite') || !avatarFile) { me.named = 'Kite'; save(); return; }
    const png = fs.readFileSync(avatarFile);
    const up = await mx('POST', '/_matrix/media/v3/upload?filename=kite.png', png, { type: 'image/png', timeout: 30000 });
    await mx('PUT', '/profile/' + E(me.user) + '/avatar_url', { avatar_url: up.content_uri });
    me.avatar = up.content_uri; me.named = 'Kite'; save();
  }
  // the private chat with you: made once (an invitation you accept in Element), or the one you started with Kite
  async function chat(user) {
    if (!validUser(user)) throw new Error('A Matrix account looks like @name:matrix.org');
    const me = L(); if (!me) throw new Error('Connect Kite’s Matrix account first');
    if (user === me.user) throw new Error('That is Kite’s own account. Enter yours.');
    if (me.room && me.roomUser === user) {
      const st = await mx('GET', '/rooms/' + E(me.room) + '/state/m.room.member/' + E(user)).catch(() => null);
      if (st && (st.membership === 'join' || st.membership === 'invite')) { M.userIn = st.membership; return me.room; }
      if (st && st.membership === 'leave') { // you left the chat: invite you again
        await mx('POST', '/rooms/' + E(me.room) + '/invite', { user_id: user }).then(() => { M.userIn = 'invite'; }).catch(() => {});
        if (M.userIn === 'invite') return me.room;
      }
    }
    const r = await mx('POST', '/createRoom', { preset: 'trusted_private_chat', is_direct: true, invite: [user], visibility: 'private' });
    me.room = r.room_id; me.roomUser = user; save(); M.userIn = 'invite'; M.encrypted = false;
    const direct = await mx('GET', '/user/' + E(me.user) + '/account_data/m.direct').catch(() => ({}));
    await mx('PUT', '/user/' + E(me.user) + '/account_data/m.direct', { ...direct, [user]: [r.room_id] }).catch(() => {});
    await mx('GET', '/rooms/' + E(r.room_id) + '/state/m.room.encryption/').then(() => { M.encrypted = true; }).catch(() => {});
    restartSync();
    return r.room_id;
  }
  function forget() {
    hangup(); stopSync();
    const me = L(), t = tok();
    if (me && t) mx('POST', '/logout', {}, { hs: me.hs, token: t }).catch(() => {});
    delete config.matrixBot; save();
    Object.assign(M, { error: '', synced: false, since: null, userIn: '', focus: null, encrypted: false });
  }

  /* ── listening to the chat (one long poll at a time): your answer to the invitation, "call", declines, leaving ── */
  function stopSync() { M.stopped = true; clearTimeout(M.retry); if (M.ctl) try { M.ctl.abort(); } catch {} M.ctl = null; M.synced = false; }
  function restartSync() { if (M.stopped) return; stopSync(); M.stopped = false; M.since = null; loop(); }
  function boot() {
    if (!tok()) return;
    stopSync(); M.stopped = false; M.since = null; loop();
    cleanup().catch(() => {});
    if (L().named !== 'Kite') profile().catch(e => log('matrix profile: ' + e.message)); // set up when the app was called Chorus: the new name and picture, once
  }
  async function cleanup() { // a membership left behind by a crash would show a call in the chat that nobody is in
    const me = L(); if (!me || !me.room || live) return;
    const c = await mx('GET', '/rooms/' + E(me.room) + '/state/' + MEMBER + '/' + E(stateKeyOf(me.user, me.device))).catch(() => null);
    if (c && c.application) await mx('PUT', '/rooms/' + E(me.room) + '/state/' + MEMBER + '/' + E(stateKeyOf(me.user, me.device)), {}).catch(() => {});
  }
  const FILTER = JSON.stringify({ presence: { types: [] }, account_data: { types: [] },
    room: { timeline: { limit: 30, types: ['m.room.message', 'm.room.member', MEMBER, DECLINE, 'm.room.encryption'] }, state: { types: ['m.room.member', MEMBER, 'm.room.encryption'], lazy_load_members: true }, ephemeral: { types: [] }, account_data: { types: [] } } });
  async function loop() {
    while (!M.stopped && tok()) {
      const first = !M.since, ctl = M.ctl = new AbortController(), t = setTimeout(() => ctl.abort(), first ? 30000 : 45000);
      try {
        const q = '?filter=' + E(FILTER) + (first ? '&timeout=0' : '&timeout=30000&since=' + E(M.since));
        const r = await mx('GET', '/sync' + q, undefined, { signal: ctl.signal });
        clearTimeout(t); if (M.stopped || M.ctl !== ctl) return;
        M.since = r.next_batch; M.synced = true; M.tries = 0; if (!/login|account/i.test(M.error)) M.error = '';
        handle(r, first);
      } catch (e) {
        clearTimeout(t); if (M.stopped || M.ctl !== ctl) return;
        M.synced = false;
        if (e.status === 401) { M.error = e.message; M.stopped = true; return; }
        if (e.name !== 'AbortError') M.error = 'Matrix is not reachable right now (' + e.message + ')';
        await new Promise(res => { M.retry = setTimeout(res, Math.min(60000, 2000 * 2 ** M.tries++)); });
      }
    }
  }
  function handle(r, first) {
    const me = L(); if (!me) return;
    const rooms = r.rooms || {}, user = userId();
    // you started a chat with Kite (or invited it): it joins, and that becomes the chat it calls you in
    for (const [id, inv] of Object.entries(rooms.invite || {})) {
      const ev = ((inv.invite_state || {}).events || []).find(e => e.type === 'm.room.member' && e.state_key === me.user);
      if (!ev || !user || ev.sender !== user) continue;
      mx('POST', '/join/' + E(id), {}).then(() => { me.room = id; me.roomUser = user; save(); M.userIn = 'join'; restartSync(); }).catch(e => log('matrix join: ' + e.message));
    }
    const room = me.room && rooms.join && rooms.join[me.room]; if (!room) return;
    const evs = [...((room.state || {}).events || []), ...((room.timeline || {}).events || [])];
    for (const ev of evs) {
      if (ev.type === 'm.room.member' && ev.state_key === user) M.userIn = (ev.content || {}).membership || '';
      else if (ev.type === 'm.room.encryption') M.encrypted = true;
    }
    if (first) return; // what happened before Kite started: seen, not acted on
    for (const ev of (room.timeline || {}).events || []) {
      if (ev.sender !== user) continue;
      if (ev.type === DECLINE && live && live.notify && ((ev.content || {})['m.relates_to'] || {}).event_id === live.notify) live.fail(new Error('declined'));
      else if (ev.type === MEMBER && live) { if ((ev.content || {}).application) live.picked(); else if (live.session) live.session.end('you'); }
      else if (ev.type === 'm.room.message' && !live) {
        const body = String((ev.content || {}).body || '');
        if (/\b(call|anruf|ruf|anrufen|phone|telefon|ring)/i.test(body) && body.length < 120) ring({}).catch(e => text(e.message).catch(() => {}));
      }
    }
  }
  async function text(body) {
    const me = L(); if (!me || !me.room) throw new Error('No chat with you yet');
    await mx('PUT', '/rooms/' + E(me.room) + '/send/m.room.message/' + txn(), { msgtype: 'm.text', body: String(body).slice(0, 4000) });
  }

  /* ── a call ── */
  async function ready() {
    if (!tok()) throw new Error('Kite has no Matrix account yet. Set it up under Settings → Calls → “Kite calls your phone”.');
    const user = userId(); if (!validUser(user)) throw new Error('Kite does not know your Matrix account. Enter it under Settings → Calls.');
    const me = L(); if (!me.room || me.roomUser !== user) await chat(user);
    if (M.userIn !== 'join') { const st = await mx('GET', '/rooms/' + E(me.room) + '/state/m.room.member/' + E(user)).catch(() => null); M.userIn = st ? st.membership : M.userIn; }
    if (M.userIn !== 'join') throw new Error(M.userIn === 'invite' ? 'Accept Kite’s chat invitation in Element first (it waits in your chat list).' : 'You are not in the chat with Kite. Enter your Matrix account again under Settings → Calls.');
    if (M.encrypted) throw new Error('The chat with Kite is end-to-end encrypted, and Kite cannot take part in encrypted calls. Enter your account again under Settings → Calls to get a new chat.');
    return { me, user };
  }
  async function ring(o = {}) {
    for (let i = 0; i < 40 && live && live.ending; i++) await new Promise(r => setTimeout(r, 50)); // the last call is still hanging up
    if (live) throw new Error('Kite is on a phone call already');
    if (busy()) throw new Error('A call is running in the app already');
    const { me: acc, user } = await ready();
    const lkm = lk();
    const me = live = { gone: false, lk: null, source: null, queue: [], playing: null, gen: 0, session: null, notify: null, joined: false, reader: null, hearSid: '', tick: null, renew: null, timers: [] };
    M.state = 'ringing';
    let answered = () => {}, failed = () => {};
    const waiting = new Promise((ok, no) => { answered = ok; failed = no; });
    me.picked = () => answered(); me.fail = e => failed(e);
    const key = stateKeyOf(acc.user, acc.device), memberPath = '/rooms/' + E(acc.room) + '/state/' + MEMBER + '/' + E(key);
    me.leave = () => mx('PUT', memberPath, {}).catch(() => mx('PUT', memberPath, {}).catch(e => log('matrix leave: ' + e.message)));
    try {
      const service = M.focus || await findFocus();
      const oid = await mx('POST', '/user/' + E(acc.user) + '/openid/request_token', {});
      const sfu = await post(service + '/sfu/get', { room: acc.room, openid_token: oid, device_id: acc.device });
      if (!sfu.url || !sfu.jwt) throw new Error('The call service sent no LiveKit address');
      const room = me.lk = new lkm.Room();
      room.on(lkm.RoomEvent.ParticipantConnected, () => me.picked());
      room.on(lkm.RoomEvent.TrackSubscribed, (track, pub, p) => { me.picked(); if (track.kind === lkm.TrackKind.KIND_AUDIO) hear(me, lkm, track); });
      room.on(lkm.RoomEvent.ParticipantDisconnected, () => { if (!room.remoteParticipants.size && me.session) me.session.end('you'); });
      room.on(lkm.RoomEvent.Disconnected, () => { if (me.session) me.session.end('gone'); else me.fail(new Error('the call service closed the connection')); });
      await room.connect(sfu.url, sfu.jwt, { autoSubscribe: true, dynacast: false });
      if (me.gone) throw new Error('hung up');
      me.source = new lkm.AudioSource(48000, 1, 1000);
      const track = lkm.LocalAudioTrack.createAudioTrack('microphone', me.source), po = new lkm.TrackPublishOptions();
      po.source = lkm.TrackSource.SOURCE_MICROPHONE;
      await room.localParticipant.publishTrack(track, po);
      await mx('PUT', '/rooms/' + E(acc.room) + '/state/' + SLOT + '/' + E(SLOT_ID), { status: 'open', application: { type: 'm.call' } }).catch(() => {}); // newer clients want the slot open
      const content = membership({ user: acc.user, device: acc.device, service, room: acc.room });
      const sent = await mx('PUT', memberPath, content); me.joined = true;
      const created = Date.now();
      me.renew = setInterval(() => mx('PUT', memberPath, { ...content, created_ts: created, expires: EXPIRES + (Date.now() - created) }).catch(() => {}), EXPIRES * 0.75);
      const n = await mx('PUT', '/rooms/' + E(acc.room) + '/send/' + NOTIFY + '/' + txn(), ringContent({ memberEvent: sent.event_id, user }));
      me.notify = n.event_id;
      if (room.remoteParticipants.size) me.picked();
      const timer = setTimeout(() => me.fail(new Error('missed')), RING); me.timers.push(timer);
      await waiting;
    } catch (e) {
      const why = e.message;
      drop(me);
      if (why === 'hung up') return;
      if (why === 'missed' || why === 'declined') {
        text(o.missed || ((why === 'declined' ? 'Call declined. ' : 'You missed a call from Kite. ') + (o.say ? '\n\n' + o.say : ''))).catch(() => {});
        throw new Error(why === 'declined' ? 'You declined the call. Kite left you the message in the chat.' : 'You did not pick up. Kite left you a message in the Element chat.');
      }
      throw new Error('Kite could not start the call (' + why + ')');
    }
    if (me.gone) return;
    talk(me, lkm, o);
  }
  // what you say: LiveKit hands it over as 16 kHz mono; the newest audio track you publish is the one Kite listens to
  function hear(me, lkm, track) {
    if (me.gone) return;
    me.hearSid = track.sid;
    if (me.reader) me.reader.cancel().catch(() => {});
    const reader = me.reader = new lkm.AudioStream(track, { sampleRate: 16000, numChannels: 1 }).getReader();
    (async () => {
      try {
        for (;;) {
          const { value: f, done } = await reader.read();
          if (done || me.gone || me.hearSid !== track.sid) break;
          if (me.session) { me.session.audioIn(Buffer.from(f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength))); me.fed = Date.now(); }
        }
      } catch (e) { if (!me.gone) log('matrix audio in: ' + e.message); }
      reader.cancel().catch(() => {});
    })();
  }
  function talk(me, lkm, o) {
    M.state = 'talking';
    async function pump() {
      if (me.pumping) return; me.pumping = true;
      try {
        while (!me.gone && me.queue.length) {
          const j = me.playing = me.queue.shift(), gen = me.gen;
          for (let i = 0; i < j.pcm.length && gen === me.gen && !me.gone; i += FRAME) {
            const buf = new Int16Array(FRAME); buf.set(j.pcm.subarray(i, Math.min(j.pcm.length, i + FRAME)));
            await me.source.captureFrame(new lkm.AudioFrame(buf, 48000, 1, FRAME));
          }
          if (gen === me.gen && !me.gone) await me.source.waitForPlayout().catch(() => {});
          if (gen === me.gen) { me.playing = null; if (me.session) me.session.played(j.seq); }
        }
      } catch (e) { if (!me.gone) log('matrix audio out: ' + e.message); }
      me.pumping = false;
      if (!me.gone && me.queue.length) pump();
    }
    const io = { via: 'element', session: null, muted: false,
      send(m) {
        if (m.t === 'stop') { me.gen++; const left = [me.playing, ...me.queue].filter(Boolean); me.queue = []; me.playing = null; try { me.source.clearQueue(); } catch {} for (const j of left) if (me.session) me.session.played(j.seq); }
        else if (m.t === 'ended') { me.session = null; me.ending = true; setTimeout(() => drop(me), m.reason === 'you' || m.reason === 'gone' ? 0 : 600); }
      },
      audio(seq, pcm, rate) { if (me.gone) return; me.queue.push({ seq, pcm: to48k(pcm, rate) }); pump(); } };
    // a muted microphone sends nothing: silence fills the gap, so the call hears that you have finished
    me.fed = Date.now();
    me.tick = setInterval(() => { const lag = Date.now() - (me.fed || 0); if (me.session && lag > 120) { me.session.audioIn(Buffer.alloc(Math.min(3200, Math.floor(lag / 20) * 640))); me.fed = Date.now(); } }, 60);
    const de = /^de/i.test(o.lang || '') || /[äöüß]|\b(und|ist|die|der|das|fertig)\b/i.test(o.say || '');
    me.session = startCall(io, { chat: o.chat || '', say: o.say || (de ? 'Hallo, hier ist Kite.' : 'Hi, this is Kite.'), ...(o.sayLang ? { sayLang: o.sayLang } : {}), ...(o.relay ? { relay: o.relay } : {}) });
  }
  function drop(me) {
    if (!me || me.gone) return; me.gone = true;
    clearInterval(me.tick); clearInterval(me.renew); for (const t of me.timers) clearTimeout(t);
    try { me.fail(new Error('hung up')); } catch {}
    try { if (me.reader) me.reader.cancel().catch(() => {}); } catch {}
    const room = me.lk, src = me.source;
    (async () => { try { if (room) await room.disconnect(); } catch {} try { if (src) await src.close(); } catch {} })();
    if (me.joined) me.leave();
    if (live === me) { live = null; M.state = 'idle'; }
  }
  function hangup(why) { const me = live; if (!me) return; if (me.session) me.session.end(why ? 'error' : 'you', why || ''); drop(me); }

  const status = () => {
    const me = L();
    return { available: true, hasLogin: !!tok(), connected: M.synced, bot: me ? me.user : '', server: me ? me.hs : '', user: userId(), room: me && me.roomUser === userId() ? me.room || '' : '',
      inChat: M.userIn, encrypted: M.encrypted, error: M.error, state: M.state, ready: !!(tok() && me && me.room && me.roomUser === userId() && M.userIn === 'join' && !M.encrypted) };
  };
  function stop() { stopSync(); if (live) drop(live); }
  return { status, connect, forget, chat, ring, hangup, boot, stop, text };
};
module.exports._parts = { to48k, membership, ringContent, stateKeyOf, validUser, RING_MS, MEMBER, NOTIFY, DECLINE };
