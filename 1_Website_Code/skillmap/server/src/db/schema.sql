SET client_min_messages = warning;

-- skillmap database (PostgreSQL 14 or newer)
--
-- Two groups of tables:
--   1. Content: tracks, questions, options, tasks, plans and resources.
--      Filled from the JSON files in src/content by the seed step, so each
--      track team can still edit its own file and see the change on the site.
--   2. Platform data: students, supervisors, quiz and test attempts, task
--      submissions and plan progress. Written by the app.
--
-- Every statement can run again safely: the server runs this file on each
-- start, and `npm run db:migrate` runs it by hand.

-- =====================================================================
-- 1. Content
-- =====================================================================

-- The three levels a student can reach, with the lowest test score for each.
CREATE TABLE IF NOT EXISTS levels (
  id          VARCHAR(20) PRIMARY KEY,                 -- beginner, intermediate, advanced
  position    SMALLINT    NOT NULL UNIQUE,
  min_percent SMALLINT    NOT NULL CHECK (min_percent BETWEEN 0 AND 100),
  name_ar     TEXT        NOT NULL,
  name_en     TEXT        NOT NULL
);

-- The four tracks: UI/UX, Front-end, Back-end and Data.
CREATE TABLE IF NOT EXISTS tracks (
  id             VARCHAR(20) PRIMARY KEY,              -- uiux, frontend, backend, data
  position       SMALLINT    NOT NULL,
  icon           VARCHAR(16) NOT NULL DEFAULT '',
  color          CHAR(7)     NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  name_ar        TEXT        NOT NULL,
  name_en        TEXT        NOT NULL,
  short_ar       TEXT        NOT NULL,
  short_en       TEXT        NOT NULL,
  description_ar TEXT        NOT NULL,
  description_en TEXT        NOT NULL
);

-- Tools shown on each track card (Figma, React, Node.js...).
CREATE TABLE IF NOT EXISTS track_tools (
  track_id VARCHAR(20) NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  position SMALLINT    NOT NULL,
  name     TEXT        NOT NULL,
  PRIMARY KEY (track_id, position)
);

-- Short texts that belong to the content, such as the track quiz introduction.
CREATE TABLE IF NOT EXISTS site_texts (
  key     VARCHAR(60) PRIMARY KEY,
  text_ar TEXT        NOT NULL,
  text_en TEXT        NOT NULL
);

-- Track quiz: 15 questions about the student's interests.
CREATE TABLE IF NOT EXISTS quiz_questions (
  id       VARCHAR(20) PRIMARY KEY,                    -- tq1 ... tq15
  position SMALLINT    NOT NULL,
  text_ar  TEXT        NOT NULL,
  text_en  TEXT        NOT NULL
);

CREATE TABLE IF NOT EXISTS quiz_options (
  question_id VARCHAR(20) NOT NULL REFERENCES quiz_questions (id) ON DELETE CASCADE,
  option_key  VARCHAR(4)  NOT NULL,                    -- a, b, c, d
  position    SMALLINT    NOT NULL,
  text_ar     TEXT        NOT NULL,
  text_en     TEXT        NOT NULL,
  PRIMARY KEY (question_id, option_key)
);

-- The points an option gives: 3 to its main track, sometimes 1 to a related one.
CREATE TABLE IF NOT EXISTS quiz_option_points (
  question_id VARCHAR(20) NOT NULL,
  option_key  VARCHAR(4)  NOT NULL,
  track_id    VARCHAR(20) NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  points      SMALLINT    NOT NULL CHECK (points > 0),
  PRIMARY KEY (question_id, option_key, track_id),
  FOREIGN KEY (question_id, option_key) REFERENCES quiz_options (question_id, option_key) ON DELETE CASCADE
);

-- Level test: 15 questions per track, 5 easy, 5 medium and 5 hard.
CREATE TABLE IF NOT EXISTS level_questions (
  id             VARCHAR(20) PRIMARY KEY,              -- fe1, be1, ux1, da1 ...
  track_id       VARCHAR(20) NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  position       SMALLINT    NOT NULL,
  difficulty     VARCHAR(10) NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  text_ar        TEXT        NOT NULL,
  text_en        TEXT        NOT NULL,
  correct_option VARCHAR(4)  NOT NULL,                 -- never sent to the browser
  explain_ar     TEXT        NOT NULL,
  explain_en     TEXT        NOT NULL
);

CREATE TABLE IF NOT EXISTS level_options (
  question_id VARCHAR(20) NOT NULL REFERENCES level_questions (id) ON DELETE CASCADE,
  option_key  VARCHAR(4)  NOT NULL,
  position    SMALLINT    NOT NULL,
  text_ar     TEXT        NOT NULL,
  text_en     TEXT        NOT NULL,
  PRIMARY KEY (question_id, option_key)
);

-- Hands-on tasks: 6 per track, 2 for each level.
CREATE TABLE IF NOT EXISTS tasks (
  id             VARCHAR(20) PRIMARY KEY,              -- fe-t1 ... fe-t6
  track_id       VARCHAR(20) NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  level          VARCHAR(20) NOT NULL REFERENCES levels (id),
  position       SMALLINT    NOT NULL,
  title_ar       TEXT        NOT NULL,
  title_en       TEXT        NOT NULL,
  description_ar TEXT        NOT NULL,
  description_en TEXT        NOT NULL,
  deliverable_ar TEXT        NOT NULL,
  deliverable_en TEXT        NOT NULL
);

-- One development plan for each track and level, with its steps.
CREATE TABLE IF NOT EXISTS plans (
  track_id   VARCHAR(20) NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  level      VARCHAR(20) NOT NULL REFERENCES levels (id),
  title_ar   TEXT        NOT NULL,
  title_en   TEXT        NOT NULL,
  summary_ar TEXT        NOT NULL,
  summary_en TEXT        NOT NULL,
  PRIMARY KEY (track_id, level)
);

CREATE TABLE IF NOT EXISTS plan_steps (
  track_id   VARCHAR(20) NOT NULL,
  level      VARCHAR(20) NOT NULL,
  step_id    VARCHAR(20) NOT NULL,                     -- s1 ... s4
  position   SMALLINT    NOT NULL,
  title_ar   TEXT        NOT NULL,
  title_en   TEXT        NOT NULL,
  details_ar TEXT        NOT NULL,
  details_en TEXT        NOT NULL,
  PRIMARY KEY (track_id, level, step_id),
  FOREIGN KEY (track_id, level) REFERENCES plans (track_id, level) ON DELETE CASCADE
);

-- Learning resources for each track (links to docs, courses and videos).
CREATE TABLE IF NOT EXISTS resources (
  track_id VARCHAR(20) NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  position SMALLINT    NOT NULL,
  title    TEXT        NOT NULL,
  url      TEXT        NOT NULL,
  lang     VARCHAR(2)  NOT NULL CHECK (lang IN ('ar', 'en')),
  type     VARCHAR(20) NOT NULL,
  PRIMARY KEY (track_id, position)
);

-- =====================================================================
-- 2. Platform data
-- =====================================================================

-- Students and supervisors. Passwords are stored as bcrypt hashes only.
CREATE TABLE IF NOT EXISTS users (
  id                   SERIAL       PRIMARY KEY,
  name                 VARCHAR(80)  NOT NULL,
  email                VARCHAR(120) NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash        VARCHAR(100) NOT NULL,
  role                 VARCHAR(10)  NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
  university           VARCHAR(120),
  academic_year        VARCHAR(40),
  recommended_track    VARCHAR(20)  REFERENCES tracks (id) ON DELETE SET NULL,
  chosen_track         VARCHAR(20)  REFERENCES tracks (id) ON DELETE SET NULL,
  -- Raised whenever the password changes, so older login tokens stop working.
  token_version        INTEGER      NOT NULL DEFAULT 0,
  -- Set when a supervisor resets the password; cleared when the student picks a new one.
  must_change_password BOOLEAN      NOT NULL DEFAULT FALSE,
  -- Refreshed at most once an hour, so the supervisor can see who has gone quiet.
  last_seen_at         TIMESTAMPTZ,
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Set when a student asks for a new password on the "Forgot password" page;
-- cleared when the supervisor gives them a temporary one. (Added after the
-- first release, so older databases get the column here.)
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_requested_at TIMESTAMPTZ;

-- One row each time a student takes the track quiz.
CREATE TABLE IF NOT EXISTS track_results (
  id                SERIAL      PRIMARY KEY,
  user_id           INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  recommended_track VARCHAR(20) NOT NULL REFERENCES tracks (id),
  close_match       BOOLEAN     NOT NULL DEFAULT FALSE,  -- the top two tracks are within 10%
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS track_results_user_idx ON track_results (user_id, created_at DESC);

-- The option the student chose for each question of that attempt.
CREATE TABLE IF NOT EXISTS track_result_answers (
  result_id   INTEGER     NOT NULL REFERENCES track_results (id) ON DELETE CASCADE,
  question_id VARCHAR(20) NOT NULL,
  option_key  VARCHAR(4)  NOT NULL,
  PRIMARY KEY (result_id, question_id),
  FOREIGN KEY (question_id, option_key) REFERENCES quiz_options (question_id, option_key) ON DELETE CASCADE
);

-- How well the attempt matched each track, ranked from best (1) to weakest (4).
CREATE TABLE IF NOT EXISTS track_result_scores (
  result_id     INTEGER     NOT NULL REFERENCES track_results (id) ON DELETE CASCADE,
  track_id      VARCHAR(20) NOT NULL REFERENCES tracks (id),
  rank          SMALLINT    NOT NULL,
  raw_points    SMALLINT    NOT NULL,
  max_points    SMALLINT    NOT NULL,
  percent       SMALLINT    NOT NULL CHECK (percent BETWEEN 0 AND 100),
  primary_picks SMALLINT    NOT NULL,                  -- answers whose main track is this one
  PRIMARY KEY (result_id, track_id)
);

-- One row each time a student takes a track's level test.
CREATE TABLE IF NOT EXISTS level_results (
  id             SERIAL      PRIMARY KEY,
  user_id        INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  track_id       VARCHAR(20) NOT NULL REFERENCES tracks (id),
  correct_count  SMALLINT    NOT NULL,
  total          SMALLINT    NOT NULL,
  weighted_score SMALLINT    NOT NULL,                 -- easy 1, medium 2, hard 3 points
  max_score      SMALLINT    NOT NULL,
  percent        SMALLINT    NOT NULL CHECK (percent BETWEEN 0 AND 100),
  level          VARCHAR(20) NOT NULL REFERENCES levels (id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS level_results_user_idx ON level_results (user_id, track_id, created_at DESC);

-- Each answer of a level test attempt, with its difficulty and whether it was right.
CREATE TABLE IF NOT EXISTS level_result_answers (
  result_id   INTEGER     NOT NULL REFERENCES level_results (id) ON DELETE CASCADE,
  question_id VARCHAR(20) NOT NULL,
  option_key  VARCHAR(4)  NOT NULL,
  difficulty  VARCHAR(10) NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  is_correct  BOOLEAN     NOT NULL,
  PRIMARY KEY (result_id, question_id),
  FOREIGN KEY (question_id, option_key) REFERENCES level_options (question_id, option_key) ON DELETE CASCADE
);

-- A student's work for one task. Resubmitting replaces the link and sends it back to "pending".
CREATE TABLE IF NOT EXISTS submissions (
  id              SERIAL        PRIMARY KEY,
  user_id         INTEGER       NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  task_id         VARCHAR(20)   NOT NULL REFERENCES tasks (id),
  link            VARCHAR(500)  NOT NULL,
  notes           VARCHAR(1000) NOT NULL DEFAULT '',
  status          VARCHAR(20)   NOT NULL DEFAULT 'pending'
                                CHECK (status IN ('pending', 'approved', 'needs_revision')),
  feedback        VARCHAR(1000) NOT NULL DEFAULT '',
  reviewed_by     INTEGER       REFERENCES users (id) ON DELETE SET NULL,
  reviewed_at     TIMESTAMPTZ,
  -- False from the moment the supervisor replies until the student opens their tasks.
  seen_by_student BOOLEAN       NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (user_id, task_id)
);
CREATE INDEX IF NOT EXISTS submissions_status_idx ON submissions (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS submissions_unseen_idx ON submissions (user_id) WHERE NOT seen_by_student;

-- The plan steps a student ticked off. Each track and level keeps its own ticks.
CREATE TABLE IF NOT EXISTS plan_progress (
  user_id  INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  track_id VARCHAR(20) NOT NULL,
  level    VARCHAR(20) NOT NULL,
  step_id  VARCHAR(20) NOT NULL,
  done_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, track_id, level, step_id),
  FOREIGN KEY (track_id, level, step_id) REFERENCES plan_steps (track_id, level, step_id) ON DELETE CASCADE
);

-- =====================================================================
-- Views and triggers
-- =====================================================================

-- Each student's latest level test in each track (the one that counts).
CREATE OR REPLACE VIEW latest_level_results AS
SELECT DISTINCT ON (user_id, track_id) *
FROM level_results
ORDER BY user_id, track_id, created_at DESC, id DESC;

-- Keeps updated_at current on every UPDATE.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER users_updated_at
  BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE OR REPLACE TRIGGER submissions_updated_at
  BEFORE UPDATE ON submissions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
