/* Files in the chat: pictures and documents you add to a message (the clip button, Ctrl+V or dropping them on the chat).
   They are saved on this computer right away (/api/agent-browser/file, lib/agentbrowser.js). The chat sees the pictures, and its
   browser can upload any of them, as an e-mail attachment for example. app.js sends them with the message. */
'use strict';
(function () {
ICONS.clip = '<path d="M21 11.5 12.6 20a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/>';
ICONS.doc = '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5"/>';
const MAX = 10, BIG = 12 << 20;
const F = { list: [] }; // { name, type, size, url (preview), id once saved, state: 'up' | 'ok' | 'bad' }
const isImg = t => /^image\//.test(t || '');
const src = f => '/api/agent-browser/file/' + encodeURIComponent(f.id);
const kb = n => n < 1 << 20 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / (1 << 20)).toFixed(1) + ' MB';

const box = $('#composer .composer-box'), promptEl = $('#prompt');
const strip = h('div', { class: 'cf-strip', hidden: true });
box.prepend(strip);
const input = h('input', { type: 'file', multiple: true, hidden: true });
const clip = h('button', { type: 'button', class: 'icon-btn cf-clip', title: 'Add pictures or files (or paste / drop them here)', 'aria-label': 'Add pictures or files', html: svg('clip') });
clip.onclick = () => input.click();
input.onchange = () => { add([...input.files]); input.value = ''; };
$('#sysBtn').before(clip);

function add(files) {
  for (const file of files) {
    if (F.list.length >= MAX) { toast('Up to ' + MAX + ' files per message', 'bad'); break; }
    if (file.size > BIG) { toast(file.name + ' is larger than 12 MB', 'bad'); continue; }
    const f = { name: file.name || (isImg(file.type) ? 'picture.' + (file.type.split('/')[1] || 'png') : 'file'), type: file.type, size: file.size, url: isImg(file.type) ? URL.createObjectURL(file) : '', state: 'up' };
    F.list.push(f); draw();
    upload(f, file);
  }
}
async function upload(f, file) {
  try {
    const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
    const j = await api('/api/agent-browser/file', { method: 'POST', body: { name: f.name, type: f.type, data } });
    Object.assign(f, { id: j.id, name: j.name, type: j.type || f.type, state: 'ok' });
  } catch (e) { f.state = 'bad'; toast(f.name + ': ' + e.message, 'bad'); }
  draw();
}
function remove(f) { F.list = F.list.filter(x => x !== f); if (f.url) URL.revokeObjectURL(f.url); draw(); }
function draw() {
  strip.innerHTML = ''; strip.hidden = !F.list.length;
  for (const f of F.list) {
    const x = h('button', { type: 'button', class: 'cf-x', title: 'Remove', 'aria-label': 'Remove ' + f.name, html: svg('x') }); x.onclick = () => remove(f);
    strip.append(h('div', { class: 'cf-item ' + f.state + (f.url ? ' pic' : ''), title: f.name + ' · ' + kb(f.size) },
      f.url ? h('img', { src: f.url, alt: '' }) : h('span', { class: 'cf-doc' }, h('i', { class: 'ico s', html: svg('doc') }), h('span', {}, f.name)), x));
  }
}

// Ctrl+V of a picture (a screenshot from the clipboard, for example) and files dropped anywhere on the chat
promptEl.addEventListener('paste', e => {
  const files = [...((e.clipboardData && e.clipboardData.files) || [])];
  if (files.length) { e.preventDefault(); add(files); }
});
const chat = $('#view-chat');
let depth = 0;
chat.addEventListener('dragenter', e => { if ([...e.dataTransfer.types].includes('Files')) { depth++; chat.classList.add('cf-drop'); } });
chat.addEventListener('dragleave', () => { if (depth && !--depth) chat.classList.remove('cf-drop'); });
chat.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
chat.addEventListener('drop', e => {
  depth = 0; chat.classList.remove('cf-drop');
  const files = [...(e.dataTransfer.files || [])]; if (!files.length) return;
  e.preventDefault(); add(files); promptEl.focus();
});

window.ChatFiles = {
  // what goes with the message; null while something is still being saved
  ready() {
    if (F.list.some(f => f.state === 'up')) { toast('One moment, the files are still being saved', 'bad'); return null; }
    return F.list.filter(f => f.state === 'ok').map(({ id, name, type, size }) => ({ id, name, type, size }));
  },
  clear() { for (const f of F.list) if (f.url) URL.revokeObjectURL(f.url); F.list = []; draw(); },
  // the files of a sent message
  view(files) {
    return h('div', { class: 'cf-sent' }, files.map(f => isImg(f.type)
      ? h('a', { class: 'cf-pic', href: src(f), target: '_blank', rel: 'noopener', title: f.name }, h('img', { src: src(f), alt: f.name, loading: 'lazy' }))
      : h('a', { class: 'cf-file', href: src(f), target: '_blank', rel: 'noopener', title: f.name }, h('i', { class: 'ico s', html: svg('doc') }), h('span', {}, f.name), f.size ? h('small', {}, kb(f.size)) : null)));
  },
};
})();
