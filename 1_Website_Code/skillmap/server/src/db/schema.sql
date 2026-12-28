SET client_min_messages = warning;

-- skillmap database (PostgreSQL 14 or newer)
--
-- Five groups of tables:
--   1. Content: tracks, questions, options, tasks, resources, and the plans
--      with their steps, lessons and check questions. Filled from the JSON
--      files in src/content by the seed step, so each track team can still
--      edit its own file and see the change on the site.
--   2. Platform data: students, supervisors, quiz and test attempts, task
--      submissions and plan progress. Written by the app.
--   3. Community: posts, technologies, likes, comments and uploaded files.
--   4. AI assistant: questions written per attempt, code reviews, usage.
--   5. Reports and notifications: wrong questions, bad content, the bell.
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

-- The level test's question bank: 30 questions per track, 10 easy, 10 medium
-- and 10 hard. An attempt that uses the bank draws 15 of them.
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
-- About how many hours the step takes (0 = not said). Added after the first
-- release, so older databases get the column here.
ALTER TABLE plan_steps ADD COLUMN IF NOT EXISTS hours SMALLINT NOT NULL DEFAULT 0 CHECK (hours >= 0);

-- The lessons of each step: a few direct links (article, video, docs page...).
CREATE TABLE IF NOT EXISTS step_lessons (
  track_id VARCHAR(20) NOT NULL,
  level    VARCHAR(20) NOT NULL,
  step_id  VARCHAR(20) NOT NULL,
  position SMALLINT    NOT NULL,
  title    TEXT        NOT NULL,
  url      TEXT        NOT NULL,
  lang     VARCHAR(2)  NOT NULL CHECK (lang IN ('ar', 'en')),
  type     VARCHAR(20) NOT NULL,
  PRIMARY KEY (track_id, level, step_id, position),
  FOREIGN KEY (track_id, level, step_id) REFERENCES plan_steps (track_id, level, step_id) ON DELETE CASCADE
);

-- One check question per step: the student answers it to tick the step.
CREATE TABLE IF NOT EXISTS step_checks (
  track_id       VARCHAR(20) NOT NULL,
  level          VARCHAR(20) NOT NULL,
  step_id        VARCHAR(20) NOT NULL,
  text_ar        TEXT        NOT NULL,
  text_en        TEXT        NOT NULL,
  correct_option VARCHAR(4)  NOT NULL,                 -- never sent to the browser
  explain_ar     TEXT        NOT NULL,
  explain_en     TEXT        NOT NULL,
  PRIMARY KEY (track_id, level, step_id),
  FOREIGN KEY (track_id, level, step_id) REFERENCES plan_steps (track_id, level, step_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS step_check_options (
  track_id   VARCHAR(20) NOT NULL,
  level      VARCHAR(20) NOT NULL,
  step_id    VARCHAR(20) NOT NULL,
  option_key VARCHAR(4)  NOT NULL,
  position   SMALLINT    NOT NULL,
  text_ar    TEXT        NOT NULL,
  text_en    TEXT        NOT NULL,
  PRIMARY KEY (track_id, level, step_id, option_key),
  FOREIGN KEY (track_id, level, step_id) REFERENCES step_checks (track_id, level, step_id) ON DELETE CASCADE
);

-- The plan step each bank question belongs to, so a wrong answer points the
-- student to the lessons that explain it (empty when it belongs to none).
ALTER TABLE level_questions
  ADD COLUMN IF NOT EXISTS topic_level VARCHAR(20),
  ADD COLUMN IF NOT EXISTS topic_step  VARCHAR(20),
  DROP CONSTRAINT IF EXISTS level_questions_topic_fkey,
  ADD CONSTRAINT level_questions_topic_fkey
    FOREIGN KEY (track_id, topic_level, topic_step) REFERENCES plan_steps (track_id, level, step_id);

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

-- Whether a level test attempt used the fixed question bank or questions the
-- AI wrote for that attempt (added with the AI features).
ALTER TABLE level_results ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'bank'
  CHECK (source IN ('bank', 'ai'));

-- When a supervisor opened the next attempt before the waiting time was over
-- (NULL for the usual wait, see LEVEL_RETAKE_DAYS in services/scoring.js).
ALTER TABLE level_results ADD COLUMN IF NOT EXISTS reopened_at TIMESTAMPTZ;

-- Where a submission's code came from ('upload' or 'github', NULL without
-- code), and a number that goes up each time the code changes, so an AI review
-- of older code is never saved on newer code.
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS code_source VARCHAR(10) CHECK (code_source IN ('upload', 'github'));
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS code_version INTEGER NOT NULL DEFAULT 0;

-- TRUE when a supervisor agreed that the question was wrong: it no longer
-- counts in the score of that attempt.
ALTER TABLE level_result_answers ADD COLUMN IF NOT EXISTS voided BOOLEAN NOT NULL DEFAULT FALSE;

-- The code files a student sends with a task (HTML, CSS, JavaScript, SQL...),
-- read by the AI review and by the supervisor. New files replace them.
CREATE TABLE IF NOT EXISTS submission_files (
  submission_id INTEGER      NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  position      SMALLINT     NOT NULL,
  file_name     VARCHAR(120) NOT NULL,
  content       TEXT         NOT NULL,
  PRIMARY KEY (submission_id, position)
);
-- Code sent before submissions.code_source was added came from the form.
UPDATE submissions s SET code_source = 'upload'
WHERE code_source IS NULL AND EXISTS (SELECT 1 FROM submission_files f WHERE f.submission_id = s.id);

-- A certificate for finishing a level: every step of its plan and every task
-- of the level. It stays when the student moves on to the next level. The code
-- is random, so it can't be guessed; whoever has it (or scans the QR code on
-- the certificate) can check it on a public page. If the supervisor takes back
-- the approval of a task it was given for, it is withdrawn (revoked_at) until
-- the task is approved again.
CREATE TABLE IF NOT EXISTS certificates (
  code         VARCHAR(20) PRIMARY KEY,
  user_id      INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  track_id     VARCHAR(20) NOT NULL REFERENCES tracks (id),
  level        VARCHAR(20) NOT NULL REFERENCES levels (id),
  completed_at TIMESTAMPTZ NOT NULL,                   -- the last step or approval it needed
  show_work    BOOLEAN     NOT NULL DEFAULT FALSE,     -- the student lets the public page list the approved tasks
  revoked_at   TIMESTAMPTZ,
  UNIQUE (user_id, track_id, level)
);

-- =====================================================================
-- 3. Community
-- =====================================================================

-- A post: a project the student built, a question, or a general post.
-- Anyone can read the posts; only signed-in users can write.
CREATE TABLE IF NOT EXISTS posts (
  id          SERIAL        PRIMARY KEY,
  user_id     INTEGER       NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind        VARCHAR(10)   NOT NULL CHECK (kind IN ('project', 'question', 'post')),
  track_id    VARCHAR(20)   REFERENCES tracks (id) ON DELETE SET NULL,
  title       VARCHAR(120)  NOT NULL,
  body        VARCHAR(5000) NOT NULL DEFAULT '',
  project_url VARCHAR(500),                            -- the live website
  repo_url    VARCHAR(500),                            -- the code (GitHub)
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS posts_newest_idx ON posts (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS posts_user_idx ON posts (user_id);

-- The technologies a post used (React, Figma, SQL...), one row each, so the
-- feed can be filtered by technology.
CREATE TABLE IF NOT EXISTS post_tags (
  post_id INTEGER     NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  tag     VARCHAR(30) NOT NULL,
  PRIMARY KEY (post_id, tag)
);
CREATE INDEX IF NOT EXISTS post_tags_tag_idx ON post_tags (lower(tag));

-- One like per person per post.
CREATE TABLE IF NOT EXISTS post_likes (
  post_id    INTEGER     NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  user_id    INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

-- Comments and replies. A reply points to the comment it answers (one level
-- deep, as on social sites). On a question, its author can mark one comment
-- as the accepted answer.
CREATE TABLE IF NOT EXISTS comments (
  id          SERIAL        PRIMARY KEY,
  post_id     INTEGER       NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  user_id     INTEGER       NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  parent_id   INTEGER       REFERENCES comments (id) ON DELETE CASCADE,
  body        VARCHAR(2000) NOT NULL,
  is_accepted BOOLEAN       NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  edited_at   TIMESTAMPTZ                              -- set when its writer edits it
);
CREATE INDEX IF NOT EXISTS comments_post_idx ON comments (post_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS comments_one_answer_idx ON comments (post_id) WHERE is_accepted;

-- Images and files added to posts and comments. The bytes are kept in the
-- database, so there is no separate file storage to set up. A file is uploaded
-- first (no post yet) and attached when the post or comment is published;
-- uploads never attached are removed after a day.
CREATE TABLE IF NOT EXISTS attachments (
  id         SERIAL       PRIMARY KEY,
  user_id    INTEGER      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  post_id    INTEGER      REFERENCES posts (id) ON DELETE CASCADE,
  comment_id INTEGER      REFERENCES comments (id) ON DELETE CASCADE,
  kind       VARCHAR(10)  NOT NULL CHECK (kind IN ('image', 'file')),
  file_name  VARCHAR(120) NOT NULL,
  mime_type  VARCHAR(100) NOT NULL,
  size_bytes INTEGER      NOT NULL CHECK (size_bytes > 0),
  width      SMALLINT,                                 -- images only, for the layout
  height     SMALLINT,
  data       BYTEA        NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CHECK (post_id IS NULL OR comment_id IS NULL)
);
CREATE INDEX IF NOT EXISTS attachments_post_idx ON attachments (post_id) WHERE post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attachments_comment_idx ON attachments (comment_id) WHERE comment_id IS NOT NULL;

-- =====================================================================
-- 4. AI assistant
-- =====================================================================

-- Level test questions the AI wrote for one attempt of one student, so every
-- attempt is new and can't be learned by heart (the track quiz before it stays
-- fixed). Written before the attempt; when it is submitted, the row also keeps
-- the student's answer and points to the result.
CREATE SEQUENCE IF NOT EXISTS ai_question_seq;
CREATE TABLE IF NOT EXISTS ai_questions (
  id             VARCHAR(20) PRIMARY KEY DEFAULT 'ai' || nextval('ai_question_seq'),
  user_id        INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  track_id       VARCHAR(20) NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  attempt_no     SMALLINT    NOT NULL,                 -- 1 for the first attempt, 2 for the next...
  position       SMALLINT    NOT NULL,
  difficulty     VARCHAR(10) NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  text_ar        TEXT        NOT NULL,
  text_en        TEXT        NOT NULL,
  correct_option VARCHAR(4)  NOT NULL,                 -- never sent to the browser before the answer
  explain_ar     TEXT        NOT NULL,
  explain_en     TEXT        NOT NULL,
  result_id      INTEGER     REFERENCES level_results (id) ON DELETE CASCADE,
  chosen_option  VARCHAR(4),
  is_correct     BOOLEAN,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, track_id, attempt_no, position)
);
CREATE INDEX IF NOT EXISTS ai_questions_result_idx ON ai_questions (result_id) WHERE result_id IS NOT NULL;
-- See level_result_answers.voided.
ALTER TABLE ai_questions ADD COLUMN IF NOT EXISTS voided BOOLEAN NOT NULL DEFAULT FALSE;
-- The plan step the question is about, chosen by the AI from the track's list
-- (see level_questions.topic_level).
ALTER TABLE ai_questions
  ADD COLUMN IF NOT EXISTS topic_level VARCHAR(20),
  ADD COLUMN IF NOT EXISTS topic_step  VARCHAR(20),
  DROP CONSTRAINT IF EXISTS ai_questions_topic_fkey,
  ADD CONSTRAINT ai_questions_topic_fkey
    FOREIGN KEY (track_id, topic_level, topic_step) REFERENCES plan_steps (track_id, level, step_id);

CREATE TABLE IF NOT EXISTS ai_question_options (
  question_id VARCHAR(20) NOT NULL REFERENCES ai_questions (id) ON DELETE CASCADE,
  option_key  VARCHAR(4)  NOT NULL,
  position    SMALLINT    NOT NULL,
  text_ar     TEXT        NOT NULL,
  text_en     TEXT        NOT NULL,
  PRIMARY KEY (question_id, option_key)
);

-- The AI's review of the code sent with a task: a score out of 100, a verdict
-- and short notes (what is good, what to fix, with the file and the line).
-- Advice only: the supervisor still approves the task. A new submission
-- replaces it.
CREATE TABLE IF NOT EXISTS code_reviews (
  submission_id INTEGER     PRIMARY KEY REFERENCES submissions (id) ON DELETE CASCADE,
  score         SMALLINT    NOT NULL CHECK (score BETWEEN 0 AND 100),
  verdict       VARCHAR(12) NOT NULL CHECK (verdict IN ('pass', 'needs_work')),
  lang          VARCHAR(2)  NOT NULL CHECK (lang IN ('ar', 'en')),
  summary       TEXT        NOT NULL,
  notes         JSONB       NOT NULL DEFAULT '[]',     -- [{ kind, file, line, text, fix }]
  model         VARCHAR(60) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- "Explain your code": the AI asks three short questions about places in the
-- code a student sent and marks the answers, so the supervisor sees how much
-- of the work the student understands. A new set of questions replaces the
-- one before, and new code removes it.
CREATE TABLE IF NOT EXISTS code_explanations (
  id            SERIAL      PRIMARY KEY,
  submission_id INTEGER     NOT NULL UNIQUE REFERENCES submissions (id) ON DELETE CASCADE,
  attempt       SMALLINT    NOT NULL DEFAULT 1,        -- 2 for the second set about the same code...
  lang          VARCHAR(2)  NOT NULL CHECK (lang IN ('ar', 'en')),
  model         VARCHAR(60) NOT NULL,
  asked_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  answered_at   TIMESTAMPTZ,                           -- NULL while the questions wait for answers
  score         SMALLINT    CHECK (score BETWEEN 0 AND 100),
  summary       TEXT        NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS explanation_questions (
  explanation_id INTEGER      NOT NULL REFERENCES code_explanations (id) ON DELETE CASCADE,
  position       SMALLINT     NOT NULL,
  file_name      VARCHAR(120) NOT NULL,
  first_line     INTEGER      NOT NULL CHECK (first_line > 0),
  code           TEXT         NOT NULL,                -- the lines the question shows, from first_line on
  question       TEXT         NOT NULL,
  expected       TEXT         NOT NULL,                -- what a good answer says: never sent to the browser
  answer         TEXT         NOT NULL DEFAULT '',
  result         VARCHAR(10)  CHECK (result IN ('clear', 'partly', 'missing')),
  comment        TEXT         NOT NULL DEFAULT '',
  PRIMARY KEY (explanation_id, position)
);

-- How many AI requests each person made per day, by kind, so the daily
-- limits (and the cost) stay under control.
CREATE TABLE IF NOT EXISTS ai_usage (
  user_id INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day     DATE        NOT NULL DEFAULT CURRENT_DATE,
  kind    VARCHAR(20) NOT NULL,
  count   INTEGER     NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, kind)
);
-- Set apart from the table, so an older database gets the new kinds too.
ALTER TABLE ai_usage
  DROP CONSTRAINT IF EXISTS ai_usage_kind_check,
  ADD CONSTRAINT ai_usage_kind_check CHECK (kind IN ('chat', 'review', 'explain', 'questions'));

-- One row per request to the AI: how long it took, its size in tokens and
-- whether it worked. The supervisor's dashboard shows the averages and the
-- cost from here. Kept without the person or the text.
CREATE TABLE IF NOT EXISTS ai_calls (
  id            SERIAL      PRIMARY KEY,
  kind          VARCHAR(20) NOT NULL,
  model         VARCHAR(60) NOT NULL,
  ok            BOOLEAN     NOT NULL,
  ms            INTEGER     NOT NULL,
  input_tokens  INTEGER     NOT NULL DEFAULT 0,
  output_tokens INTEGER     NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE ai_calls
  DROP CONSTRAINT IF EXISTS ai_calls_kind_check,
  ADD CONSTRAINT ai_calls_kind_check CHECK (kind IN ('chat', 'review', 'explain', 'questions', 'check'));
CREATE INDEX IF NOT EXISTS ai_calls_newest_idx ON ai_calls (created_at DESC);

-- =====================================================================
-- 5. Reports and notifications
-- =====================================================================

-- "This question is wrong": a student's report about one question of a level
-- test attempt, from the bank or written by the AI (exactly one of the two).
-- If the supervisor accepts it, the question is taken out of the score.
CREATE TABLE IF NOT EXISTS question_reports (
  id               SERIAL       PRIMARY KEY,
  user_id          INTEGER      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  result_id        INTEGER      NOT NULL REFERENCES level_results (id) ON DELETE CASCADE,
  bank_question_id VARCHAR(20)  REFERENCES level_questions (id) ON DELETE CASCADE,
  ai_question_id   VARCHAR(20)  REFERENCES ai_questions (id) ON DELETE CASCADE,
  note             VARCHAR(500) NOT NULL DEFAULT '',
  status           VARCHAR(10)  NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected')),
  reply            VARCHAR(500) NOT NULL DEFAULT '',
  reviewed_by      INTEGER      REFERENCES users (id) ON DELETE SET NULL,
  reviewed_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(bank_question_id, ai_question_id) = 1),
  UNIQUE (result_id, bank_question_id),
  UNIQUE (result_id, ai_question_id)
);
CREATE INDEX IF NOT EXISTS question_reports_open_idx ON question_reports (created_at DESC) WHERE status = 'open';

-- A member's report about a post or one of its comments. The supervisor keeps
-- the content (status 'kept') or deletes it, and its reports go with it.
CREATE TABLE IF NOT EXISTS content_reports (
  id          SERIAL       PRIMARY KEY,
  user_id     INTEGER      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  post_id     INTEGER      NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  comment_id  INTEGER      REFERENCES comments (id) ON DELETE CASCADE,
  reason      VARCHAR(10)  NOT NULL CHECK (reason IN ('spam', 'rude', 'copied', 'other')),
  note        VARCHAR(500) NOT NULL DEFAULT '',
  status      VARCHAR(10)  NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'kept')),
  reviewed_by INTEGER      REFERENCES users (id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
-- One report per person for each post and for each comment.
CREATE UNIQUE INDEX IF NOT EXISTS content_reports_post_idx ON content_reports (user_id, post_id) WHERE comment_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS content_reports_comment_idx ON content_reports (user_id, comment_id) WHERE comment_id IS NOT NULL;

-- What the bell shows: something happened that concerns this person. `text`
-- keeps the title of the post or the task, so it still reads well later.
CREATE TABLE IF NOT EXISTS notifications (
  id            SERIAL       PRIMARY KEY,
  user_id       INTEGER      NOT NULL REFERENCES users (id) ON DELETE CASCADE,   -- who gets it
  actor_id      INTEGER      REFERENCES users (id) ON DELETE CASCADE,            -- who did it
  kind          VARCHAR(20)  NOT NULL,
  post_id       INTEGER      REFERENCES posts (id) ON DELETE CASCADE,
  comment_id    INTEGER      REFERENCES comments (id) ON DELETE CASCADE,
  submission_id INTEGER      REFERENCES submissions (id) ON DELETE CASCADE,
  report_id     INTEGER      REFERENCES question_reports (id) ON DELETE CASCADE,
  text          VARCHAR(200) NOT NULL DEFAULT '',
  read_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, created_at DESC);
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS certificate_code VARCHAR(20) REFERENCES certificates (code) ON DELETE CASCADE,
  DROP CONSTRAINT IF EXISTS notifications_kind_check,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN
    ('comment', 'reply', 'answer', 'like', 'task_submitted', 'task_review', 'test_open', 'certificate',
     'report_accepted', 'report_rejected', 'post_removed', 'comment_removed'));

-- =====================================================================
-- Views and triggers
-- =====================================================================

-- Each student's latest level test in each track (the one that counts).
CREATE OR REPLACE VIEW latest_level_results AS
SELECT DISTINCT ON (user_id, track_id) *
FROM level_results
ORDER BY user_id, track_id, created_at DESC, id DESC;

-- Every answer that counts in a level test, whichever way its question came
-- (the bank or the AI), with the plan step the question belongs to.
CREATE OR REPLACE VIEW level_test_answers AS
SELECT a.result_id, q.track_id, a.difficulty, a.is_correct, q.topic_level, q.topic_step
FROM level_result_answers a JOIN level_questions q ON q.id = a.question_id
WHERE NOT a.voided
UNION ALL
SELECT q.result_id, q.track_id, q.difficulty, q.is_correct, q.topic_level, q.topic_step
FROM ai_questions q
WHERE q.result_id IS NOT NULL AND NOT q.voided;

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

CREATE OR REPLACE TRIGGER posts_updated_at
  BEFORE UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

