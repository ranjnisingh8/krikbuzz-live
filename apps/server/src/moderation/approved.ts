// The strict local check of SPEC section 10. It is the last resort when no AI can judge a
// message: every word must be known to be harmless. Unknown means "not posted".
//
// Deliberately missing: words that address a person ("your", "him"), insults, and words that
// turn nasty in company. An approved word must be harmless beside every other approved word.
import { COMETS, TIDES } from '@krikbuzz/engine';
import { collapse, plain } from './normalise.ts';

const TEXT = `
a an and are as at be been but by can could did do does for from get gets go goes going gone got had has have
he here how i if in is it its it's i'm just let let's like look looks many me more most much my need needed needs no not now
of off oh ok okay on one only or our out over please run she so some still such than that that's the their then there
these they think this those to today tonight too two three four five six seven eight nine ten twenty fifty hundred
up us very was watch watching we well were what what's when where which who who's why will with would yes yeah
again all almost already also always another any anyone back best better big both bring come comes coming day
down early easy end enough ever every everyone fast few final finally find first full fun half hello hey hi high
hope huge kind last late left less little live long lot lots love loved loving low make makes makes making match
maybe minute moment need never new next nice night once other part play played player players playing plays point
points put ready real really right say see seen since soon start started starts stay super sure take takes taking
team teams thank thanks time top total under until wait waiting want wants way week while win wins winning winner
won work world wow yet close closer change chance crazy exciting excited happy sad nervous tense

amazing awesome beautiful beauty brilliant class classic classy clean cool cracking delightful excellent
extraordinary fantastic fine gem genius glorious good gorgeous great incredible lovely magic magical magnificent
marvellous marvelous masterclass outstanding perfect pure quality quick sensational sharp smart solid special
spectacular splendid stunner stunning superb terrific timing top-class tremendous unbelievable unreal wonderful
bravo cheers congrats congratulations legend hero champion champions boom bang omg yay woah whoa haha hahaha lol

all-rounder appeal ball balls ball's bat bats batted batter batters batting batsman bouncer bouncers boundary boundaries
bowl bowled bowler bowlers bowling captain catch catches caught century chase chased chasing cover covers cricket
crease cut defend defended defending delivery deliveries dot dots drive drives duck economy edge edged extra
extras field fielder fielders fielding finish finisher flick fours free fifties fuller gap gaps glove googly
ground hit hits hitting hook innings keeper lbw leg leg-spin length line lofted long-off long-on maiden mid
mid-off mid-on mid-wicket midwicket middle momentum no-ball noball off-spin on-drive opener openers opening
over's overs pace pacer partnership pitch point powerplay pressure pull pulled rate required review reverse rope rr
rrr crr run-out runs runout score scored scorecard scorer scoring seam seamer short shot shots single singles sixer
sixers sixes slip slog slower spin spinner spell spells stadium straight strike striker stump stumped stumping
stumps sweep swing t20 target third-man toss turning twos wicket wickets wide wides yorker yorkers

wah waah kya kyaa hai hain ho gaya gayi tha thi the aur ab abhi aaj bhi bahut bohot bahot accha acha achha
badhiya mast shandar shaandar zabardast jabardast kamaal kamal gazab jeet jeeto jeetega jeetenge jeetegi
chakka chakke chauka chauke chokka ek do teen char paanch chhe run ball gend ballebaaz gendbaaz khel khelo
bhai yaar yaaro dost chalo chal aaja kitna kitne kaun kab kahan nahi nahin haan ji lagao lagaya maza mazaa
aayega aa raha rahi rahe dekho dekhte namaste shabash shabaash khatarnak dhamaka match over out sahi

वाह क्या शॉट शाट है हैं छक्का छक्के चौका चौके बहुत बढ़िया शानदार कमाल गज़ब गजब जीत जीतेगा जीतेंगे मज़ा
मजा आ गया विकेट रन गेंद ओवर भाई यार आज अब जबरदस्त ज़बरदस्त शाबाश मैच अच्छा
`;

const names = [COMETS, TIDES].flatMap((t) => [
  ...t.name.split(' '), t.id, ...t.players.flatMap((p) => p.name.split(/[ .]+/)),
]);
const APPROVED = new Set(
  [...TEXT.trim().split(/\s+/), ...names].filter(Boolean).map(plain),
);
const RUDE_DOUBLES = new Set(['ass', 'butt', 'boob']);
/** Known as typed, or with stretched letters shortened ("yesss", "goood"), but never "ass" as "as". */
function isApproved(word: string): boolean {
  if (APPROVED.has(word)) return true;
  const twice = word.replace(/(\p{L})\1{2,}/gu, '$1$1');
  if (twice === word || RUDE_DOUBLES.has(twice)) return false;
  return APPROVED.has(twice) || APPROVED.has(collapse(word));
}
const EMOJI = new Set('🔥👏🎉🎊😂🤣😍🏏💪🙌❤💙💚💛💜🧡👍😮😱🤯💥⭐🌟✨🏆🥇😢😭🥳👌🤩💯🚀🙏😀😃😄😁😅😊😎🤞🫡👀🎯⚡'.match(/\p{Extended_Pictographic}/gu));

export function isKnownSafe(text: string): boolean {
  // Skin tones and the joiner that selects the colour version change nothing about meaning.
  const cleaned = plain(text).replace(/[\u{1f3fb}-\u{1f3ff}\ufe0f]/gu, '');
  const digits = cleaned.match(/\p{N}/gu)?.length ?? 0;
  if (digits > 6) return false; // could be a phone number

  const words = cleaned.match(/[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu) ?? [];
  const rest = cleaned.replace(/[\p{L}\p{M}\p{N}]+/gu, '');
  for (const char of rest) {
    if (!/[\s.,!?;:'’"“”()&+\-–—/%#*…]/u.test(char) && !EMOJI.has(char)) return false;
  }
  if (/\p{L}\.\p{L}/u.test(cleaned) && !/^(?:\p{L}\.)+/u.test(cleaned.replace(/.*\s/u, ''))) return false; // a link
  // Long strings of single letters may be spelling something out.
  if (/(?:(?<![\p{L}\p{M}])\p{L}(?![\p{L}\p{M}])[^\p{L}]*){4,}/u.test(cleaned)) return false;
  return words.every((w) => {
    if (/^\d+$/.test(w)) return w.length <= 3 && w !== '69';
    const key = w.replace(/’/g, "'");
    if (isApproved(key)) return true;
    return key.includes('-') && key.split('-').every((part) => isApproved(part) || /^\d{1,3}$/.test(part));
  });
}
