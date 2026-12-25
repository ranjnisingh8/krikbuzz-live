// Clear abuse, threats and slurs in English, Hindi and Hinglish. This file necessarily contains
// offensive words. It covers what needs no judgement; anything subtler is left to the AI.
import { collapse, undisguised } from './normalise.ts';

/** Blocked wherever a word starts with one of these. Chosen so that no ordinary word does. */
const STEMS = [
  'fuck', 'motherfuck', 'cunt', 'bitch', 'bastard', 'asshole', 'arsehole', 'dickhead', 'wanker',
  'whore', 'slut', 'nigger', 'nigga', 'faggot', 'retard', 'tranny', 'rapist',
  'madarchod', 'madarchd', 'maderchod', 'matherchod', 'behenchod', 'bhenchod', 'behnchod', 'benchod',
  'bhosdi', 'bhosad', 'chutiy', 'choothiya', 'chutmar', 'gandu', 'gaand',
  'haramzad', 'jhatu', 'jhaat',
  'मादरचोद', 'बहनचोद', 'भेनचोद', 'भोसड़', 'भोसड', 'चूतिय', 'चुतिय', 'गांडू', 'रंडी', 'रण्डी',
  'हरामी', 'हरामज़ाद', 'हरामजाद', 'लौड़', 'लौड', 'झाटू',
];
/** Blocked only as whole words, because ordinary words or names contain or start with them. */
const WORDS = [
  'fuk', 'fag', 'fags', 'kike', 'paki', 'pakis', 'coon', 'coons', 'spic', 'kys', 'rape', 'raped', 'gand', 'गांड',
  'randi', 'harami', 'lavde', 'laude', 'lauda', 'lawda', 'lodu',
];

/**
 * Matches a word however its letters are stretched ("chuuutiya"). A doubled letter must stay
 * doubled, or "Nigeria" and "Gandhi" would be taken for slurs.
 */
const stretched = (word: string) =>
  [...word.normalize('NFC').matchAll(/(.)\1*/gu)].map(([run, c]) => (run === c ? `${c}+` : `${c}{2,}`)).join('');

const YOU = '(?:you|u|ya|yourself|urself|your\\s+(?:family|kids|children|wife|mother|father)|ur\\s+(?:family|mother))';
const PHRASES = [
  `\\b(?:kil|murder|stab|rape|shot|shoot|hang|strangle)\\s+${YOU}\\b`,
  '\\b(?:go|just)\\s+(?:and\\s+)?die\\b(?!\\s+laugh)',
  '\\bhope\\s+(?:you|u|he|she|they)\\s+(?:al\\s+)?dies?\\b',
  '\\b(?:jaan|jan)\\s+se\\s+mar\\b',
  '\\bmar\\s+(?:dunga|dalunga|denge|dalenge)\\s+(?:tuje|tujhe|tumhe|tumko)\\b',
  '\\b(?:tuje|tujhe|tumhe|tumko)\\s+mar\\s+(?:dunga|dalunga|denge|dalenge)\\b',
  '(?:जान\\s+से\\s+मार)',
].map((p) => new RegExp(p, 'u'));

const ABUSIVE_WORD = new RegExp(
  `^(?:(?:${STEMS.map(stretched).join('|')})|(?:${WORDS.map(stretched).join('|')})$)`, 'u',
);

export function isClearAbuse(text: string): boolean {
  const seen = undisguised(text);
  if ((seen.match(/[\p{L}\p{M}]+/gu) ?? []).some((w) => ABUSIVE_WORD.test(w))) return true;
  const short = collapse(seen); // the phrases are written without doubled letters
  return PHRASES.some((p) => p.test(short));
}
