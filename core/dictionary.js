// Compact trie (first-child / next-sibling) built from a plain word list such as ENABLE.
// ~400k nodes in a few typed arrays: small enough for browsers and fast enough for bots.
export class Dictionary {
  constructor(letter, firstChild, nextSibling, terminal, wordCount) {
    this.letter = letter; this.firstChild = firstChild;
    this.nextSibling = nextSibling; this.terminal = terminal;
    this.wordCount = wordCount; this.root = 0;
  }

  static fromText(text, { minLength = 2, maxLength = 15 } = {}) {
    const words = [];
    let chars = 0;
    for (const raw of text.split(/\r?\n/)) {
      const w = raw.trim().toUpperCase();
      if (w.length < minLength || w.length > maxLength || !/^[A-Z]+$/.test(w)) continue;
      words.push(w); chars += w.length;
    }
    return Dictionary.fromWords(words, chars);
  }

  static fromWords(words, chars = words.reduce((a, w) => a + w.length, 0)) {
    const cap = chars + 1;
    const letter = new Uint8Array(cap), first = new Int32Array(cap).fill(-1);
    const next = new Int32Array(cap).fill(-1), term = new Uint8Array(cap);
    let n = 1;
    for (const w of words) {
      let node = 0;
      for (let i = 0; i < w.length; i++) {
        const L = w.charCodeAt(i) - 65;
        let c = first[node];
        while (c !== -1 && letter[c] !== L) c = next[c];
        if (c === -1) { c = n++; letter[c] = L; next[c] = first[node]; first[node] = c; }
        node = c;
      }
      term[node] = 1;
    }
    return new Dictionary(letter.slice(0, n), first.slice(0, n), next.slice(0, n), term.slice(0, n), words.length);
  }

  child(node, L) {
    let c = this.firstChild[node];
    while (c !== -1 && this.letter[c] !== L) c = this.nextSibling[c];
    return c;
  }

  walk(word, node = 0) {
    for (let i = 0; i < word.length && node !== -1; i++) node = this.child(node, word.charCodeAt(i) - 65);
    return node;
  }

  has(word) {
    const n = this.walk(word.toUpperCase());
    return n > 0 && this.terminal[n] === 1;
  }
}
