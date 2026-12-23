'use strict';
/* Chorus calls you on Discord. A bot of your own (its token from the Discord Developer Portal, kept encrypted in config.discordBot)
 * joins a voice channel and talks with you there: the same call as in the app (lib/call.js), only the microphone and the speaker are
 * Discord's. Discord does not let bots ring a person directly, so "calling" means: the bot joins the voice channel you are in, or it
 * joins its channel and sends you a direct message with the link, which makes Discord notify you like for any message.
 * You can also write "call" to the bot in a direct message, and it comes.
 * No discord.js: a small gateway connection of our own (identify, heartbeat, voice state), and @discordjs/voice for the voice part
 * (Opus through opusscript, Discord's end-to-end encryption through @snazzah/davey). */
const { Readable } = require('stream');
const WebSocket = require('ws');

const API = 'https://discord.com/api/v10';
const INTENTS = (1 << 0) | (1 << 7) | (1 << 12); // guilds, voice states, direct messages: none of them needs approval
const PERMS = String((1 << 10) | (1 << 11) | (1 << 20) | (1 << 21) | (1 << 25)); // see channels, write, connect, speak, voice activity
const RING_MS = 90000;

// 16-bit mono at any rate → 48 kHz stereo, what Discord plays
function to48kStereo(pcm, rate) {
  const n = pcm.length >> 1, outN = Math.floor(n * 48000 / rate), out = Buffer.alloc(outN * 4), step = rate / 48000;
  for (let o = 0; o < outN; o++) {
    const x = o * step, i = Math.floor(x), f = x - i;
    const a = pcm.readInt16LE(Math.min(n - 1, i) * 2), b = pcm.readInt16LE(Math.min(n - 1, i + 1) * 2), v = Math.round(a + (b - a) * f);
    out.writeInt16LE(v, o * 4); out.writeInt16LE(v, o * 4 + 2);
  }
  return out;
}
// 48 kHz mono → 16 kHz mono (three samples become one), what the speech models hear
function to16k(pcm) {
  const n = Math.floor((pcm.length >> 1) / 3), out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) out.writeInt16LE(Math.round((pcm.readInt16LE(i * 6) + pcm.readInt16LE(i * 6 + 2) + pcm.readInt16LE(i * 6 + 4)) / 3), i * 2);
  return out;
}

module.exports = function discordCall({ config, save, encrypt, decrypt, settings, startCall, busy, log = () => {} }) {
  const voice = require('@discordjs/voice'); // throws when it is not installed: lib/call.js then says so
  const prism = require('prism-media');
  const D = { ws: null, hb: null, seq: null, ready: false, me: null, app: null, owner: null, error: '', guilds: new Map(), adapters: new Map(), retry: null, tries: 0, stopped: true, state: 'idle', where: null, waiters: new Set() };
  let live = null; // the call that is on: { conn, player, session, ... }
  const token = () => { try { return config.discordBot && config.discordBot.token ? decrypt(config.discordBot.token) : ''; } catch { return ''; } };
  const set = () => settings() || {};

  async function rest(method, path, body, tok = token()) {
    const r = await fetch(API + path, { method, headers: { authorization: 'Bot ' + tok, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(r.status === 401 ? 'Discord does not accept this bot token' : j.message || 'Discord: HTTP ' + r.status); e.status = r.status; e.code = j.code; throw e; }
    return j;
  }

  /* ── the gateway: who is where ── */
  const send = p => { if (D.ws && D.ws.readyState === 1) { try { D.ws.send(JSON.stringify(p)); return true; } catch {} } return false; };
  function close(why) {
    clearInterval(D.hb); D.hb = null; D.ready = false;
    const w = D.ws; D.ws = null; if (w) { w.removeAllListeners(); w.on('error', () => {}); try { w.close(); } catch {} }
    if (why) D.error = why;
  }
  function open() {
    if (D.ws || D.stopped || !token()) return;
    const ws = D.ws = new WebSocket('wss://gateway.discord.gg/?v=10&encoding=json');
    ws.on('message', raw => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.s != null) D.seq = m.s;
      if (m.op === 10) { // hello
        clearInterval(D.hb); D.hb = setInterval(() => send({ op: 1, d: D.seq }), m.d.heartbeat_interval);
        send({ op: 2, d: { token: token(), intents: INTENTS, properties: { os: process.platform, browser: 'chorus', device: 'chorus' } } });
      } else if (m.op === 1) send({ op: 1, d: D.seq });
      else if (m.op === 7 || m.op === 9) { close(); again(1500); }
      else if (m.op === 0) dispatch(m.t, m.d || {});
    });
    ws.on('close', code => {
      if (D.ws !== ws) return;
      const fatal = code === 4004 ? 'Discord does not accept this bot token' : code === 4014 ? 'Discord refused the bot’s permissions (intents)' : '';
      close(fatal || ''); if (live) hangup('Discord closed the connection.');
      if (fatal) { D.stopped = true; return; }
      again();
    });
    ws.on('error', e => { if (D.ws === ws && !D.ready) D.error = 'Could not reach Discord (' + e.message + ')'; });
  }
  function again(ms) { clearTimeout(D.retry); if (D.stopped) return; D.retry = setTimeout(open, ms || Math.min(60000, 2000 * 2 ** D.tries++)); if (D.retry.unref) D.retry.unref(); }
  function guildOf(id) { let g = D.guilds.get(id); if (!g) D.guilds.set(id, g = { id, name: '', channels: [], voice: new Map() }); return g; }
  function dispatch(t, d) {
    if (t === 'READY') { D.ready = true; D.error = ''; D.tries = 0; D.me = { id: d.user.id, name: d.user.global_name || d.user.username }; D.guilds.clear(); for (const g of d.guilds || []) guildOf(g.id); }
    else if (t === 'GUILD_CREATE') {
      const g = guildOf(d.id); g.name = d.name || ''; g.voice.clear();
      g.channels = (d.channels || []).filter(c => c.type === 2).sort((a, b) => (a.position || 0) - (b.position || 0)).map(c => ({ id: c.id, name: c.name }));
      for (const v of d.voice_states || []) if (v.channel_id) g.voice.set(v.user_id, v.channel_id);
    }
    else if (t === 'GUILD_DELETE') D.guilds.delete(d.id);
    else if (t === 'CHANNEL_CREATE' || t === 'CHANNEL_UPDATE') { if (d.guild_id && d.type === 2) { const g = guildOf(d.guild_id); g.channels = [...g.channels.filter(c => c.id !== d.id), { id: d.id, name: d.name }]; } }
    else if (t === 'CHANNEL_DELETE') { if (d.guild_id) { const g = guildOf(d.guild_id); g.channels = g.channels.filter(c => c.id !== d.id); } }
    else if (t === 'VOICE_STATE_UPDATE') {
      if (!d.guild_id) return;
      const g = guildOf(d.guild_id); if (d.channel_id) g.voice.set(d.user_id, d.channel_id); else g.voice.delete(d.user_id);
      if (D.me && d.user_id === D.me.id) { const a = D.adapters.get(d.guild_id); if (a) a.onVoiceStateUpdate(d); }
      for (const w of [...D.waiters]) w(d);
    }
    else if (t === 'VOICE_SERVER_UPDATE') { const a = D.adapters.get(d.guild_id); if (a) a.onVoiceServerUpdate(d); }
    else if (t === 'MESSAGE_CREATE') { // "call" in a direct message to the bot: it comes
      if (d.guild_id || !d.author || d.author.bot || d.author.id !== userId()) return;
      if (/\b(call|anruf|ruf|anrufen|phone|telefon)/i.test(d.content || '')) ring({}).catch(e => dm(e.message).catch(() => {}));
    }
  }
  const userId = () => set().user || (D.owner && D.owner.id) || '';
  const whereIs = uid => { for (const g of D.guilds.values()) { const c = g.voice.get(uid); if (c) return { guild: g.id, channel: c }; } return null; };
  async function dm(text) {
    const uid = userId(); if (!uid) throw new Error('Chorus does not know which Discord account is yours');
    const ch = await rest('POST', '/users/@me/channels', { recipient_id: uid });
    await rest('POST', '/channels/' + ch.id + '/messages', { content: String(text).slice(0, 1900) });
  }

  /* ── the token ── */
  async function identify(tok) {
    const me = await rest('GET', '/users/@me', null, tok);
    const app = await rest('GET', '/oauth2/applications/@me', null, tok).catch(() => null);
    D.me = { id: me.id, name: me.global_name || me.username };
    D.app = app ? app.id : me.id;
    D.owner = app && app.owner ? { id: app.owner.id, name: app.owner.global_name || app.owner.username } : null;
  }
  async function connect(tok) {
    if (tok) {
      if (!/^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/.test(tok)) throw new Error('That does not look like a bot token. Copy it from the Bot page of your application (Reset Token).');
      await identify(tok);
      config.discordBot = { token: encrypt(tok) }; save();
    } else if (!token()) throw new Error('Paste the bot token first');
    else await identify(token());
    D.stopped = false; D.error = ''; D.tries = 0; close(); open();
    for (let i = 0; i < 40 && !D.ready && !D.stopped; i++) await new Promise(r => setTimeout(r, 250));
    if (!D.ready) throw new Error(D.error || 'Discord did not answer');
    await new Promise(r => setTimeout(r, 600)); // the servers arrive right after
  }
  function forget() { hangup(); D.stopped = true; clearTimeout(D.retry); close(); delete config.discordBot; save(); D.me = D.app = D.owner = null; D.error = ''; D.guilds.clear(); }
  function boot() { if (!token()) return; D.stopped = false; identify(token()).catch(e => { D.error = e.message; }).finally(() => { if (!/does not accept/.test(D.error)) open(); }); }

  /* ── a call ── */
  function target() {
    const uid = userId(), at = uid && whereIs(uid);
    if (at) return { ...at, there: true }; // you sit in a voice channel already: the bot joins you
    const s = set(), g = (s.guild && D.guilds.get(s.guild)) || [...D.guilds.values()].find(x => x.channels.length) || null;
    if (!g) return null;
    const ch = g.channels.find(c => c.id === s.channel) || g.channels[0];
    return ch ? { guild: g.id, channel: ch.id, there: false } : null;
  }
  async function ring(o = {}) {
    if (!token()) throw new Error('No Discord bot is connected. Add its token under Settings → Calls.');
    if (!D.ready) { D.stopped = false; open(); for (let i = 0; i < 32 && !D.ready; i++) await new Promise(r => setTimeout(r, 250)); if (!D.ready) throw new Error(D.error || 'Discord is not reachable right now'); }
    if (live) throw new Error('Chorus is on a Discord call already');
    if (busy()) throw new Error('A call is running in the app already');
    const uid = userId(); if (!uid) throw new Error('Chorus does not know which Discord account is yours. Enter your user ID under Settings → Calls.');
    const t = target();
    if (!t) throw new Error(D.guilds.size ? 'The bot sees no voice channel it can join' : 'The bot is in no server yet. Invite it with the link under Settings → Calls.');
    const g = D.guilds.get(t.guild), name = (g.channels.find(c => c.id === t.channel) || {}).name || 'voice';
    D.state = 'ringing'; D.where = { guild: g.name, channel: name };
    const conn = voice.joinVoiceChannel({ channelId: t.channel, guildId: t.guild, selfDeaf: false, selfMute: false,
      adapterCreator: methods => { D.adapters.set(t.guild, methods); return { sendPayload: p => send(p), destroy: () => D.adapters.delete(t.guild) }; } });
    const me = live = { conn, guild: t.guild, channel: t.channel, session: null, player: null, queue: [], playing: null, tick: null, sub: null, dec: null, gone: false };
    try {
      await voice.entersState(conn, voice.VoiceConnectionStatus.Ready, 20000);
      if (!t.there) {
        const link = 'https://discord.com/channels/' + t.guild + '/' + t.channel, de = /^de/i.test(o.lang || '');
        await dm(o.relay ? (de ? 'Chorus ruft an: **' + o.relay.from + '** möchte mit dir sprechen. Komm in den Sprachkanal **' + name + '**: ' + link : 'Chorus is calling you: **' + o.relay.from + '** wants to talk to you. Join the voice channel **' + name + '**: ' + link)
          : 'Chorus is calling you. Join the voice channel **' + name + '** to talk: ' + link).catch(e => log('discord dm: ' + e.message));
        await new Promise((ok, no) => {
          const w = d => { if (d.user_id === uid && d.channel_id === t.channel) { done(); ok(); } };
          const timer = setTimeout(() => { done(); no(new Error('missed')); }, RING_MS);
          const iv = setInterval(() => { if (me.gone) { done(); no(new Error('hung up')); } }, 300);
          const done = () => { clearTimeout(timer); clearInterval(iv); D.waiters.delete(w); };
          D.waiters.add(w);
          if (g.voice.get(uid) === t.channel) { done(); ok(); }
        });
      }
    } catch (e) {
      const missed = e.message === 'missed';
      drop(me);
      if (missed) { dm(o.missed || ('You missed a call from Chorus.' + (o.say ? '\n\n' + o.say : ''))).catch(() => {}); throw new Error('You did not pick up. Chorus left you a message on Discord.'); }
      if (e.message === 'hung up') return;
      throw new Error('Chorus could not join the voice channel (' + (e.message || 'timeout') + '). Check that the bot may connect and speak there.');
    }
    if (me.gone) return;
    talk(me, uid, o);
  }
  function talk(me, uid, o) {
    D.state = 'talking';
    const player = me.player = voice.createAudioPlayer({ behaviors: { noSubscriber: voice.NoSubscriberBehavior.Play } });
    me.conn.subscribe(player);
    const pump = () => {
      if (me.gone || me.playing || !me.queue.length) return;
      const j = me.playing = me.queue.shift();
      player.play(voice.createAudioResource(Readable.from([j.pcm]), { inputType: voice.StreamType.Raw }));
    };
    player.on(voice.AudioPlayerStatus.Idle, () => { const j = me.playing; me.playing = null; if (j && me.session) me.session.played(j.seq); pump(); });
    player.on('error', e => { log('discord player: ' + e.message); const j = me.playing; me.playing = null; if (j && me.session) me.session.played(j.seq); pump(); });
    const io = { via: 'discord', session: null, muted: false,
      send(m) {
        if (m.t === 'stop') { const left = [me.playing, ...me.queue].filter(Boolean); me.queue = []; me.playing = null; try { player.stop(true); } catch {} for (const j of left) if (me.session) me.session.played(j.seq); }
        else if (m.t === 'ended') { me.session = null; setTimeout(() => drop(me), m.reason === 'you' || m.reason === 'gone' ? 0 : 400); }
      },
      audio(seq, pcm, rate) { if (me.gone) return; me.queue.push({ seq, pcm: to48kStereo(pcm, rate) }); pump(); } };
    // what you say: Opus from Discord → 48 kHz → 16 kHz. Discord sends nothing while you are quiet, so silence fills the gaps
    // (the call needs to hear the pause to know that you have finished).
    let fed = Date.now();
    const hear = b => { if (me.session && !me.gone) { me.session.audioIn(b); fed += b.length / 32; } }; // 32 bytes per millisecond
    const listen = () => {
      if (me.gone) return;
      const sub = me.sub = me.conn.receiver.subscribe(uid, { end: { behavior: voice.EndBehaviorType.Manual } });
      const dec = me.dec = new prism.opus.Decoder({ rate: 48000, channels: 1, frameSize: 960 });
      dec.on('data', b => { if (fed < Date.now() - 400) fed = Date.now() - 60; hear(to16k(b)); });
      dec.on('error', () => {}); sub.on('error', () => {});
      sub.pipe(dec);
    };
    listen();
    me.tick = setInterval(() => { const lag = Date.now() - fed; if (lag > 60) hear(Buffer.alloc(Math.min(3200, Math.floor(lag / 20) * 640))); }, 40);
    const leave = d => { if (d.user_id === uid && d.guild_id === me.guild && d.channel_id !== me.channel && me.session) me.session.end('you'); }; // you left the channel: the call is over
    me.leave = leave; D.waiters.add(leave);
    me.conn.on(voice.VoiceConnectionStatus.Disconnected, () => { if (me.session) me.session.end('gone'); else drop(me); });
    const de = /^de/i.test(o.lang || '') || /[äöüß]|\b(und|ist|die|der|das|fertig)\b/i.test(o.say || '');
    me.session = startCall(io, { chat: o.chat || '', say: o.say || (de ? 'Hallo, hier ist Chorus.' : 'Hi, this is Chorus.'), ...(o.sayLang ? { sayLang: o.sayLang } : {}), ...(o.relay ? { relay: o.relay } : {}) });
  }
  function drop(me) {
    if (!me || me.gone) return; me.gone = true;
    clearInterval(me.tick); if (me.leave) D.waiters.delete(me.leave);
    try { me.sub && me.sub.destroy(); } catch {} try { me.dec && me.dec.destroy(); } catch {} try { me.player && me.player.stop(true); } catch {}
    try { me.conn.destroy(); } catch {}
    if (live === me) { live = null; D.state = 'idle'; D.where = null; }
  }
  function hangup(why) { const me = live; if (!me) return; if (me.session) me.session.end(why ? 'error' : 'you', why || ''); drop(me); }

  const invite = () => D.app ? 'https://discord.com/oauth2/authorize?client_id=' + D.app + '&scope=bot&permissions=' + PERMS : '';
  const status = () => ({ available: true, hasToken: !!token(), connected: D.ready, bot: D.me ? D.me.name : '', error: D.ready ? '' : D.error, invite: invite(), owner: D.owner, user: userId(),
    state: D.state, where: D.where, guilds: [...D.guilds.values()].map(g => ({ id: g.id, name: g.name, channels: g.channels, here: !!(userId() && g.voice.get(userId())) })) });
  const places = async () => status();
  function stop() { D.stopped = true; clearTimeout(D.retry); if (live) drop(live); close(); }
  return { status, places, connect, forget, ring, hangup, boot, stop, _audio: { to48kStereo, to16k } };
};
module.exports._audio = { to48kStereo, to16k };
