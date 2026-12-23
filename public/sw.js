// Service worker so Chorus can be installed as an app. Always uses the network (nothing is cached).
// A tapped notification opens exactly the agent it is about (public/remote.js shows them).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
// Pages still come from the network; only when the computer cannot be reached, the app shows its own screen instead of the
// browser's error, and tries again by itself.
const OFFLINE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#07090D"><title>Chorus</title><style>
html,body{margin:0;height:100%;background:#07090D;color:#EFF0F3;font:16px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:calc(env(safe-area-inset-top) + 24px) 28px calc(env(safe-area-inset-bottom) + 24px);box-sizing:border-box;text-align:center}
.o{width:84px;height:84px;border-radius:50%;margin-bottom:18px;background:radial-gradient(circle at 35% 30%,#B9D4FF 0%,#6EA8FE 42%,#20365A 100%);box-shadow:0 18px 40px -16px rgba(110,168,254,.7);animation:f 5s ease-in-out infinite}
h1{margin:0;font-size:23px;font-weight:700;letter-spacing:-.02em}p{margin:0;max-width:320px;color:#9A9EA8;font-size:15px}
button{margin-top:20px;height:50px;padding:0 26px;border:0;border-radius:25px;background:#EFF0F3;color:#0E0F12;font:600 16px/1 inherit;font-family:inherit}
small{margin-top:10px;color:#676B75;font-size:13px}@keyframes f{50%{transform:translateY(-6px)}}
@media (prefers-color-scheme:light){html,body{background:#F3F3F2;color:#14161B}p{color:#5D616B}button{background:#14161B;color:#fff}}
</style></head><body><main><div class="o"></div><h1>Can’t reach your computer</h1>
<p>Chorus runs on your computer. Check that it is on and Chorus is running, and that this phone can reach it (same Wi-Fi, or Tailscale on).</p>
<button onclick="location.reload()">Try again</button><small id="s">Trying again by itself…</small></main>
<script>setInterval(function(){fetch('/api/state',{cache:'no-store'}).then(function(r){if(r.ok)location.reload()}).catch(function(){})},4000)</script></body></html>`;
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })));
});
self.addEventListener('notificationclick', e => {
  const term = e.notification.data && e.notification.data.term;
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = all.find(x => new URL(x.url).origin === self.location.origin);
    if (c) { await c.focus(); if (term) c.postMessage({ open: term }); return; }
    await self.clients.openWindow('/?agent=' + encodeURIComponent(term || '') + '#terminals');
  })());
});
