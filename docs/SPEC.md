# Krikbuzz Live: implementation specification

Version 1.0. **Approved 2026-12-27.** Build progress is in the README.

This is the single source of truth, with two companions: [API_CONTRACT.md](API_CONTRACT.md) for every request and message, and [SCORING_RULES.md](SCORING_RULES.md) for cricket rules and tests. If documents disagree, the order is: problem statement, API contract, scoring rules, this file. `BLUEPRINT.md` is background only.

**Change rule.** After approval, a change to architecture, schema or contract needs your agreement and an entry in §16.

---

## 1. What changed after your review

| # | Problem | Correction | What it means for the build |
|---|---|---|---|
| 1 | Shortening `since=0` broke the contract | Every ball is returned, always. Paging only if a client asks | Replies are streamed. Data grows with running time; managed in §4.4 |
| 2 | Over 0 of a new match had no window | The next match opens for over 0 *before* the current one can finish | A round has a `scheduled` state; one lookup rule in the contract (§6) |
| 3 | Templates are not AI commentary | An AI-written line bank covers every kind of ball. Templates are emergency only, and counted as failures | Bank ships in the repository; coverage and accuracy tests (§7) |
| 4 | Scoring rules too loose | A separate rulebook with 67 test cases and four kinds of proof | Also fixes **my error** on winning runs |
| 5 | Win-probability model underexplained | A defined two-table dynamic-programming model | Testing it exposed a **real flaw**, now fixed (§8) |
| 6 | Fork replayed real balls onto an impossible match | Futures come from an independent simulation | Runs in memory, read-only, on a separate thread (§9) |
| 7 | Unchecked messages could be published | Nothing is published without a positive "safe" decision | Some clean messages are refused during an AI outage (§10) |
| 8 | Response shapes undefined | Full API contract, marking required against proposed | Contract tests are written first |
| 9 | Estimate too low | Re-estimated, with gates and less scope (§14) | Mandatory release is finished and proven before signature features |

**Two places where I am adding something you did not ask for**
- **Rate limiting moves from Redis to PostgreSQL.** Redis then has one job, ball notifications, and losing it weakens no rule.
- **The first bonus feature comes before the signature features.** It is worth up to 30 points; the signature features have no line of their own on the checklist.

---

## 2. Product, in brief

*Every ball moves the match.* Score apps say what happened; we show how much it mattered. The core loop: watch, understand, call the next over.

**Signature features:** the Pulse with turning points; Fork the Match; Catch-Up Reel. Teams and players are fictional.

---

## 3. Stack and architecture

| Part | Choice |
|---|---|
| Language | TypeScript, Node 24 LTS |
| Web | React + Vite, PWA |
| Server | Express, `ws`, Zod |
| Data | PostgreSQL; SQL migrations in the repository |
| Between instances | Redis pub/sub |
| LLM | Adapter with a primary and a backup provider |
| Tests | Vitest, Playwright, own WebSocket load script |
| Hosting | One always-on server near India, Docker Compose: Caddy, 2 app instances, PostgreSQL, Redis (to be confirmed) |

```mermaid
flowchart LR
  C[Web client] <-->|HTTPS and /ws, one origin| P[Caddy]
  P <--> A1[App 1]
  P <--> A2[App 2]
  A1 & A2 <--> PG[(PostgreSQL: the truth)]
  A1 & A2 <--> R[(Redis: a doorbell)]
  A1 & A2 -.async.-> L[LLM adapter]
```

One program, two copies. Modules: `auth`, `api`, `ball-writer`, `simulator`, `hub`, `predictions`, `leaderboard`, `chat`, `moderation`, `commentary`, `ask`, `pulse`, `fork`. The `engine` package is pure: no database, network, clock or uncontrolled randomness.

Repository: `apps/web`, `apps/server`, `packages/engine`, `packages/contract`, `tests`, `docs`.

---

## 4. Ball delivery

### 4.1 Writing a ball

One transaction, and the only path that stores balls, including `/simulate`:

1. Lock the match row. For the automatic simulator, stop if `next_ball_at` is still in the future. Both instances try; only one succeeds.
2. Generate the ball, apply the engine, check the invariants.
3. If it starts an over, change that over from `open` to `live`.
4. Add 1 to `last_seq`. Insert the ball with that `seq` and its commentary line. Update innings and over.
5. If a match or innings ended, or the next round must open, do that here.
6. Commit. **Then** publish to Redis.

A rollback restores `last_seq`, so there are no gaps. The lock makes commit order equal `seq` order.

### 4.2 Delivering a ball

Each connection has a `cursor` (last `seq` sent) and a state. The hub has a `head` (highest `seq` known).

1. Check the request. Register the connection in `REPLAY`. **Only then** read `last_seq` into `head`.
2. Send balls after `cursor`, in order, in batches, waiting when the socket is full.
3. When `cursor` has reached `head`, switch to `LIVE` in the same synchronous step as the check.
4. A new ball N: in `REPLAY`, only raise `head`. In `LIVE`: N = cursor + 1, send; N ≤ cursor, ignore; anything higher, return to `REPLAY`.

A Redis message holds only the match ID. The hub reads the balls from the database, so a false, late or repeated message cannot corrupt a stream.

**Why nothing is lost.** A ball landing during replay was committed either before our read, so the read includes it, or after, so its notification raises `head` and forces another read. The switch cannot be interrupted.

### 4.3 Safety nets

- Every 250 ms (500 ms until step 5; shortened for more margin on a slow machine), hubs with viewers compare `last_seq` with `head`. This covers lost messages and a complete Redis outage.
- The latest 500 balls are kept in memory for fast reconnects.
- A `LIVE` client with more than 1 MB unsent is closed with 4008. During `REPLAY` we slow down instead of closing.
- Clients apply a ball only if it is `lastSeq + 1`: lower is dropped, higher triggers a reconnect.

### 4.4 The cost of never shortening `since=0`

The demo bowls about 34,560 balls a day. At an estimated 600-700 bytes each, that is about 20-25 MB a day uncompressed, and a full replay must finish before live balls can follow. Fifty clients replaying one day would pull over 1 GB. After several days, such a test could take minutes on a small server.

We follow the contract and control the *length of history*, never the reply:
- Launch the evaluation demo from a clean database shortly before submission, and do not reset it after that.
- Stream from the database; compress HTTP replies.
- Our own app never uses `since=0`. It loads a scorecard, then connects with its `asOfSeq`.
- **Test:** 100,000 stored balls. `since=0` returns all of them in order, and other clients' live delay stays within target.

**Measured in build step 3** on the development laptop (`npm run load -- 5 100000 50`), with 101,853 stored balls, about three days of play:

| Test | Result |
|---|---|
| `since=0` over HTTP | Complete in about 6 s |
| 2 full WebSocket replays at once | 7.4 s each; 50 live viewers at most 72 ms behind |
| 50 full WebSocket replays at once | 46.6 s; 50 live viewers at most 372 ms behind |

**Step 3 gate, passed 2026-12-27** (`npm run load -- 300`): 50 viewers on two instances for 5 minutes, then an instance killed, a mass reconnect and Redis paused. Every viewer received every ball once, in order. Steady play: median 16 ms, 99% within 51 ms, worst 78 ms. Worst with Redis paused: 417 ms. Longest gap between balls: 2.53 s.

In all these tests, client and servers shared one machine, so network limits are not included. Repeat this on the real server. Remaining risk: contract question 8.

---

## 5. Simulator

- One ball every **2.5 s**, never over 3 s, including across innings and matches. T20 length; a match takes about 10-11 minutes, then a new round begins. `seq` continues.
- **Weights depend on** phase, *wickets in hand*, required rate and free hit. Small per-player adjustments average out to neutral at each batting position.
- Randomness derives from the round's seed and the ball number, so a restart continues the same match.
- Scenarios exist only through admin `/simulate`.

**Tuning targets, measured over 20,000 matches:** first-innings average 150-175; 5-8 wickets an innings; the side batting first wins 45-55%; ties below 3%. **Measured** (`npm run measure`, 20,000 matches): first-innings average 163.2; 6.3 and 5.6 wickets; side batting first wins 50.3%, chasing 47.6%; ties 2.1%.

---

## 6. Predictions

**Scoring.** Total runs in the over, extras included. Right bucket 10; neighbouring bucket, either side, 3; otherwise 0.

**States:** `open` → `live` (locked) → `completed` → `settled`, or `open` → `void` if never bowled. An over cut short is scored on the runs it had. `void` gives no points and leaves streaks alone.

**Windows**

| Over | Opens | Locks |
|---|---|---|
| Any over in the current round | When the round is created | When its first ball is committed |
| Innings 2, over 0 | Same, so it is open throughout innings 1 | Same |
| **Innings 1, over 0 of the next round** | When the current chase is near its end | Same |

The next round is created, with all its overs, by the first ball after which any of these is true in the second innings: **24 or fewer runs needed, 4 or fewer wickets left, or 12 or fewer balls left.**

*Why these numbers.* One ball adds at most 7 runs in our simulator, and takes at most one wicket. From just outside each limit, the match cannot end in fewer than about 3 further balls, so the window lasts at least roughly 7-10 seconds, and usually far longer. The very first round after launch gets a 30 s window before its first ball.

*A side effect.* While that window is open, innings 1 over 0 means the *next* match unless `round` is given. This affects only that one over, and the reply states the round.

**Locking**
1. The submission takes a shared lock on the over's row, confirms `open`, and inserts.
2. The first ball of the over must update the same row, in the ball's own transaction.
3. So one goes first: the call counts, or it gets 409. No timers are involved.
4. Unique (`user_id`, `over_id`) blocks duplicates. No edits.

**Settling.** One transaction moves `completed` to `settled`, scores calls and updates totals. Only the transaction that makes that move may score. A sweep repairs anything missed after a crash.

**Balance.** `6-10` is a strong default under the required scoring; in my prototype it was the best choice on average in every phase. Phase differences alone do not fix this. We keep the rules, and reward courage separately with XP for exact calls that few fans made.

---

## 7. Commentary

**Guarantee: every ball is stored with an AI-written line, even if every provider is down.**

| Layer | Source | Counts as AI? |
|---|---|---|
| 1. Bank (`ai_bank`) | Lines written by AI during development, checked, stored in the repository | Yes |
| 2. Live (`ai_live`) | Fresh line written after the ball is sent; replaces the bank line | Yes |
| 3. Emergency (`template`) | Fixed text, if the bank lookup itself fails | **No.** Triggers an alert; target is zero |

**Coverage.** Every ball belongs to exactly one class: dot; 1; 2; 3; all-run four; four; six; wide; wide with runs; wide to the boundary; no-ball by result; byes; leg-byes; each kind of dismissal, including off wides and no-balls. Each class has at least 12 general lines, which guarantees a match. More specific lines (last over, fifty, winning runs) are preferred when they apply. The build fails if a class is short.

**A bank line cannot be wrong about a ball:**
1. Each line declares the facts it needs, such as `boundary = 4`. It can be chosen only if all are true for this ball.
2. Names, scores and numbers appear only as slots filled from the ball.
3. A line may not mention shot, direction, fielder, pitch, crowd or mood unless through a slot or declared fact.
4. An automatic check rejects forbidden claims, digits and undeclared facts.
5. All lines are read by a person once.
6. Test: 10,000 simulated matches, every line rechecked against its ball, zero mismatches.

The last 30 lines used are avoided, to limit repetition.

**Live lines.** 2-6 balls per call, only while fans are watching and budget remains. The same checks apply; failure keeps the bank line. Timeout 4 s, one retry, dropped after 30 s. After 5 failures or a 429, pause for 60 s.

**Built in step 5.** 28 classes with at least 12 lines each, and 7 special moments with 8 each, written by Claude. The check allows only known words, so a live line with any new word is refused. Checked over 10,000 simulated matches (2.5 million balls): no false claim. Point 5, reading by a person, is still to do. Lines are in `apps/server/src/commentary/bank.ts`.

**Be open about this.** Bank lines are AI-written but not generated at that moment. `source` shows which is which, and we say so if asked. Run evaluations with a working key and enough quota that judges also see live lines.

---

## 8. The Pulse

**What it is:** an estimate from *our simulator's* rules. Label everywhere: "Simulator estimate". It is not a real-world forecast.

### 8.1 State

| Variable | Second innings | First innings |
|---|---|---|
| Runs | `r`, still needed (target − score) | `s`, scored |
| Balls | `b`, legal balls left | `b` |
| Wickets | `w`, in hand | `w` |
| Free hit | `f`, yes or no | `f` |

Phase follows from `b`, and required rate from `r` and `b`, so both are included.

For each state, `p(o)` is the chance of outcome `o` for an average player, taken from the same weights the simulator uses. Outcome `o` adds `runs`, uses `legal` (0 or 1) balls, takes `out` (0 or 1) wickets, and sets the next free hit `f'`.

### 8.2 Second innings: chance the chasing side wins

- `r ≤ 0`: **1**
- `b = 0` or `w = 0`: **0.5** if `r = 1` (a tie), otherwise **0**
- Otherwise: **V₂(r, b, w, f) = Σ p(o) × V₂(r − runs, b − legal, w − out, f')**

### 8.3 First innings: chance the side batting first wins

- When the innings ends on `s`: **1 − V₂(s + 1, 120, 10, no)**. This is the model of the opponent's chase.
- Otherwise: **V₁(s, b, w, f) = Σ p(o) × V₁(s + runs, b − legal, w − out, f')**

Wides and no-balls leave `b` unchanged but always add runs, so filling the tables by `b`, then by runs, never needs a value not yet calculated. Runs are capped at 360, where the result is already decided.

### 8.4 What follows

- The line always shows the side batting first: V₁ in the first innings, 1 − V₂ in the second. The two agree at the break, so there is no false jump.
- **Impact** of a ball = value after − value before. All impacts in a match add up exactly to the final result minus the starting value.
- **Turning point** = the over with the largest net change, if at least 10 points.
- *Player choice:* DP for the line, because it is instant and has no random jitter. Monte Carlo is the independent check, and powers Fork.

### 8.5 What testing showed

I ran a throwaway calculation, kept outside the project.

| Situation: 41 needed off 33, 7 wickets in hand | Fixed weights | Weights that weaken with wickets lost |
|---|---|---|
| Before the ball | 68.5% | 73.6% |
| After a dot | 63.4% | 71.6% |
| After a four | 78.2% | 80.2% |
| **After a wicket** | **63.3%** | **57.1%** |

With fixed weights, a wicket hurt no more than a dot: the feature would have looked broken. **Later batters must be weaker, in both the simulator and the tables.** The tables took about 0.6 s to build. For the fixed-weight version, 200,000 random finishes gave 68.4% against 68.5%.

**Rechecked with the finished simulator (build step 2).** For the same situation: before 82.0%, after a dot 79.9%, a four 88.1%, a wicket 69.2%. Before a match the tables give the side batting first 51.3%; simulated matches give 51.4%, counting a tie as half. Needing fewer runs never lowered the chance in any state.

**Fill order matters in the first-innings table.** A no-ball leads to the *free-hit* value with the same balls left and more runs, so both free-hit values must be filled for a run total before moving to a lower one. My prototype got this wrong and showed 23.9% before a match.

### 8.6 Assumptions and tests

*Not included:* which named players are in, a batter being settled, bowlers' remaining overs, pitch, weather.

*Tests:* end states; small cases worked out by hand; Monte Carlo agreement within 1 point on 50 states; impacts add up; fewer runs needed never lowers the chance beyond a small tolerance. *Calibration:* over 20,000 full simulated matches with player differences, matches given about 70% are won about 70% of the time, within 3 points in each band. If this fails, add a variable or narrow player differences.

---

## 9. Fork the Match

**Input:** a ball from the current round, and a different outcome (dot, 1, 2, 4, 6, wicket). **Nothing after that ball is reused.**

1. Load the stored state just *before* the ball: both batters, order still to come, bowlers' overs used, free hit.
2. Apply the new outcome through the normal engine. If the rules forbid it, such as bowled on a free hit, that option is not offered.
3. From there, the simulator plays 2,000 complete futures with real rules: new batters, bowler limits, everything.
4. Do the same from the state after the *actual* ball, using matching random seeds, so differences come from the change and not from luck.

**Shown**
- Headline: Pulse estimate after the actual ball against after the changed ball. Both from the §8 tables, so it always agrees with the main line.
- A fan-shaped range of likely scores for each branch, from the simulations.
- "One possible story": a single simulated future, clearly labelled.

Changing a wicket to a dot therefore keeps the batter in, facing newly simulated balls. No impossible scorecard can arise.

**Isolation.** Read-only database access; results only in memory; no `seq`, no broadcast, no leaderboard effect. A worker thread keeps it away from live delivery. Limit: 5 per minute per fan; repeated requests are cached. In my prototype 2,000 simplified innings took about 30 ms; the full version will be slower. Target: under 1 s.

**Tests.** The match's stored data is identical before and after 1,000 forks; every simulated future passes the scoring invariants; live delay stays within target during heavy use.

---

## 10. Chat and moderation

**Rate limit.** 5 messages in any rolling 10 s per fan, counted in PostgreSQL under a per-fan lock, so both instances share one exact count.

**Decision order.** Publish only on a positive "safe".

| Step | Result |
|---|---|
| 1. Tidy a copy of the text: lookalike letters, spacing, repeats | |
| 2. Rules: clear abuse, threats, slurs in English, Hindi, Hinglish | 422 |
| 3. Primary AI (1.2 s limit): `safe`, `abusive`, `uncertain` | `safe` publishes; the others 422 |
| 4. Primary fails: backup AI (1.2 s limit) | Same |
| 5. Both fail: strict local check | Passes: publish. Otherwise **503**, not posted |

**Strict local check.** Every word must be on an approved list (cricket terms, player and team names, everyday words, common emoji), and the message must have no link or phrase aimed at a person. Unknown word: not posted.

**During an outage** the box reads "Limited chat: some messages can't be checked right now", and refused text stays in the box to retry. We use 503, not 422, because the message was not found abusive.

**Trade-off accepted:** in an outage, some harmless messages are refused. There is no "publish now, check later". No filter is perfect, so admins can also remove messages.

**Built in steps 4 and 5:** every step of the table. With no provider set, a message with any unknown word gets 503. Fans' names and emails are never sent to a provider. The word lists were written without a native speaker's review, and need one.

**Live delivery.** Chat, closed and scored overs, and the leaderboard are read from the database by each instance, like balls. Without Redis they arrive up to about 0.5 s later. They are not replayed: after reconnecting, a client loads chat and the leaderboard over HTTP.

**Quality test.** At least 200 labelled messages, including cricket phrases ("he killed that ball"), disguised abuse and Hinglish. Targets: no clear abuse published; under 5% of clean messages blocked while AI is available.

---

## 11. Ask the Match

1. Match the question to one of a fixed list of intents, by rules first, then by LLM choosing from that list.
2. Check that players and overs exist. If the data cannot answer: an honest refusal with suggestions.
3. Our own code queries or calculates the answer.
4. Common answers use templates. Others: the LLM phrases using fact tokens such as `{{leader}}`; it never sees values. Any digit, number word or unknown token rejects the text in favour of the template.

**Intents:** score, top scorer, batter, current batters, bowler, best bowler, most overs, run rate, required rate, wickets, partnership, last over, given over, extras, boundaries, comparison, turning point, win estimate, what-if rate, glossary, unsupported. A question may combine two.

**Honest claim:** AI cannot introduce a number we did not calculate. It could still phrase a true fact poorly, so facts are passed as complete units, such as "Rao 54 (31)".

**Built in step 5.** Questions close to an intent but asking for a different fact, such as "highest partnership" or "runs in the powerplay", are refused. Win estimates and turning points are refused until the Pulse exists (step 9). A fan's first 8 model calls in a minute may use the model; after that, rules and templates still answer.

**Test:** 80 questions with independently computed answers, including traps and prompt injection. Targets: every number correct; every unsupported question refused.

**Innings summary (G2):** three highlights, phrased the same way. Until step 9 they are the top score, best bowling and biggest over; then those with the largest impact.

**Shared AI budget order:** moderation, Ask, summaries, live commentary. Each may use up to 100%, 80%, 60% and 50% of a provider's allowance, counted per instance. After 5 failures in a row the provider is paused for 60 s; after a 429, for as long as it asks.

---

## 12. Database

`uuid` IDs and `timestamptz` times unless noted.

| Table | Columns | Keys and indexes |
|---|---|---|
| `users` | id, email, password_hash (Argon2id), name, role (`fan`/`admin`), xp int, created_at | Unique lower(email) |
| `teams` | id text, name, colour | |
| `players` | id text, team_id, name, position smallint, batting, bowling smallint, bowling_type | FK team |
| `matches` | id **text**, title, team_a_id, team_b_id, status, current_round int, last_seq bigint, next_ball_at | PK id |
| `rounds` | match_id, round_no, seed bigint, status (`scheduled`/`live`/`completed`), bat_first_team_id, result, winner_id | PK (match_id, round_no) |
| `innings` | id, match_id, round_no, innings_no, batting_team_id, bowling_team_id, runs, wickets, legal_balls, target, state jsonb, status | Unique (match_id, round_no, innings_no) |
| `overs` | id, innings_id, over_no, bowler_id, status, runs, wickets, legal_balls | Unique (innings_id, over_no); partial index on `completed` |
| `balls` | id bigint, match_id, **seq bigint**, innings_id, over_id, delivery_no, ball_in_over, striker_id, non_striker_id, bowler_id, delivery, contact, runs_run, boundary, runs_bat, ex_wide, ex_noball, ex_bye, ex_legbye, is_legal, is_free_hit, wicket_kind, player_out_id, fielder_id, end_broken, score_after, wickets_after, legal_after, pulse_before, pulse_after real, state_before jsonb, created_at | **Unique (match_id, seq)**; (innings_id, striker_id); (innings_id, bowler_id); (over_id) |
| `commentary` | ball_id, text, source, bank_line_id, model, updated_at | PK and FK ball_id |
| `predictions` | id, user_id, over_id, bucket, status, points, crowd_share, created_at, settled_at | **Unique (user_id, over_id)**; (over_id, status) |
| `leaderboard_entries` | match_id, scope, user_id, points, exact, predictions, streak, best_streak, reached_at | PK (match_id, scope, user_id); index (match_id, scope, points desc, exact desc, reached_at) |
| `chat_messages` | id bigint, match_id, user_id, text, ball_seq, decided_by, removed_at, created_at | (match_id, id desc) |
| `chat_attempts` | user_id, at | (user_id, at); old rows deleted |
| `reactions` | ball_id, user_id, kind | PK (ball_id, user_id) |
| `innings_summaries` | innings_id, text, highlights jsonb, source | PK innings_id |
| `user_achievements` | user_id, code, earned_at | PK (user_id, code) |

- An over belongs to one innings of one round, so prediction uniqueness survives looping.
- Prediction scores live on `predictions`; a separate table would only duplicate them.
- The commentary bank is a versioned file loaded into memory, not a table.
- `state_before` makes Fork and crash recovery exact. It is never sent to clients.
- Check constraints cover roles, statuses, buckets and non-negative runs.

---

## 13. Interface

**Look:** "Pink ball, night match".

| Role | Dark | Light |
|---|---|---|
| Background / card | `#15101A` / `#211A28` | `#FAF7FB` / white |
| Text / secondary | `#F5F1F7` / `#B3A8BC` | `#1B1420` / `#65596E` |
| Live and main action | `#FF5C86` | `#C2184F` |
| Four / six | `#5CC8FF` / `#FFC247` | `#0A6A9C` / `#8A5A00` |
| Team A / Team B | `#35D0AE` / `#B39BFF` | to be chosen |

Calculated text contrast is at least 5.6 against the main background. A wicket is an inverted block marked "W", never colour alone. Archivo with equal-width digits for scores; Hind for text.

**Mobile match screen, top to bottom:** pinned score and situation; Pulse; last balls and batters; next-over call; latest ball with commentary. Bottom tabs: Live, Card, Predict, Chat, Ask. Desktop shows card, live column, and predict/chat/Ask side by side.

**Always:** viewing needs no login; the prediction countdown is in balls, not seconds; loading, empty and error states ship with each screen; full keyboard use; one polite screen-reader update per ball, with a quieter setting; motion under 700 ms and reduced on request; "Reconnecting" keeps the last score visible.

---

## 14. Priorities and build order

### Feature priorities

| Release | Contents |
|---|---|
| **1. Mandatory** | M1-M7 in full, two instances (G1), innings summary (G2) |
| **2. Bonus and signature** | PWA with offline scorecard; Pulse and turning points; Catch-Up Reel; Fork the Match |
| **3. Only if everything above is stable** | Voice Ask, crowd reveal, bold-call XP, ball-pinned chat, reactions, three achievements, wicket push |
| **Not building** | Private rooms, polls, wagon wheel, trivia, debates, fan mood, player comparison screens |

### Sequence

You were right that 2-3 hours was too low: it left out repeated test-and-fix work. The figures below are *my* working time, still rough. They exclude your reviews, account setup, device checks and soak runs. **Gates decide progress, not the clock.**

| Step | Build | My time | Gate |
|---|---|---|---|
| 0 | Answers from §15; law checks | | Contract approved |
| 1 | Repository, database, auth, contract tests, first deployment | 30-45 min | Health and auth pass on the live URL |
| 2 | Scoring engine, simulator | 45-60 min | All proofs in SCORING_RULES §4 |
| 3 | Ball writer, hub, replay, Redis, two instances | 45-75 min | 50 clients live; race and outage tests |
| 4 | Predictions, leaderboard, chat | 45-60 min | Concurrency tests, including across rounds |
| 5 | Moderation, line bank, live commentary, Ask, summary | 45-60 min | Quality tests; all providers off |
| 6 | Mandatory screens, mobile and accessible | 45-75 min | Full journey on a real phone |
| 7 | **Release 1 check** | 30-60 min + 24 h soak | Everything in §14.1 on the live URL |
| 8 | PWA, offline scorecard | 15-30 min | Works in flight mode on a phone |
| 9 | Pulse, turning points, Catch-Up Reel | 45-75 min | Calibration passes |
| 10 | Fork the Match | 30-45 min | Isolation tests |
| 11 | Release 3 items, documents, rehearsal | 15-30 min | Release 1 checks pass again |

About 5-7 hours for Release 1 and 6.5-10 in total, plus the 24 h soak, which can overlap steps 8-10 on a separate copy. The simulator's wicket-aware weights are built in step 2, so the Pulse needs no rework later.

**If time runs short,** stop after any completed step from 7 onward and submit. **Drop order:** Release 3, then Fork's story and range (keep its headline), then Fork. Never drop a gate.

### 14.1 Release 1 must prove

| Checklist area | Evidence |
|---|---|
| Auth (10) | Role cannot be chosen at signup; fan gets 403 on `/simulate` |
| Live feed (12) | Rulebook tests; SQL recount equals the scorecard; `since=0` complete |
| Realtime (20) | 50 clients for 5 minutes: identical, unbroken; all under 1 s, 99% under 300 ms; mass reconnect; one instance stopped; Redis stopped |
| Predictions (15) | 50 parallel submissions leave one row; race with the first ball; over 0 of a new round; no double scoring |
| Chat (10) | Sixth message 429, also across instances; abuse 422; outage behaviour |
| AI (18) | No `template` lines; quality sets pass; slow or dead AI never delays a ball |
| Engineering (15) | CI, README, diagrams, load report, meaningful commits |

**Operations.** Structured logs without passwords, tokens or message text. A status page shows fans connected, last `seq`, seconds since last ball, delay, and AI sources. Alert if no ball for 10 s.

**At 100,000 fans,** sending breaks first: about 65 MB per ball from one CPU thread. Add hub instances, then handle reconnect storms and chat volume. The database still does one write per ball.

---

## 15. Needed from you before step 1

| # | Decision | My recommendation |
|---|---|---|
| 1 | Hosting and budget | One always-on server near India |
| 2 | LLM accounts, with limits copied from their consoles | Two providers, one with paid quota if possible |
| 3 | Deadline and team size | Sets which releases are realistic |
| 4 | Send the contract §6 questions to the organisers | Today: they are the cheapest risk to remove |
| 5 | Someone to check the **[V]** scoring rules | Anyone who knows the Laws well |
| 6 | Move the project out of OneDrive | `C:\dev\krikbuzz` |

Item 4 need not block us: contract defaults apply until they answer. Items 1 and 2 block steps 1 and 5.

---

## 16. Change log after approval

| Date | Change | Reason | Agreed by |
|---|---|---|---|
| 2026-12-27 | Added error codes the contract had not named: `NOT_FOUND`, `BODY_TOO_LARGE`, `INTERNAL`, `NOT_IMPLEMENTED` | Needed for unknown paths, the 16 KB limit, unexpected faults and unfinished endpoints. No required field changed | Pending review |
| 2026-12-27 | Added `roundStartSeq` to each match in `GET /api/matches`: the first ball of the current round | The web app starts its stream there, instead of loading every ball ever bowled. An extra field; nothing else changed | Pending review |
| 2026-12-27 | Light theme team colours set: Comets `#0A7560`, Tides `#6A45D1` | Section 13 had left them open. Automated contrast checks pass | Pending review |
