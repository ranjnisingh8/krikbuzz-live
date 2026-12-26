# API contract

Version 1.0. Part of the [specification](SPEC.md). Once approved, any change here needs explicit agreement.

**Markers**
- **[R]** Required: stated in the problem statement. Never rename, remove or change.
- **[P]** Proposed: our choice where the statement is silent. Clients must tolerate extra fields.
- **[?]** Proposed, and a hidden test could plausibly expect something else. Listed in §6.

---

## 1. General rules

| Topic | Rule |
|---|---|
| Format | JSON, UTF-8. Field names in `camelCase` [P] |
| `seq` | **Increasing integer [R].** A JSON *number*, never a string. Starts at 1, no gaps, never resets [P] |
| Match ID | String. `demo` always exists and is always live [R] |
| Times | ISO 8601 in UTC [P] |
| Auth | `Authorization: Bearer <token>` [R] |
| Token | JWT, HS256, 24 hours, containing the user ID only. Clients treat it as opaque [P] |
| Body limit | 16 KB, otherwise 413 [P] |

*Implementation trap:* PostgreSQL drivers commonly return `bigint` as a string. `seq` must be converted, and a contract test checks its type.

**Errors [P]**

```json
{ "error": { "code": "OVER_LOCKED", "message": "This over has already started." } }
```

| Status | Codes |
|---|---|
| 400 | `INVALID_INPUT` (adds `fields`) |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` |
| 403 | `FORBIDDEN` |
| 404 | `MATCH_NOT_FOUND`; `NOT_FOUND` for an unknown path |
| 409 | `EMAIL_TAKEN`, `ALREADY_PREDICTED`, `OVER_LOCKED`, `ILLEGAL_SCENARIO` |
| 413 | `BODY_TOO_LARGE` |
| 422 | `MESSAGE_BLOCKED` **[R: status]** |
| 429 | `RATE_LIMITED`, with a `Retry-After` header |
| 500 | `INTERNAL`, with no internal details |
| 501 | `NOT_IMPLEMENTED`, only while an endpoint is unfinished |
| 503 | `MODERATION_UNAVAILABLE`, `SERVICE_UNAVAILABLE` |

Order of checks: valid token, role, match exists, valid body, then business rules.

---

## 2. Required endpoints

### `GET /api/health`
200, exactly `{ "status": "ok" }` **[R]**. No other fields.

### `POST /api/auth/signup`
Request **[R]**: `{ "email": "asha@example.com", "password": "secret123", "name": "Asha" }`

Response 201 [?]: `token` and `user` **[R]**; the fields in `user` [P].

```json
{
  "token": "eyJ...",
  "user": { "id": "0b6f...", "email": "asha@example.com", "name": "Asha", "role": "fan" }
}
```

- Password: 6 to 128 characters [P]. Name: 1 to 50 [P]. A `role` in the request is ignored.
- Errors: 400; 409 `EMAIL_TAKEN`.

### `POST /api/auth/login`
Request **[R]**: `{ "email", "password" }`. Response 200 with the same shape as signup. Errors: 400, 401.

### `GET /api/matches`
Public. 200 [?]:

```json
{
  "matches": [{
    "id": "demo",
    "title": "Deccan Comets v Malabar Tides",
    "status": "live",
    "round": 17,
    "innings": 2,
    "teams": [
      { "id": "COM", "name": "Deccan Comets" },
      { "id": "TID", "name": "Malabar Tides" }
    ],
    "battingTeamId": "COM",
    "score": { "runs": 124, "wickets": 3, "legalBalls": 87, "overs": "14.3", "runRate": 8.55,
               "target": 165, "runsNeeded": 41, "ballsLeft": 33, "requiredRunRate": 7.45 },
    "lastSeq": 4182,
    "roundStartSeq": 4001,
    "nextPrediction": { "round": 17, "innings": 2, "over": 15 }
  }]
}
```

The ID is required; other fields are [P]. In the first innings, the four chase fields are `null`.

### `GET /api/matches/:id/balls?since=<seq>`
Public. 200 **[R]**: `{ "balls": [ ... ] }` with **every** ball whose `seq` is greater than `since`, in ascending order.

- **Never shortened, for any `since`, including 0.** If the complete list cannot be sent, the request fails visibly.
- `since` missing means 0 [P]. `since` beyond the latest ball gives an empty list [P]. A negative or non-integer value gives 400 [P].
- Optional `limit` (1 to 1000) [P]. Only when a client asks for it does the reply hold fewer balls, and it then adds `"nextSince"`.
- Balls have the same shape as in WebSocket messages (§3).

### `POST /api/matches/:id/predictions`
Fan. Request **[R]**: `{ "innings": 2, "over": 15, "bucket": "6-10" }`. `bucket` is exactly `"0-5"`, `"6-10"` or `"11+"`.

- `over` counts from 0 [?] and `innings` from 1, matching ball messages: `ball.over + 1` is always the next over.
- Optional `round` [P] removes any doubt about which loop of the demo is meant. Our client always sends it.

Response 201 [P]:

```json
{ "prediction": { "id": "5d1c...", "matchId": "demo", "round": 17, "innings": 2, "over": 15,
                  "bucket": "6-10", "status": "pending", "points": null,
                  "createdAt": "2026-12-27T09:30:00.000Z" } }
```

Errors: 400, 401, 404, 409.

**Which over is meant when `round` is absent?**
1. Take that over in the current round. If open, use it.
2. If it is not open, the request is for innings 1 over 0, and the next round is already open for predictions, use the next round.
3. Otherwise 409 `OVER_LOCKED`.

### `GET /api/matches/:id/leaderboard`
Public. 200 [?], highest points first. Optional `scope`: `all` (default), `round` [P].

```json
{ "leaderboard": [ { "rank": 1, "userId": "0b6f...", "name": "Asha", "points": 43, "exact": 4, "predictions": 6 } ] }
```

Shows fans with at least one scored call; top 100. Email is never included.

### `POST /api/matches/:id/chat`
Fan. Request **[R]**: `{ "text": "What a shot!" }`, 1 to 280 characters, no control characters except line breaks and tabs [P].

201 [P]:

```json
{ "message": { "id": 981, "matchId": "demo", "user": { "id": "0b6f...", "name": "Asha" },
               "text": "What a shot!", "ballSeq": 4182, "createdAt": "2026-12-27T09:30:00.000Z" } }
```

- **422** when moderation blocks it **[R]**.
- **429** on the sixth message in any 10 seconds **[R: limit; P: status]**. Messages blocked by moderation use up the allowance; requests refused with 429 do not.
- **503** `MODERATION_UNAVAILABLE` when a message cannot be judged safe and no moderation model is reachable. Nothing is posted.

### `POST /api/matches/:id/ask`
Fan [?]. Request **[R]**: `{ "question": "Who is the top scorer?" }`, up to 300 characters [P].

200: `answer` **[R]**, a string and never empty; the rest [P].

```json
{ "answer": "R. Rao is the top scorer with 54 off 31 balls, as of 14.3.",
  "kind": "answered", "evidence": [4120, 4155, 4182], "asOfSeq": 4182 }
```

`kind` is `answered`, `estimate` or `refused`. A refusal is still a 200, and says what the data cannot answer. `evidence` lists relevant balls, not necessarily all.

### `POST /api/matches/:id/simulate`
**Admin only [R].** 401 without a token, 403 for a fan.

Request [P], all optional: `{ "balls": 1, "scenario": "wicket" }`. `balls` is 1 to 36, default 1. `scenario` is `dot`, `four`, `six`, `wicket`, `wide` or `noball`, applied to the first ball. An empty body is valid.

200 [?]: `{ "balls": [ ... ], "lastSeq": 4183 }`. These are real balls: stored, numbered and broadcast like any other. A scenario the rules forbid gives 409 `ILLEGAL_SCENARIO`.

---

## 3. The ball object

`type` and `seq` are **[R]**. Everything else is [P]. The same object appears over HTTP and WebSocket.

```json
{
  "type": "ball",
  "seq": 4182,
  "matchId": "demo",
  "round": 17,
  "innings": 2,
  "over": 14,
  "ballInOver": 3,
  "deliveryInOver": 4,
  "label": "14.3",
  "batter": { "id": "p11", "name": "R. Rao" },
  "nonStriker": { "id": "p14", "name": "A. Sen" },
  "bowler": { "id": "p27", "name": "K. Nair" },
  "runs": { "batter": 4, "extras": 0, "total": 4 },
  "extras": { "wide": 0, "noBall": 0, "bye": 0, "legBye": 0 },
  "boundary": 4,
  "isLegal": true,
  "isFreeHit": false,
  "wicket": null,
  "score": { "runs": 124, "wickets": 3, "legalBalls": 87, "overs": "14.3", "runRate": 8.55,
             "target": 165, "runsNeeded": 41, "ballsLeft": 33, "requiredRunRate": 7.45 },
  "commentary": { "text": "Rao finds the rope, four more off Nair.", "source": "ai_bank" },
  "ts": "2026-12-27T09:30:00.000Z"
}
```

| Field | Detail |
|---|---|
| `ballInOver` | The legal ball being attempted. A wide and its re-bowl share a label, such as 14.3 |
| `deliveryInOver` | Counts every delivery, so it is unique in the over |
| `score` | State **after** this ball. After the sixth legal ball, `overs` reads `"15.0"` |
| `boundary` | `4`, `6` or `null`. All-run fours are `null` |
| `wicket` | `{ "kind", "playerOut", "fielder", "creditedToBowler" }` or `null` |
| `commentary.source` | `ai_bank`, `ai_live`, or `template` (emergency only) |
| `runRate` | Two decimals; 0 before the first legal ball |

Only `commentary` can change after a ball is stored. All match facts are permanent.

---

## 4. WebSocket

**Connect: `/ws?matchId=<id>&since=<seq>` [R].** No login.

| Case | Behaviour |
|---|---|
| `since` given, including 0 | Every later ball in order, one message each, then live balls **[R]** |
| `since` absent | Live balls only, from the next one [P] |
| `since` beyond the latest ball | One `resync` message, then live [P] |
| Bad `since` / unknown match | Upgrade refused with 400 / 404 [P] |
| Opening message | **None.** The first message is real data, so simple clients are not confused [P] |
| Messages from client | Ignored [P] |
| Keep-alive | Standard ping frames every 20 s; most libraries answer automatically [P] |

**Ordering promise.** On one connection, `ball` messages arrive with `seq` rising by exactly 1. None missed, none repeated.

**Only `ball` messages have a top-level `seq`.** Others refer to a ball through `ballSeq`.

| `type` | Fields | Notes |
|---|---|---|
| `ball` | §3 | **[R]** |
| `chat` | `message`, as in the REST reply | After a reconnection the latest may come again: ignore an `id` already shown [P] |
| `commentary` | `ballSeq`, `commentary` | A fresher line replaces the first one [P] |
| `prediction_lock` | `round`, `innings`, `over`, `crowd` | `crowd`: count per bucket [P] |
| `over_settled` | `round`, `innings`, `over`, `runs`, `bucket` | [P] |
| `leaderboard` | `leaderboard`, top 10 | At most 1 per second [P] |
| `innings_summary` | `round`, `innings`, `text`, `highlights` | `highlights`: three of `{ "text", "evidence": [seq] }` [P] |
| `reactions` | `ballSeq`, `counts` | At most 1 per second [P] |
| `resync` | `lastSeq` | Client is ahead of the server; reload [P] |
| `sync` | `lastSeq` | End of replay. Sent only if the client adds `&sync=1` [P] |

**Reconnecting.** Connect again with `since=<last seq received>`. Missed balls come first, then live ones **[R]**.

**Close codes [P].** 1001: server restarting. 4008: client too slow. In both cases reconnect with the last `seq`, after a random 0.25 to 8 s wait.

---

## 5. Additional endpoints, all [P]

| Endpoint | Access | Purpose |
|---|---|---|
| `GET /api/matches/:id/scorecard?round=&innings=` | Public | Full scorecard with `asOfSeq` and the innings summary, if written. Without parameters: the innings being played. 404 if the round does not exist |
| `GET /api/matches/:id/chat?before=<id>` | Public | Last 50 messages, or the 50 before that ID. Oldest first, as `{ "messages": [ ... ] }` |
| `GET /api/matches/:id/pulse?round=` | Public | Win estimate per ball, turning points |
| `POST /api/matches/:id/fork` | Fan | `{seq, outcome}`; returns estimates. Stores nothing in the match |
| `POST /api/matches/:id/reactions` | Fan | `{ballSeq, kind}` |
| `GET /api/me`, `GET /api/me/predictions` | Fan | Profile; own latest 50 calls, newest first, as `{ "predictions": [ ... ] }` |

Detailed schemas for these are fixed when each feature is built. They cannot affect the required contract.

---

## 6. Open questions for the organisers

| # | Question | Our choice meanwhile | If we are wrong |
|---|---|---|---|
| 1 | Does `over` count from 0 or 1? | 0 | A test using a hard-coded over may hit a locked one |
| 2 | Status for creation: 200 or 201? | 201 | A strict status check fails |
| 3 | `GET /api/matches`: list, or object holding a list? | Object | A test reading a bare list fails |
| 4 | Leaderboard: list, or object holding a list? | Object | Same |
| 5 | Does `/ask` need a token? | Yes | A test without a token gets 401 |
| 6 | What does `/simulate` accept and return? | As above | Low: probably tests only 403 |
| 7 | How should we send the admin login? | Privately, with the submission | They cannot test admin |
| 8 | Will tests replay from `since=0` with all 50 clients on a demo that has run for days? | Supported, but slow at large sizes | See SPEC §4.4 |
