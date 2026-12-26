// Commentary lines written by AI (Claude) during development, not at the moment of the ball.
// `check.ts` proves that no line claims anything its class of ball does not guarantee.
//
// Slots: {batter} {partner} {bowler} {out} {fielder} {how} {runs} {score}

/** General lines for each class of ball. At least 12 per class. */
export const BANK = {
  dot: [
    'No run. {bowler} keeps {batter} quiet.', 'Dot ball from {bowler}.', '{batter} cannot score off that one.',
    'Nothing from it. {score}.', '{bowler} to {batter}, and no run.', '{bowler} gives nothing away.',
    'A dot. {batter} will have to wait.', 'No addition to the total. Still {score}.', '{batter} is held by {bowler}.',
    'Good delivery for the bowling side: no run.', '{bowler} has the better of that one.', 'The score stays at {score}.',
    'Quiet from {batter} there.', 'Another delivery, and nothing added.',
  ],
  one: [
    '{batter} takes a single.', 'Just the one. {score}.', 'A single to {batter}.', '{batter} gets off strike with a single.',
    'One run, and {partner} will face {bowler} next time around.', '{batter} and {partner} change ends.',
    'Single taken off {bowler}.', '{batter} keeps the score moving with one.', 'One more for {batter}.',
    'They cross for a single. {score}.', '{bowler} concedes just a single.', 'One added to the total.',
    '{batter} finds a single off {bowler}.',
  ],
  two: [
    '{batter} comes back for two.', 'Two runs to {batter}.', 'They run two. {score}.', 'Good running: two more.',
    '{batter} and {partner} pick up two.', 'Two off that one from {bowler}.', 'A couple of runs for {batter}.',
    '{batter} calls {partner} through for a couple.', 'Two added. {score}.', '{bowler} is taken for two.',
    'A useful two for {batter}.', 'Back for the second, and {batter} has two.',
  ],
  three: [
    'They run three! {score}.', 'Three to {batter}.', '{batter} and {partner} run hard for three.', 'Three runs off {bowler}.',
    'All the way back for a third.', 'Great running from {batter} and {partner}: three.', 'Three more on the total.',
    '{batter} collects three.', 'Up and down they go, and it is three.', 'Three taken off {bowler}. {score}.',
    'Hard work between the wickets brings three.', '{batter} turns it into three.',
  ],
  run_four: [
    'They have run all four!', 'Four, and every one of them run.', '{batter} and {partner} run four. {score}.',
    'Four all run to {batter}.', 'No boundary needed: they run four.', 'Remarkable running, four of them.',
    '{batter} gets four without the boundary.', 'Four runs, the hard way.', 'They keep going until it is four.',
    '{partner} and {batter} complete a fourth run.', 'All run, and four to the total.', 'Four off {bowler}, all of them run.',
  ],
  four: [
    'Four! {batter} beats the field.', '{batter} finds the boundary off {bowler}.', 'Four runs to {batter}. {score}.',
    'That is four, and {bowler} is made to pay.', 'Boundary! {batter} adds four.', '{batter} picks up four more.',
    'Four off {bowler}.', 'All the way to the rope for four.', '{batter} sends {bowler} to the boundary.',
    'A boundary for {batter}, and it is {score}.', 'Four! Just what {batter} wanted.', '{bowler} goes for four.',
    'Nobody can cut that off. Four.', '{batter} gets full value: four.',
  ],
  six: [
    'Six! {batter} clears the rope.', '{batter} takes {bowler} all the way for six.', 'That is huge from {batter}. Six!',
    'Six runs! {score}.', 'Up, over and gone for six.', '{batter} launches {bowler} for six.', 'Maximum! {batter} goes big.',
    'Six more to {batter}.', '{bowler} watches it go for six.', 'Over the rope! {batter} has six.',
    'No stopping that. Six off {bowler}.', '{batter} deals in sixes there. {score}.', 'All of that from {batter}: six.',
  ],
  wide: [
    'Wide from {bowler}.', 'That is a wide. One extra.', '{bowler} strays, and it is a wide.', 'Wide called. {score}.',
    'A wide, so {bowler} will have to bowl it again.', 'Extra to the batting side: wide.', '{bowler} misses the line. Wide.',
    'Too far from {batter}. Wide.', 'Wide, and a free run on the total.', 'The umpire signals wide.',
    '{batter} lets it go, and it is a wide.', 'One added through a wide.', 'Wide! {bowler} gives one away.',
  ],
  wide_runs: [
    'Wide, and they run as well: {runs}.', 'A wide that costs {runs} in all.', '{bowler} bowls a wide, and the batters run. {runs}.',
    'Wide, and more besides. {score}.', '{runs} from a wide.', 'The wide gets away, and they take {runs}.',
    'Expensive wide from {bowler}: {runs}.', 'They steal extra off the wide. {runs} in total.', 'Wide plus running makes {runs}.',
    '{batter} and {partner} run on the wide.', 'That wide turns into {runs}.', 'A wide, and {bowler} pays with {runs}.',
  ],
  wide_boundary: [
    'Wide, and it runs away to the boundary! {runs}.', '{runs} from a wide. It reached the rope.', 'A wide all the way to the boundary.',
    'Costly from {bowler}: a wide to the rope, {runs}.', 'Nobody stops the wide, and it is {runs}.', 'Wide and to the boundary. {score}.',
    '{runs} in extras from a single wide.', 'That wide beats everyone to the rope.', '{bowler} gives away {runs} with a wide.',
    'The wide finds the boundary. {runs} to the total.', 'A gift: wide, boundary, {runs}.', 'Wide, and it does not stop until the rope.',
  ],
  noball: [
    'No-ball from {bowler}.', 'That is a no-ball, and a free hit follows.', '{bowler} is in trouble: no-ball called.',
    'No-ball! {batter} will have a free hit.', 'The umpire calls no-ball. {score}.', 'An extra through a no-ball.',
    'No-ball, and {bowler} must bowl it again.', 'One added: no-ball.', '{bowler} hands {batter} a free hit with a no-ball.',
    'A no-ball costs {bowler} one run and a free hit.', 'No-ball called. Free hit to come.', 'Free run, free hit. No-ball from {bowler}.',
  ],
  noball_runs: [
    'No-ball, and {batter} scores off it too. {runs} in all.', '{runs} from the no-ball, with a free hit to come.', 'No-ball! {batter} makes it {runs}.',
    '{bowler} pays for the no-ball: {runs}.', 'They run on the no-ball. {runs}.', 'A no-ball worth {runs}. {score}.',
    '{batter} takes advantage of the no-ball. {runs}.', '{runs} off a no-ball, and a free hit follows.', 'No-ball, runs, and a free hit next.',
    'It is a no-ball, and {batter} adds to it. {runs}.', '{runs} on the total from the no-ball.', 'No-ball from {bowler}, and the batters run.',
  ],
  noball_four: [
    'No-ball, and {batter} hits it for four!', 'Four off a no-ball! {runs} in all.', '{batter} finds the boundary off the no-ball.',
    'No-ball and four. {bowler} is in trouble.', '{runs} from the no-ball, and a free hit to come.', 'Boundary off the no-ball! {score}.',
    'Four to {batter}, plus one for the no-ball.', '{batter} makes the no-ball count: four.', 'A no-ball goes to the rope. {runs}.',
    '{bowler} bowls a no-ball and concedes four off it.', 'Four, no-ball, free hit next. All going for {batter}.', 'No-ball! {batter} takes four as well.',
  ],
  noball_six: [
    'No-ball, and {batter} hits it for six!', 'Six off a no-ball! {runs} in all.', '{batter} clears the rope off the no-ball.',
    'No-ball and six. {bowler} is in trouble.', '{runs} from one no-ball, and a free hit to come.', 'Six off the no-ball! {score}.',
    'Six to {batter}, plus one for the no-ball.', '{batter} makes the no-ball count: six.', 'A no-ball goes over the rope. {runs}.',
    '{bowler} bowls a no-ball and concedes six off it.', 'Six, no-ball, free hit next. What a delivery for {batter}.', 'No-ball! {batter} takes six as well.',
  ],
  noball_extras: [
    'No-ball, and more extras with it: {runs}.', '{runs} in extras from the no-ball.', 'No-ball, and the batters gain more. {runs}.',
    'None off the bat, but the no-ball brings {runs}.', '{bowler} bowls a no-ball, and it costs {runs}.', 'A no-ball and extras. {score}.',
    'Extras mount: {runs} off the no-ball.', 'No-ball, {runs}, and a free hit to come.', 'The no-ball gets away for {runs}.',
    '{runs} without the bat, thanks to a no-ball.', 'Extras and a no-ball. {runs} on the total.', 'That no-ball turns into {runs}.',
  ],
  byes: [
    'Byes: {runs} to the total.', 'No bat on it, and they take {runs}.', 'They run byes. {score}.', '{runs} in byes.',
    'Past everyone, and {batter} and {partner} run byes.', 'Extras through byes: {runs}.', 'It gets through, and they pick up {runs} in byes.',
    'Byes taken. {runs}.', 'Nothing to {batter}, but byes to the team.', '{runs}, all byes.', 'The batters sneak byes.', 'Byes signalled. {score}.',
  ],
  byes_boundary: [
    'Byes, all the way to the boundary! {runs}.', '{runs} in byes. It reached the rope.', 'No bat on it, but it runs to the boundary.',
    'Nobody stops it: {runs} in byes.', 'Byes to the rope. {score}.', 'It beats everyone and goes for {runs} in byes.', 'A boundary in byes. {runs}.',
    '{runs} to the total, none of them to {batter}. Byes.', 'Byes, and plenty of them: {runs}.', 'It races to the rope for byes.',
    'Extras again, byes to the boundary.', 'The rope stops it, nothing else did. Byes.',
  ],
  legbyes: [
    'Leg-byes: {runs}.', 'Off the body, and they run. {runs} in leg-byes.', 'They take leg-byes. {score}.', '{runs} in leg-byes.',
    'No bat, but {batter} and {partner} run leg-byes.', 'Leg-byes signalled. {score}.', 'Extras through leg-byes: {runs}.',
    'It hits {batter} and they get leg-byes.', '{runs}, all leg-byes.', 'Leg-byes to the total, nothing to {batter}.',
    'The batters pick up leg-byes.', 'It comes off the body for {runs}, leg-byes.',
  ],
  legbyes_boundary: [
    'Leg-byes, all the way to the boundary! {runs}.', '{runs} in leg-byes. It reached the rope.', 'Off the body and to the boundary: leg-byes.',
    'Leg-byes to the rope. {score}.', 'Nobody stops it: {runs} in leg-byes.', 'It hits {batter} and runs to the boundary. Leg-byes.',
    'A boundary in leg-byes. {runs}.', '{runs} to the total, none of them to {batter}. Leg-byes.', 'It races to the rope for leg-byes.',
    'Off the body, past everyone, {runs} in leg-byes.', 'Leg-byes, and plenty of them: {runs}.', 'Extras to the boundary, in leg-byes.',
  ],
  bowled: [
    'Bowled! {bowler} gets {out}.', '{out} is bowled by {bowler}.', 'Through {out}, and bowled! {score}.', 'Wicket! {bowler} hits the stumps.',
    'Gone! {out} is bowled.', '{bowler} knocks {out} over. Bowled.', 'The stumps are hit, and {out} has to go.', 'Bowled! {bowler} strikes.',
    '{out} misses, {bowler} does not. Bowled.', '{bowler} beats {out} and hits the stumps.', 'Clean bowled! {out} departs.', 'Out! {bowler} bowls {out}.',
  ],
  caught: [
    'Caught! {out} has to go.', '{fielder} takes the catch, and {out} is out.', 'Out! {out} is caught off {bowler}.', 'In the air, and taken by {fielder}!',
    'Wicket! {bowler} has {out} caught.', '{out} departs, caught by {fielder}.', 'Catch taken! {score}.', '{bowler} strikes: {out} is caught.',
    '{out} finds {fielder}, and that is the end of the stay.', '{fielder} holds on, and {bowler} has a wicket.', 'Gone! Caught off {bowler}.', 'Up it goes, and {fielder} makes no mistake.',
  ],
  caught_bowled: [
    'Caught and bowled! {bowler} does it alone.', '{bowler} takes the catch off {out}.', 'Back to {bowler}, and {out} is out.',
    'Out! {bowler} catches {out}.', 'Wicket! {bowler} holds on to the return catch.', '{out} is caught and bowled by {bowler}.', 'Caught and bowled. {score}.',
    '{bowler} needs no help there. {out} departs.', 'Return catch taken! {out} has to go.', '{out} gives it back to {bowler}, who holds on.',
    'Gone! Caught by the bowler.', '{bowler} bowls it and {bowler} catches it.',
  ],
  lbw: [
    'LBW! {out} is out.', 'Given! {bowler} traps {out} lbw.', '{out} is lbw to {bowler}. {score}.', 'Up goes the finger: lbw.', 'Out lbw! {bowler} strikes.',
    '{bowler} appeals, and {out} has to go. LBW.', 'Wicket! {out} is trapped by {bowler}.', 'Lbw, and {out} departs.', '{out} misses it and is given lbw.',
    '{bowler} gets the decision: {out} lbw.', 'Gone lbw! {out} walks off.', 'The umpire agrees with {bowler}. LBW.',
  ],
  stumped: [
    'Stumped! {out} is out.', '{fielder} whips off the bails, and {out} is stumped.', '{out} is out of the crease, and stumped.', 'Stumped off {bowler}. {score}.',
    'Wicket! {bowler} and {fielder} combine to stump {out}.', 'Quick hands from {fielder}. Stumped!', 'Gone! {out} cannot get back in time.', '{out} is beaten by {bowler} and stumped.',
    'The bails are off, and {out} departs.', 'Stumped! {bowler} has a wicket.', 'Out! {fielder} makes no mistake with the stumping.', '{bowler} draws {out} out. Stumped.',
  ],
  hit_wicket: [
    'Hit wicket! {out} has to go.', '{out} breaks the stumps and is out.', 'Hit wicket, a rare one. {out} departs.', 'Out! {out} is hit wicket off {bowler}.',
    'Wicket to {bowler}: {out} disturbs the stumps.', '{out} knocks the bails off. Hit wicket.', 'Not how {out} wanted to go. Hit wicket.', 'Gone, hit wicket! {score}.',
    '{bowler} gets a wicket with some help from {out}.', 'The bails fall, and {out} did it. Out.', 'Hit wicket! {out} walks off.', '{out} is out, hit wicket.',
  ],
  run_out: [
    'Run out! {out} is short.', '{out} is run out. {score}.', 'Gone! {out} cannot make the ground.', 'Wicket through a run-out: {out} departs.',
    '{out} does not get home. Run out!', 'Trouble between the wickets, and {out} is run out.', 'Run out! The chance is taken.', 'Out! {out} is short.',
    'The stumps are broken with {out} short. Run out.', 'A run-out ends the stay of {out}.', '{out} has to go, run out.', 'They risk it, and {out} is run out.',
  ],
  wide_out: [
    'Wide, and a wicket too! {out} is {how}.', '{out} is {how} off a wide.', 'It is a wide, but {out} has to go: {how}.', 'Out off a wide! {out} is {how}. {score}.',
    'A wide brings a wicket. {out} is {how}.', 'Wide called, and still {out} is {how}.', 'An extra and a wicket: {out} {how} off the wide.', '{out} departs off a wide, {how}.',
    'Wide! And {out} is {how}.', 'The wide counts, and so does the wicket. {out} is {how}.', 'Gone off a wide. {out} is {how}.', '{bowler} bowls a wide, and {out} is {how}.',
  ],
  noball_out: [
    'No-ball, but {out} is {how}!', '{out} is {how} off a no-ball.', 'It is a no-ball, and still {out} has to go: {how}.', 'Out off a no-ball! {out} is {how}. {score}.',
    'A no-ball brings a wicket. {out} is {how}.', 'No-ball called, and yet {out} is {how}.', 'An extra and a wicket: {out} {how} off the no-ball.', '{out} departs off a no-ball, {how}.',
    'No-ball! And {out} is {how}.', 'The no-ball counts, and so does the wicket. {out} is {how}.', 'Gone off a no-ball. {out} is {how}.', '{bowler} bowls a no-ball, and {out} is {how}.',
  ],
} as const satisfies Record<string, readonly string[]>;
export type BallClass = keyof typeof BANK;

/** Lines for special moments, used in place of the general ones when every fact holds. */
export const MOMENTS = {
  win: [
    'That wins it! {team} finish on {score}.', '{team} win the match!', 'It is all over: {team} have won.', 'The winning runs! {score}.',
    '{team} get home. Match won.', 'Done! {team} complete the chase.', 'The chase is complete, and {team} win.', 'Victory for {team}!',
  ],
  hundred: [
    'A hundred for {batter}!', 'Century! {batter} gets there.', '{batter} reaches three figures. A hundred!', 'That is a century for {batter}. {score}.',
    'Hundred up for {batter}!', '{batter} has a hundred in this match.', 'Take a bow, {batter}: a century.', 'A century to {batter}, off {bowler}.',
  ],
  fifty: [
    'Fifty for {batter}!', '{batter} reaches a half-century.', 'That brings up the fifty for {batter}.', 'Half-century! Well played, {batter}.',
    'Fifty up for {batter}. {score}.', '{batter} passes fifty, off {bowler}.', 'A half-century to {batter}.', '{batter} gets to fifty.',
  ],
  duck: [
    '{out} goes without scoring.', 'A duck for {out}!', '{out} is out for a duck.', 'Nothing to show for {out}: a duck.', '{out} departs for a duck. {score}.',
    'No runs for {out}, and out. {score}.', 'Out for a duck! {out} has to go.', '{bowler} sees {out} leave without scoring.',
  ],
  free_hit_dot: [
    'Free hit wasted! No run.', '{batter} gets nothing from the free hit.', 'A free hit, and {bowler} gives nothing away.', 'No run off the free hit. {score}.',
    '{bowler} survives the free hit.', 'The free hit comes and goes without a run.', '{batter} cannot cash in on the free hit.', 'Dot ball, even on a free hit.',
  ],
  free_hit_six: [
    'Free hit, and it goes for six!', '{batter} makes the free hit count. Six!', 'Six off the free hit! {score}.', 'The free hit clears the rope.',
    '{bowler} pays for the free hit: six.', 'Free hit, full reward. Six to {batter}.', 'Six! No better use of a free hit.', '{batter} takes the free hit all the way.',
  ],
  last_over_dot: [
    'A dot in the last over! {score}.', 'No run, and this is the last over.', '{bowler} gives nothing away in the final over.', '{batter} cannot score, and this is the last over.',
    'Dot ball in the final over from {bowler}.', 'Last over, and no run.', 'A valuable dot this late. {score}.', 'Nothing off that one in the last over.',
  ],
} as const satisfies Record<string, readonly string[]>;
export type Moment = keyof typeof MOMENTS;
