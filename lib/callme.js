'use strict';
/* "Call me over Discord": a plain request to be called right now, typed or dictated in the Helper or in the Chat view.
   Chorus then rings at once (lib/call.js callMe) instead of asking a model first, so it works with every provider and takes no turn.
   Only the request itself counts, in English, German or the mix: "call me", "call me on Discord please", "ruf mich über Discord an",
   "kannst du mich mal auf dem Handy anrufen?", "call mich über Discord". Anything more is left to the model, which has the call_user
   tool in Work mode: "call me when you are done", "call me Sam", "how do I call someone on Discord?", "don't call me". */
const ASK = [
  /\b(call|ring|phone) me\b/, /\bgive me a (call|ring)\b/, /\bcall mich\b/,
  /\b(ruf|rufe|ruft)\b.*\bmich\b.*\b(an|zurück)\b/, /\bmich\b.*\banrufen\b/,
];
// every word must be one of these (the request, politeness, "now", the way): then nothing else is asked for
const OK = new Set(('call ring phone me up back give a mich ruf rufe ruft an anrufen zurück kannst könntest kannste du can could would will you please pls plz bitte mal ' +
  'jetzt now right away sofort gleich kurz quick quickly real asap hey hi hallo hello ok okay yo so also chorus helper ' +
  'over on via through with using per über ueber auf aufs bei in im mit discord element matrix handy telefon smartphone my mein meinem meinen dem den das the ' +
  'voice anruf sprachanruf und and noch einmal schnell').split(/\s+/));

// → { via: 'discord' | 'element' | '', lang: 'de' | 'en' }, or null when the text is not just a request to be called
function wantsCall(text) {
  const t = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
  const words = t.split(' ');
  if (!t || words.length > 14 || !ASK.some(r => r.test(t)) || !words.every(w => OK.has(w))) return null;
  const has = list => list.some(w => words.includes(w)); // words, not \b: \b does not see "ü" as a letter
  const via = has(['discord']) ? 'discord'
    : has(['element', 'matrix', 'handy', 'smartphone', 'telefon']) || /\b(on|to|via|over|auf|aufs)( my| mein| meinem| dem| das)? phone\b/.test(t) ? 'element' : '';
  return { via, lang: has(DE) ? 'de' : 'en' };
}
const DE = 'mich ruf rufe ruft anrufen zurück kannst könntest kannste bitte mal jetzt über ueber auf aufs handy telefon gleich sofort kurz schnell einmal'.split(' ');
module.exports = { wantsCall };
