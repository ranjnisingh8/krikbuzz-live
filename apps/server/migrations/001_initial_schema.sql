-- Full schema from docs/SPEC.md section 12.

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  name          text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  xp            integer NOT NULL DEFAULT 0 CHECK (xp >= 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE teams (
  id     text PRIMARY KEY,
  name   text NOT NULL,
  colour text NOT NULL
);

CREATE TABLE players (
  id           text PRIMARY KEY,
  team_id      text NOT NULL REFERENCES teams,
  name         text NOT NULL,
  position     smallint NOT NULL CHECK (position BETWEEN 1 AND 11),
  batting      smallint NOT NULL CHECK (batting BETWEEN 0 AND 100),
  bowling      smallint NOT NULL CHECK (bowling BETWEEN 0 AND 100),
  bowling_type text,
  UNIQUE (team_id, position)
);

CREATE TABLE matches (
  id            text PRIMARY KEY,
  title         text NOT NULL,
  team_a_id     text NOT NULL REFERENCES teams,
  team_b_id     text NOT NULL REFERENCES teams,
  status        text NOT NULL CHECK (status IN ('live', 'completed')),
  current_round integer NOT NULL DEFAULT 1 CHECK (current_round > 0),
  last_seq      bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  next_ball_at  timestamptz,
  CHECK (team_a_id <> team_b_id)
);

CREATE TABLE rounds (
  match_id          text NOT NULL REFERENCES matches,
  round_no          integer NOT NULL CHECK (round_no > 0),
  seed              bigint NOT NULL,
  status            text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'completed')),
  bat_first_team_id text NOT NULL REFERENCES teams,
  result            text,
  winner_id         text REFERENCES teams,
  PRIMARY KEY (match_id, round_no)
);

CREATE TABLE innings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id        text NOT NULL,
  round_no        integer NOT NULL,
  innings_no      smallint NOT NULL CHECK (innings_no IN (1, 2)),
  batting_team_id text NOT NULL REFERENCES teams,
  bowling_team_id text NOT NULL REFERENCES teams,
  runs            integer NOT NULL DEFAULT 0 CHECK (runs >= 0),
  wickets         smallint NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls     smallint NOT NULL DEFAULT 0 CHECK (legal_balls BETWEEN 0 AND 120),
  target          integer CHECK (target > 0),
  state           jsonb,
  status          text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'completed')),
  UNIQUE (match_id, round_no, innings_no),
  FOREIGN KEY (match_id, round_no) REFERENCES rounds,
  CHECK (batting_team_id <> bowling_team_id)
);

CREATE TABLE overs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  innings_id  uuid NOT NULL REFERENCES innings,
  over_no     smallint NOT NULL CHECK (over_no BETWEEN 0 AND 19),
  bowler_id   text REFERENCES players,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'live', 'completed', 'settled', 'void')),
  runs        smallint NOT NULL DEFAULT 0 CHECK (runs >= 0),
  wickets     smallint NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls smallint NOT NULL DEFAULT 0 CHECK (legal_balls BETWEEN 0 AND 6),
  UNIQUE (innings_id, over_no)
);
-- Lets the settlement sweep find unfinished work without scanning every over.
CREATE INDEX overs_awaiting_settlement ON overs (id) WHERE status = 'completed';

CREATE TABLE balls (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id       text NOT NULL REFERENCES matches,
  seq            bigint NOT NULL CHECK (seq > 0),
  innings_id     uuid NOT NULL REFERENCES innings,
  over_id        uuid NOT NULL REFERENCES overs,
  delivery_no    smallint NOT NULL CHECK (delivery_no > 0),
  ball_in_over   smallint NOT NULL CHECK (ball_in_over BETWEEN 1 AND 6),
  striker_id     text NOT NULL REFERENCES players,
  non_striker_id text NOT NULL REFERENCES players,
  bowler_id      text NOT NULL REFERENCES players,
  delivery       text NOT NULL CHECK (delivery IN ('legal', 'wide', 'noball')),
  contact        text NOT NULL CHECK (contact IN ('bat', 'body', 'none')),
  runs_run       smallint NOT NULL CHECK (runs_run >= 0),
  boundary       smallint NOT NULL CHECK (boundary IN (0, 4, 6)),
  runs_bat       smallint NOT NULL CHECK (runs_bat >= 0),
  ex_wide        smallint NOT NULL CHECK (ex_wide >= 0),
  ex_noball      smallint NOT NULL CHECK (ex_noball IN (0, 1)),
  ex_bye         smallint NOT NULL CHECK (ex_bye >= 0),
  ex_legbye      smallint NOT NULL CHECK (ex_legbye >= 0),
  is_legal       boolean NOT NULL,
  is_free_hit    boolean NOT NULL,
  wicket_kind    text CHECK (wicket_kind IN ('bowled', 'caught', 'lbw', 'stumped', 'hit_wicket', 'run_out')),
  player_out_id  text REFERENCES players,
  fielder_id     text REFERENCES players,
  end_broken     text CHECK (end_broken IN ('striker', 'bowler')),
  score_after    integer NOT NULL CHECK (score_after >= 0),
  wickets_after  smallint NOT NULL CHECK (wickets_after BETWEEN 0 AND 10),
  legal_after    smallint NOT NULL CHECK (legal_after BETWEEN 0 AND 120),
  pulse_before   real CHECK (pulse_before BETWEEN 0 AND 1),
  pulse_after    real CHECK (pulse_after BETWEEN 0 AND 1),
  state_before   jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, seq),
  UNIQUE (over_id, delivery_no),
  CHECK (is_legal = (delivery = 'legal')),
  CHECK ((wicket_kind IS NULL) = (player_out_id IS NULL)),
  CHECK (striker_id <> non_striker_id)
);
CREATE INDEX balls_by_striker ON balls (innings_id, striker_id);
CREATE INDEX balls_by_bowler ON balls (innings_id, bowler_id);

CREATE TABLE commentary (
  ball_id      bigint PRIMARY KEY REFERENCES balls,
  text         text NOT NULL CHECK (text <> ''),
  source       text NOT NULL CHECK (source IN ('ai_bank', 'ai_live', 'template')),
  bank_line_id text,
  model        text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE predictions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users,
  over_id     uuid NOT NULL REFERENCES overs,
  bucket      text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'settled', 'void')),
  points      smallint CHECK (points IN (0, 3, 10)),
  crowd_share real CHECK (crowd_share BETWEEN 0 AND 1),
  created_at  timestamptz NOT NULL DEFAULT now(),
  settled_at  timestamptz,
  UNIQUE (user_id, over_id), -- one prediction per fan per over
  CHECK ((status = 'settled') = (points IS NOT NULL))
);
CREATE INDEX predictions_by_over ON predictions (over_id, status);

CREATE TABLE leaderboard_entries (
  match_id    text NOT NULL REFERENCES matches,
  scope       text NOT NULL,
  user_id     uuid NOT NULL REFERENCES users,
  points      integer NOT NULL DEFAULT 0 CHECK (points >= 0),
  exact       integer NOT NULL DEFAULT 0 CHECK (exact >= 0),
  predictions integer NOT NULL DEFAULT 0 CHECK (predictions >= 0),
  streak      integer NOT NULL DEFAULT 0 CHECK (streak >= 0),
  best_streak integer NOT NULL DEFAULT 0 CHECK (best_streak >= 0),
  reached_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, scope, user_id)
);
CREATE INDEX leaderboard_rank ON leaderboard_entries (match_id, scope, points DESC, exact DESC, reached_at);

CREATE TABLE chat_messages (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches,
  user_id    uuid NOT NULL REFERENCES users,
  text       text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 280),
  ball_seq   bigint,
  decided_by text NOT NULL,
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_recent ON chat_messages (match_id, id DESC);

CREATE TABLE chat_attempts (
  user_id uuid NOT NULL REFERENCES users,
  at      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX chat_attempts_recent ON chat_attempts (user_id, at);

CREATE TABLE reactions (
  ball_id bigint NOT NULL REFERENCES balls,
  user_id uuid NOT NULL REFERENCES users,
  kind    text NOT NULL,
  PRIMARY KEY (ball_id, user_id)
);

CREATE TABLE innings_summaries (
  innings_id uuid PRIMARY KEY REFERENCES innings,
  text       text NOT NULL,
  highlights jsonb NOT NULL,
  source     text NOT NULL
);

CREATE TABLE user_achievements (
  user_id   uuid NOT NULL REFERENCES users,
  code      text NOT NULL,
  earned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, code)
);
