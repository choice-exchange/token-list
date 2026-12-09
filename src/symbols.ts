// When two symbols or names read alike. A token named like a listed one is how an impersonator
// works, so two verified tokens that read alike must each name the other (`alike`): a reviewer
// sees it, and a later one can't slip in beside them.

// Characters that pass for a Latin letter or digit, mapped to what they pass for. Cyrillic and
// Greek capitals and smalls that render like Latin ones, and the digits read as letters.
const CONFUSABLE: Readonly<Record<string, string>> = {
  "0": "O", "1": "I", l: "I", "|": "I", "!": "I", "2": "Z", "3": "E", "5": "S", "6": "G", "8": "B",
  "$": "S", "@": "A",
  // Cyrillic
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", У: "Y",
  І: "I", Ј: "J", Ѕ: "S", Ԁ: "D", Ԛ: "Q", Ԝ: "W",
  а: "A", е: "E", о: "O", р: "P", с: "C", у: "Y", х: "X", і: "I", ј: "J", ѕ: "S", һ: "H", ԁ: "D", ԛ: "Q", ԝ: "W",
  // Greek
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
  ο: "O", ι: "I", κ: "K", ν: "V", ρ: "P", τ: "T", υ: "U", χ: "X",
};

/** Text as it reads: confusables mapped (a small `l` reads as a capital `I` in sans fonts),
 *  case folded, accents and separators dropped, and the pairs that pass for one letter (`VV`
 *  for W, `RN` for M) folded. Used for symbols and names alike. */
export function lookalikeKey(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFKD")) {
    if (/\p{M}/u.test(ch)) continue;
    const mapped = CONFUSABLE[ch] ?? ch.toUpperCase();
    for (const c of mapped) {
      if (/[A-Z0-9]/.test(c)) out += c;
    }
  }
  return out.replace(/VV/g, "W").replace(/RN/g, "M");
}
