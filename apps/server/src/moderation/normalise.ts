// Undoes common ways of disguising a word, so that the rules see through them. Only a copy of
// the message is changed: what fans read is what was typed.

const LOOKALIKES: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', к: 'k', м: 'm', т: 't', н: 'h', в: 'b',
  α: 'a', ε: 'e', ο: 'o', ρ: 'p', ι: 'i', κ: 'k', τ: 't', υ: 'u', ν: 'v',
  '@': 'a', $: 's', '€': 'e', '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '!': 'i', '|': 'i',
};

const INVISIBLE = /[\p{Cf}\u034f\u115f\u1160\u3164]/gu;

/** Same letters repeated become one: "chuuutiya" and "chutiya" match. */
export const collapse = (text: string) => text.replace(/(\p{L})\1+/gu, '$1');

/** Lower case, plain letters, no invisible characters. */
export function plain(text: string): string {
  return text
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // accents, but not the vowel signs of Indian scripts
    .normalize('NFC');
}

/** `plain`, with lookalikes swapped and letters rejoined: "f.u c-k", "fu.ck", "m@darch0d". */
export function undisguised(text: string): string {
  const swapped = plain(text).replace(
    // A symbol or digit counts as a letter only beside a letter, so "101!" stays a number.
    /[^\s\p{P}\p{S}]*(?:[@$€!|]*[^\s\p{P}\p{S}]+)+[@$]*/gu,
    (word) => (/\p{L}/u.test(word) ? [...word].map((c) => LOOKALIKES[c] ?? c).join('') : word),
  );
  const joined = swapped.replace(
    /(?<![\p{L}\p{M}])\p{L}(?:[\s\p{P}\p{S}]{1,3}\p{L}(?![\p{L}\p{M}])){2,}/gu,
    (letters) => {
      const word = letters.replace(/[^\p{L}]/gu, '');
      return `${word} ${word.slice(1)}`; // the first letter may be the word "a" or "i"
    },
  );
  // Punctuation inside a word: "f*ck" cannot be guessed, but "fu.ck" can.
  return joined.replace(/(?<=\p{L})[.*_\-~'"`]+(?=\p{L})/gu, '');
}
