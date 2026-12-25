# Scoring rules and required tests

Part of the [specification](SPEC.md). The cricket engine must follow this file, and its tests are written from this file, **not** from the engine's output.

**Source status.** MCC's site and the BCCI copy of the Laws could not be opened while writing this. Each rule is marked:
- **[S]** confirmed in a secondary source (Wikipedia, citing the Laws or ICC conditions).
- **[V]** from working knowledge, **to be checked against the official Laws before the engine is accepted**.

---

## 1. What the engine receives

The simulator describes what physically happened. The engine works out the score. These inputs are kept separate because confusing them causes most scoring bugs:

| Input | Meaning |
|---|---|
| `delivery` | `legal`, `wide` or `noball` |
| `contact` | `bat`, `body` or `none`; decides whether runs go to the batter, leg-byes or byes |
| `runsRun` | Runs the batters **physically completed**. Zero for a boundary |
| `boundary` | 0, 4 or 6 |
| `dismissal` | None, or kind, player out, fielder |
| `endBroken` | Run-outs only: `striker` end or `bowler` end |

**The strike rule in one line:** ends change if `runsRun` is odd. Penalties and boundaries never change ends.

## 2. Rules

**Extras and credit**

| Case | Team | Batter | Faced | Bowler charged | Legal |
|---|---|---|---|---|---|
| Runs off the bat, n | n | n | Yes | n | Yes |
| Bye or leg-bye, n [V] | n | 0 | Yes | 0 | Yes |
| Wide, plus n run [S] | 1 + n, all wides | 0 | No | 1 + n | No |
| Wide to the boundary [S] | 5 wides | 0 | No | 5 | No |
| No-ball, n off the bat [S] | 1 + n | n | Yes [V] | 1 + n | No |
| No-ball, n byes or leg-byes [V] | 1 + n | 0 | Yes | 1 | No |

**Free hit**
- Follows every no-ball. It carries over if the free hit is itself a wide or no-ball. [S]
- Possible dismissals on a no-ball or free hit: run out, hit the ball twice, obstructing the field. [S] The simulator produces only run-outs.
- A free hit that is called wide has the same limits, so no stumping. [V]
- A free hit can never cross into the next over: every ball that keeps it alive is illegal, so the over is still going.

**Dismissals**

| Kind | Runs counted | Bowler credited | New batter's end |
|---|---|---|---|
| Bowled, lbw, stumped, hit wicket | None, except the wide penalty if stumped off a wide [V] | Yes | Striker's |
| Caught | None [S] | Yes [S] | Striker's, even if they crossed (2022 change) [V] |
| Run out | Completed runs and penalties; not the run in progress [S] | No [V] | The end where the wicket was broken [V] |

- Possible off a wide: stumped, run out. Hit wicket and obstruction also exist in the Laws but are not simulated. [V]
- The survivor of a run-out is at the other end from the broken wicket.
- **Order of operations:** place batters after the ball, bring in the new batter, *then* change ends if the over is complete.

**Overs and bowlers**
- An over is 6 legal balls. A bowler has at most 4 overs and never two in a row.
- A maiden has no runs *charged to the bowler*. Byes and leg-byes do not spoil it. [V]

**End of innings and match**
- Ends at 10 wickets, 120 legal balls, or the target reached.
- **The match ends the instant the winning run is scored; nothing later on that ball counts** [V]:
  - Running: only the runs needed count.
  - Boundary: the whole boundary counts.
  - A wide or no-ball penalty counts first. If it wins the match, runs hit off that ball do not count, and neither does a wicket.
- Finishing one short of the target is a tie. No Super Over.

> **Correction.** The blueprint said runs from the winning hit always count in full. That holds only for boundaries.

**Not simulated:** overthrows, penalty runs, short runs, retirements, timed out, obstruction, hit twice, rain rules. The engine rejects these inputs instead of guessing.

---

## 3. Unit tests

A is on strike, B is the non-striker, N is the new batter. The ball is mid-over unless stated. "Next" is who faces the next ball.

**Runs**

| ID | Ball | Team | Batter | Bowler | Next |
|---|---|---|---|---|---|
| R1 | Dot | 0 | 0 | 0 | A |
| R2 | Run 1 | 1 | 1 | 1 | B |
| R3 | Run 2 | 2 | 2 | 2 | A |
| R4 | Run 3 | 3 | 3 | 3 | B |
| R5 | Boundary 4 | 4; fours +1 | 4 | 4 | A |
| R6 | Run 4, no boundary | 4; fours +0 | 4 | 4 | A |
| R7 | Six | 6; sixes +1 | 6 | 6 | A |
| R8 | Run 1, last ball of over | 1 | 1 | 1 | A |
| R9 | Dot, last ball of over | 0 | 0 | 0 | B |
| R10 | Boundary 4, last ball of over | 4 | 4 | 4 | B |

**Extras** (legal: only E8-E11)

| ID | Ball | Team | Batter / faced | Bowler | Next |
|---|---|---|---|---|---|
| E1 | Wide | 1 | 0 / no | 1 | A |
| E2 | Wide, run 1 | 2 | 0 / no | 2 | B |
| E3 | Wide, run 2 | 3 | 0 / no | 3 | A |
| E4 | Wide to boundary | 5 | 0 / no | 5 | A |
| E5 | No-ball, no run | 1 | 0 / yes | 1 | A |
| E6 | No-ball, run 1 off bat | 2 | 1 / yes | 2 | B |
| E7 | No-ball, run 3 off bat | 4 | 3 / yes | 4 | B |
| E8 | Bye, run 1 | 1 | 0 / yes | 0 | B |
| E9 | Leg-bye, run 1, last ball of over | 1 | 0 / yes | 0 | A |
| E10 | Byes to boundary | 4 | 0 / yes | 0 | A |
| E11 | Leg-bye, run 2 | 2 | 0 / yes | 0 | A |
| E12 | No-ball, boundary 4 off bat | 5 | 4 / yes | 5 | A |
| E13 | No-ball, six | 7 | 6 / yes | 7 | A |
| E14 | No-ball, run 1 bye | 2 | 0 / yes | 1 | B |
| E15 | No-ball, leg-byes to boundary | 5 | 0 / yes | 1 | A |
| E16 | Wide after 5 legal balls | 1; over continues | 0 / no | 1 | A |
| E17 | Six legal balls, only 2 leg-byes | 2; **maiden** | | 0 | |
| E18 | Six dots and one wide | 1; **not a maiden** | | 1 | |

**Free hits**

| ID | Sequence | Expected |
|---|---|---|
| F1 | No-ball, dot, next ball | Dot is a free hit; next ball is not |
| F2 | No-ball, wide, ball | Free hit still active on the third |
| F3 | No-ball, no-ball, ball | Free hit still active on the third |
| F4 | Bowled, caught, lbw or stumped on a free hit | Rejected as invalid |
| F5 | Run out on a free hit | Wicket falls; bowler not credited |
| F6 | Free hit called wide, stumped | Rejected as invalid |
| F7 | 10,000 random matches | No over ever starts with a free hit |

**Wickets**

| ID | Ball | Team | Bowler wicket | Next |
|---|---|---|---|---|
| W1 | Bowled | 0 | Yes | N |
| W2 | Caught, batters had crossed | 0 | Yes | N |
| W3 | Caught, last ball of over | 0 | Yes | B |
| W4 | lbw; hit wicket; stumped off a legal ball | 0 | Yes | N |
| W5 | Stumped off a wide | 1, not legal, not faced | Yes | N |
| W6 | Run out on the 1st run, bowler's end (A out) | 0 | No | B |
| W7 | Run out on the 1st run, striker's end (B out) | 0 | No | N |
| W8 | Run out on the 2nd run, striker's end (A out) | 1 to A | No | N |
| W9 | Run out on the 2nd run, bowler's end (B out) | 1 to A | No | A |
| W10 | W6 on the last ball of the over | 0 | No | N |
| W11 | W8 on the last ball of the over | 1 to A | No | B |
| W12 | No-ball, run out on the 1st run, bowler's end | 1; free hit next | No | B |
| W13 | Wide, 1 completed, run out on the 2nd at striker's end | 2 wides | No | N |
| W14 | Bowled off a no-ball; caught off a wide | Rejected | | |
| W15 | Tenth wicket | Innings ends; no new batter | | |

**Ends of innings and matches**

| ID | Situation | Expected |
|---|---|---|
| I1 | Need 1, run 1 | Win, +1 |
| I2 | Need 1, ran 2 | Win, **+1** |
| I3 | Need 1, boundary 4 | Win, +4 |
| I4 | Need 3, six | Win, +6 |
| I5 | Need 1, wide to boundary | Win, **+1**; no legal ball used |
| I6 | Need 1, no-ball hit for six | Win, **+1**; batter 0 |
| I7 | Need 2, no-ball hit for six | Win, +7; batter 6 |
| I8 | Need 2, no-ball, ran 3 | Win, +2; batter 1 |
| I9 | Need 1, stumped off a wide | Win; no wicket |
| I10 | Need 1, run out going for a 2nd | Win, +1; no wicket |
| I11 | Need 1, last wicket falls | **Tie** |
| I12 | Need 2 off the 120th ball, run 1 | **Tie** |
| I13 | 119 legal balls, then a wide | Innings continues |
| I14 | Winning runs off the 120th ball | Win |
| I15 | First innings all out at 14.3 | Target is total + 1; openers in; later overs void |
| I16 | Fifth over, or consecutive overs, for a bowler | Rejected |
| I17 | 87 legal balls, 124 runs | Overs 14.3, run rate 8.55 |

---

## 4. Independent proof

Unit tests show agreement with our reading. These catch mistakes *in* that reading:

1. **Invariants** over 10,000 random matches: batter runs + extras = total; bowler charges + byes + leg-byes = total; each over has 6 legal balls unless the innings ended; balls faced = deliveries − wides; bowler wickets + run-outs = wickets.
2. **A second calculation.** SQL recomputes every scorecard from the raw `balls` rows. It must match the engine exactly.
3. **Real matches.** Replay at least 200 T20 matches from Cricsheet's ball-by-ball JSON, which records batter, non-striker, bowler, runs, extras and wickets per ball. Our totals, and our predicted striker on every ball, must match. Skip matches with unsupported events and list how many. Its format does not directly give the end broken in a run-out, so work that out from the next ball and count those as unverified. Confirm the data licence before use, and keep the files out of the repository.
4. **A person who knows cricket** signs off every [V] rule against the official Laws.

The engine is accepted only when all four pass.

| Proof | Status | Where |
|---|---|---|
| Unit cases, section 3 | Passed | `packages/engine/test/rules.unit.test.ts`, F7 in `matches.ts` |
| 1. Invariants, 10,000 matches | Passed | `packages/engine/test/matches-*.unit.test.ts` |
| 2. SQL recount, 200 matches | Passed | `apps/server/test/integration/recount.test.ts` |
| 3. Real matches | Run on 1,774 matches: 1,597 match completely, 177 do not. No engine error found; see below | `npm run replay -- <folder>` |
| 4. Sign-off of every [V] rule | **Waiting for a person** | |

I15's "later overs void" is work for the ball writer. It passes in `apps/server/test/integration/writer.test.ts`.

### Real matches: results (2026-12-27)

Source: `t20s_male_json.zip` from [Cricsheet](https://cricsheet.org), last changed 2026-12-21, 3,697 matches. 1,774 were replayed (405,203 balls). The other 1,923 were skipped: 1,469 were played under the old catch rule, and the rest had events we do not support, such as overthrows, rain rules or retirements.

- **Runs and wickets** agree in all but 3 matches.
- **The predicted batters** were compared on 403,484 balls. They disagree on about 240, or 0.06%.

| Disagreement | Matches | Our reading |
|---|---|---|
| A batter is replaced with no dismissal recorded | 15 | Unrecorded retirement. It also upsets the order of later batters |
| The two batters are at opposite ends from ours | 157 | 171 cases. 138 follow a single, out of about 131,500 singles. Likely short runs, which we do not support, or recording errors. Not proven case by case |
| Other | 8 | The file contradicts itself (a target or margin that does not fit its own balls, an innings that stops early), one bowler is given 5 overs or consecutive overs, or two winning runs are recorded where one was needed |

A match can appear in more than one row.

**Evidence for [V] rules.** This supports the sign-off but does not replace it:
- *New batter takes strike after a catch:* in matches with no unrecorded replacement, 6 disagreements in about 13,600 catches. One of those matches was on 2 October 2022, in a series that may still have used the old rule.
- *A penalty that wins the match ends it:* with 1 needed, all 6 no-balls and all 27 wides are recorded as exactly 1 run.
- *Runs beyond the winning one do not count:* no exception except the match noted above.
- *New batter's end after a run-out:* **not tested**, because we work out the broken end from the next ball (1,749 cases).

Proof 3 skips matches before October 2022, when the batter's end after a catch changed. Cricsheet's data is offered under the Open Data Commons Attribution License, so credit Cricsheet wherever results are published.
