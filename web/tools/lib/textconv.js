// Small text converters (pure): slugify, NATO phonetic, Roman numerals, text <-> binary,
// text <-> Unicode code points. Tested by tests/everyday.test.mjs.

// ---------------------------------------------------------------- slugify
const TRANSLIT = {
  ß: 'ss', æ: 'ae', Æ: 'AE', ø: 'o', Ø: 'O', œ: 'oe', Œ: 'OE', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'TH',
  ł: 'l', Ł: 'L', ı: 'i', ĸ: 'k', ŋ: 'ng', Ŋ: 'NG', ħ: 'h', Ħ: 'H', '&': ' and ', '@': ' at ', '+': ' plus ',
  '’': '', "'": '', '"': '', '“': '', '”': '',
};

/** Unicode text -> URL slug. opts: {sep='-', lower=true, max=0 (no limit)} */
export function slugify(s, { sep = '-', lower = true, max = 0 } = {}) {
  let t = String(s).replace(/[ßæÆøØœŒđĐðÐþÞłŁıĸŋŊħĦ&@+’'"“”]/g, c => TRANSLIT[c] ?? c);
  t = t.normalize('NFKD').replace(/\p{M}+/gu, '');
  if (lower) t = t.toLowerCase();
  t = t.replace(/[^A-Za-z0-9]+/g, sep).split(sep).filter(Boolean).join(sep);
  if (max > 0 && t.length > max) {
    t = t.slice(0, max);
    const cut = t.lastIndexOf(sep);
    if (cut > max / 2) t = t.slice(0, cut);
    t = t.replace(new RegExp(`${sep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}+$`), '');
  }
  return t;
}

// ---------------------------------------------------------------- NATO
export const NATO = {
  A: 'Alfa', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India',
  J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo',
  S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu',
  0: 'Zero', 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Nine',
  '.': 'Stop', '-': 'Dash', '/': 'Slash', '@': 'At', '_': 'Underscore',
};
const NATO_BACK = Object.fromEntries(Object.entries(NATO).map(([k, v]) => [v.toLowerCase().replace(/[^a-z]/g, ''), k]));
Object.assign(NATO_BACK, { alpha: 'A', juliet: 'J', xray: 'X', niner: '9', decimal: '.', point: '.', period: '.', hyphen: '-' });

/** Text -> NATO words. Words are separated by " / " between input words. */
export function toNato(s) {
  return String(s).trim().split(/\s+/).filter(Boolean)
    .map(w => [...w.toUpperCase()].map(c => NATO[c] ?? c).join(' ')).join(' / ');
}

/** NATO words -> text. Unknown words come back in [brackets]. */
export function fromNato(s) {
  return String(s).trim().split(/\s*\/\s*|\s{2,}|\n+/).filter(Boolean)
    .map(group => group.split(/[\s,]+/).filter(Boolean).map(w => NATO_BACK[w.toLowerCase().replace(/[^a-z]/g, '')] ?? `[${w}]`).join(''))
    .join(' ');
}

// ---------------------------------------------------------------- Roman numerals
const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];

export function toRoman(n) {
  if (!Number.isInteger(n) || n < 1 || n > 3999) throw new Error('Roman numerals cover whole numbers 1 to 3999');
  let out = '';
  for (const [v, s] of ROMAN) while (n >= v) { out += s; n -= v; }
  return out;
}

/** Parse a Roman numeral. Rejects non-canonical forms (IIII, IC, VX) and says what it should be. */
export function fromRoman(s) {
  const t = String(s).trim().toUpperCase();
  if (!t) throw new Error('Enter a Roman numeral');
  if (/[^MDCLXVI]/.test(t)) throw new Error('Only the letters M D C L X V I are allowed');
  const val = { M: 1000, D: 500, C: 100, L: 50, X: 10, V: 5, I: 1 };
  let n = 0;
  for (let i = 0; i < t.length; i++) {
    const a = val[t[i]], b = val[t[i + 1]] || 0;
    n += a < b ? -a : a;
  }
  if (n < 1 || n > 3999 || toRoman(n) !== t) {
    const canon = n >= 1 && n <= 3999 ? toRoman(n) : null;
    throw new Error(canon ? `"${t}" is not standard form; ${n} is written ${canon}` : `"${t}" is not a valid Roman numeral`);
  }
  return n;
}

// ---------------------------------------------------------------- binary
/** Text -> UTF-8 bytes as space-separated 8-bit groups. */
export function toBinary(s) {
  return [...new TextEncoder().encode(String(s))].map(b => b.toString(2).padStart(8, '0')).join(' ');
}

/** Space/comma-separated (or continuous, multiple of 8) bits -> text (UTF-8). */
export function fromBinary(s) {
  const t = String(s).trim();
  if (!t) return '';
  if (/[^01\s,]/.test(t)) throw new Error('Binary may only contain 0, 1 and spaces');
  let groups = t.split(/[\s,]+/).filter(Boolean);
  if (groups.length === 1 && groups[0].length > 8) {
    if (groups[0].length % 8) throw new Error('Continuous binary must be a multiple of 8 bits');
    groups = groups[0].match(/.{8}/g);
  }
  const bad = groups.find(g => g.length > 8);
  if (bad) throw new Error(`"${bad}" is longer than 8 bits`);
  const bytes = Uint8Array.from(groups, g => parseInt(g, 2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error("Those bytes aren't valid UTF-8 text"); }
}

// ---------------------------------------------------------------- Unicode code points
const hex = (cp, w = 4) => cp.toString(16).toUpperCase().padStart(w, '0');

/** Per-character details: [{ch, cp, u, utf8, utf16, kind}] */
export function codePoints(s) {
  return [...String(s)].map(ch => {
    const cp = ch.codePointAt(0);
    const units = [];
    for (let i = 0; i < ch.length; i++) units.push(hex(ch.charCodeAt(i)));
    const kind = /\p{Extended_Pictographic}/u.test(ch) ? 'emoji'
      : /\p{M}/u.test(ch) ? 'combining mark'
        : /\p{Cc}|\p{Cf}/u.test(ch) ? 'control / format'
          : /\s/.test(ch) ? 'space'
            : /\p{Co}/u.test(ch) ? 'private use' : '';
    return {
      ch, cp, u: `U+${hex(cp)}`,
      utf8: [...new TextEncoder().encode(ch)].map(b => hex(b, 2)).join(' '),
      utf16: units.join(' '), kind,
    };
  });
}

/** Text -> escapes in the chosen style. style: 'U+' | 'js' (\uXXXX surrogate pairs) | 'es6' (\u{...}) | 'html' (&#x..;) | 'css' (\XXXX ) | 'py' (\uXXXX / \UXXXXXXXX) */
export function toEscapes(s, style = 'U+') {
  const cps = [...String(s)].map(c => c.codePointAt(0));
  switch (style) {
    case 'js': return [...String(s)].map(c => [...Array(c.length)].map((_, i) => `\\u${hex(c.charCodeAt(i))}`).join('')).join('');
    case 'es6': return cps.map(cp => `\\u{${hex(cp, 1)}}`).join('');
    case 'html': return cps.map(cp => `&#x${hex(cp, 1)};`).join('');
    case 'css': return cps.map(cp => `\\${hex(cp, 1)} `).join('').trimEnd();
    case 'py': return cps.map(cp => (cp > 0xffff ? `\\U${hex(cp, 8)}` : `\\u${hex(cp)}`)).join('');
    default: return cps.map(cp => `U+${hex(cp)}`).join(' ');
  }
}

/** Any mix of U+XXXX, \uXXXX (incl. surrogate pairs), \u{...}, \UXXXXXXXX, \xXX, &#x...; and &#...; -> text.
 *  Anything else is kept as-is. */
export function fromEscapes(s) {
  const re = /U\+([0-9a-f]{1,6})|\\u\{([0-9a-f]{1,6})\}|\\U([0-9a-f]{8})|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})|&#x([0-9a-f]{1,6});|&#(\d{1,7});/gi;
  const units = [];
  let last = 0, out = '';
  const flush = () => { if (units.length) { out += String.fromCharCode(...units); units.length = 0; } };
  for (const m of String(s).matchAll(re)) {
    const between = s.slice(last, m.index);
    // Separators between U+ tokens (spaces, commas) are dropped; other text is kept.
    if (between && !/^[\s,]+$/.test(between)) { flush(); out += between; }
    last = m.index + m[0].length;
    if (m[4]) { units.push(parseInt(m[4], 16)); continue; } // \uXXXX may be half a surrogate pair
    flush();
    const cp = parseInt(m[1] || m[2] || m[3] || m[5] || m[6], 16) || (m[7] ? parseInt(m[7], 10) : 0);
    if (cp > 0x10ffff) throw new Error(`${m[0]} is beyond the last Unicode code point`);
    out += String.fromCodePoint(cp);
  }
  flush();
  out += String(s).slice(last);
  return out;
}
