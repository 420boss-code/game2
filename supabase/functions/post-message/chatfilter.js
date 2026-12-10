// Chat filter: blocks racial and ethnic slurs, and nothing else. Ordinary swearing is allowed.
// Pure code with no DOM access, so the same check can run on a server before a message is stored.
// The word list lives in config/chat.json, ROT13-encoded so the slurs are not sitting in plain text;
// `node tools/blocklist.mjs` prints it decoded.

export const rot13 = (s) => s.replace(/[a-z]/gi, (c) => {
  const b = c <= 'Z' ? 65 : 97;
  return String.fromCharCode(((c.charCodeAt(0) - b + 13) % 26) + b);
});

// Look-alike characters people use to slip past filters.
const LEET = { 0: 'o', 1: 'i', '!': 'i', '|': 'i', 3: 'e', 4: 'a', '@': 'a', 5: 's', $: 's', 7: 't', 9: 'g', 6: 'g', 8: 'b' };
const HOMOGLYPH = {
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'к': 'k', 'н': 'h', 'т': 't', 'м': 'm', 'в': 'b', 'г': 'r',
  'α': 'a', 'ε': 'e', 'ι': 'i', 'ο': 'o', 'κ': 'k', 'ν': 'v', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'ı': 'i', 'ł': 'l', 'ø': 'o', 'ß': 'ss',
};
const INVISIBLE = /[­͏؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁯﻿]/g;
const MASK = '?'; // stands for a letter hidden behind * or #

/** Lower-case letters only, with look-alikes mapped and masks kept. Separate words are split on anything else. */
export function normalise(text) {
  let s = String(text).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(INVISIBLE, '').toLowerCase();
  s = [...s].map((c) => HOMOGLYPH[c] ?? c).join('');
  // Map digits and symbols only where they sit next to a letter, so "2 + 2" or "100%" stay as they are.
  // "!" and "|" end sentences, so they count as a letter only when another letter follows.
  const near = (i, before) => (before && /[a-z*#]/.test(s[i - 1] || '')) || /[a-z*#]/.test(s[i + 1] || '');
  s = s.replace(/[0-9!|@$]/g, (c, i) => (near(i, c !== '!' && c !== '|') ? LEET[c] ?? c : c));
  s = s.replace(/[*#]/g, MASK);
  return s.split(/[^a-z?]+/).filter(Boolean);
}

export function compileFilter(cfg) {
  const decode = (x) => rot13(x);
  const entries = cfg.entries.map((e) => ({
    id: e.id,
    word: e.word ? new RegExp(`^(?:${decode(e.word)})$`) : null,
    phrase: e.phrase ? new RegExp(`(?:^| )(?:${decode(e.phrase)})(?= |$)`) : null,
    squash: e.squash ? new RegExp(decode(e.squash)) : null,
    forms: (e.forms || []).map(decode),
    join: !!e.join,
  }));
  return {
    entries,
    allow: new Set(cfg.allow || []),
    exceptions: (cfg.exceptions || []).map((p) => new RegExp(`(?:^| )${p.replace(/[^a-z ]/g, '')}(?= |$)`, 'g')),
    maxLength: cfg.maxLength || 300,
  };
}

// A token with * or # in it ("n*gger") is compared against each entry's plain spellings, one mask per letter or two.
function maskedHit(token, f) {
  if (!token.includes(MASK)) return null;
  const re = new RegExp(`^${token.replace(/[?]+/g, (m) => `[a-z]{${m.length},${m.length + 1}}`)}$`);
  for (const e of f.entries) if (e.forms.some((w) => re.test(w))) return e.id;
  return null;
}

/**
 * Check one message. Returns { ok: true } or { ok: false, reason, id } where id names the list entry that matched.
 * Ordinary swearing passes; only the slur list blocks.
 */
export function checkMessage(text, f) {
  const raw = String(text ?? '');
  if (!raw.trim()) return { ok: false, reason: 'empty' };
  if (raw.length > f.maxLength) return { ok: false, reason: 'too-long' };
  let tokens = normalise(raw);
  // Innocent phrases that contain a listed word ("chink in the armour") are removed before matching.
  let line = ` ${tokens.join(' ')} `;
  for (const ex of f.exceptions) line = line.replace(ex, ' ');
  tokens = line.split(' ').filter((t) => t && !f.allow.has(t));
  const hit = (id) => ({ ok: false, reason: 'slur', id });

  for (const t of tokens) {
    const m = maskedHit(t, f);
    if (m) return hit(m);
    for (const e of f.entries) if (e.word && e.word.test(t)) return hit(e.id);
  }
  const spaced = ` ${tokens.join(' ')} `;
  for (const e of f.entries) if (e.phrase && e.phrase.test(spaced)) return hit(e.id);

  // Spelled out with gaps: "n i g g e r", "nig ger". Runs of short pieces are joined and checked again,
  // only against entries marked `join`, so ordinary short words next to each other are not read as one.
  const joinable = f.entries.filter((e) => e.join);
  for (let i = 0; i < tokens.length; i++) {
    let joined = '';
    for (let j = i; j < tokens.length && j < i + 8; j++) {
      if (tokens[j].length > 4) break;
      joined += tokens[j];
      if (j === i) continue;
      for (const e of joinable) if ((e.word && e.word.test(joined)) || (e.squash && e.squash.test(joined))) return hit(e.id);
    }
    if (i + 1 < tokens.length) {
      const pair = tokens[i] + tokens[i + 1];
      for (const e of joinable) if (e.word && e.word.test(pair)) return hit(e.id);
    }
  }
  return { ok: true };
}
