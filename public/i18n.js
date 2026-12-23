/* Chorus texts in German and English for the newer parts (remote, dictation, status, team).
   Language: Settings → "Sprache / Language", stored per device (localStorage chorusLang); default English (the rest of the app is English).
   Each file adds its own strings: CI18N.add({ de: {...}, en: {...} }); then CT('key', { n: 3 }). */
(function () {
  'use strict';
  const D = { de: {}, en: {} };
  const get = () => { try { return localStorage.chorusLang === 'de' ? 'de' : 'en'; } catch { return 'en'; } }; // English like the rest of the app, until German is chosen
  let lang = get();
  const subs = new Set();
  function t(key, vars) {
    let s = (D[lang] && D[lang][key]) ?? D.en[key] ?? D.de[key] ?? key;
    if (typeof s === 'function') s = s(vars || {});
    if (vars) s = String(s).replace(/\{(\w+)\}/g, (m, k) => vars[k] != null ? vars[k] : m);
    return s;
  }
  window.CI18N = {
    add(d) { for (const l of ['de', 'en']) Object.assign(D[l], d[l] || {}); },
    get lang() { return lang; },
    set(l) { lang = l === 'en' ? 'en' : 'de'; try { localStorage.chorusLang = lang; } catch {} document.documentElement.lang = lang; for (const f of subs) try { f(lang); } catch {} },
    on(f) { subs.add(f); return () => subs.delete(f); },
    t,
    // "vor 3 Min." / "3 min ago"
    ago(ms) { const s = Math.max(0, (Date.now() - ms) / 1000); const de = lang === 'de'; if (s < 45) return de ? 'gerade eben' : 'just now'; if (s < 3600) { const m = Math.round(s / 60); return de ? 'vor ' + m + ' Min.' : m + ' min ago'; } if (s < 86400) { const h = Math.round(s / 3600); return de ? 'vor ' + h + ' Std.' : h + ' h ago'; } const d = Math.round(s / 86400); return de ? 'vor ' + d + (d === 1 ? ' Tag' : ' Tagen') : d + (d === 1 ? ' day ago' : ' days ago'); },
  };
  window.CT = t;
})();
