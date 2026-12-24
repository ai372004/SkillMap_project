// The supervisor edits the track content (level questions, tasks, plan steps
// with their lessons and check questions, and resources) from the dashboard. Each change is saved in one transaction,
// then the content is read back into memory so the pages use it at once.
import { query, transaction } from './pool.js';
import { loadContentFromDb } from './content.js';
import { useContent } from '../content/index.js';
import { QUESTIONS_PER_DIFFICULTY } from '../services/scoring.js';
import { HttpError } from '../utils/httpError.js';

const LOCK_ID = 727002; // one content edit at a time

async function reload() {
  useContent(await loadContentFromDb());
}

async function edit(work) {
  const result = await transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [LOCK_ID]);
    return work(db);
  });
  await reload();
  return result;
}

// New ids follow the track's own pattern: fe31 after fe30, fe-t7 after fe-t6.
async function nextId(db, table, track, pattern, make) {
  const { rows } = await db.query(`SELECT id FROM ${table} WHERE track_id = $1`, [track]);
  let prefix = track.slice(0, 2);
  let max = 0;
  for (const { id } of rows) {
    const m = id.match(pattern);
    if (m) {
      prefix = m[1];
      max = Math.max(max, Number(m[2]));
    }
  }
  return make(prefix, max + 1);
}

async function nextPosition(db, table, track) {
  const { rows } = await db.query(`SELECT COALESCE(max(position), 0) + 1 AS p FROM ${table} WHERE track_id = $1`, [track]);
  return rows[0].p;
}

/** Which questions and tasks of a track students already used (they can't be deleted). */
export async function usage(track) {
  const [answered, submitted] = await Promise.all([
    query(
      `SELECT DISTINCT a.question_id AS id FROM level_result_answers a
       JOIN level_questions q ON q.id = a.question_id WHERE q.track_id = $1`,
      [track]
    ),
    query(
      `SELECT s.task_id AS id, count(*)::int AS n FROM submissions s
       JOIN tasks t ON t.id = s.task_id WHERE t.track_id = $1 GROUP BY s.task_id`,
      [track]
    ),
  ]);
  return {
    answeredQuestions: answered.rows.map((r) => r.id),
    submissionsByTask: Object.fromEntries(submitted.rows.map((r) => [r.id, r.n])),
  };
}

// ---------- Level questions ----------

// Refuses a change that would leave a difficulty without enough questions for a test.
async function checkBank(db, track, difficulty) {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM level_questions WHERE track_id = $1 AND difficulty = $2', [track, difficulty]);
  if (rows[0].n < QUESTIONS_PER_DIFFICULTY) {
    throw new HttpError(409, 'BANK_TOO_SMALL', `Each difficulty needs at least ${QUESTIONS_PER_DIFFICULTY} questions`, {
      min: QUESTIONS_PER_DIFFICULTY,
    });
  }
}

/** Adds a question (id null) or replaces one. `q` is already checked by the route. */
export async function saveQuestion(track, id, q) {
  return edit(async (db) => {
    if (!id) {
      id = await nextId(db, 'level_questions', track, /^([a-z]+)(\d+)$/, (p, n) => `${p}${n}`);
      const position = await nextPosition(db, 'level_questions', track);
      await db.query(
        `INSERT INTO level_questions (id, track_id, position, difficulty, text_ar, text_en, correct_option,
                                      explain_ar, explain_en, topic_level, topic_step)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, track, position, q.difficulty, q.q.ar, q.q.en, q.answer, q.explain.ar, q.explain.en, q.topic?.level, q.topic?.step]
      );
    } else {
      const { rows: old } = await db.query('SELECT difficulty FROM level_questions WHERE id = $1 AND track_id = $2', [id, track]);
      if (!old.length) throw new HttpError(404, 'UNKNOWN_QUESTION', 'Question not found');
      await db.query(
        `UPDATE level_questions SET difficulty = $3, text_ar = $4, text_en = $5, correct_option = $6, explain_ar = $7, explain_en = $8,
                                    topic_level = $9, topic_step = $10
         WHERE id = $1 AND track_id = $2`,
        [id, track, q.difficulty, q.q.ar, q.q.en, q.answer, q.explain.ar, q.explain.en, q.topic?.level, q.topic?.step]
      );
      if (old[0].difficulty !== q.difficulty) await checkBank(db, track, old[0].difficulty);
    }
    for (const [i, o] of q.options.entries()) {
      await db.query(
        `INSERT INTO level_options (question_id, option_key, position, text_ar, text_en) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (question_id, option_key) DO UPDATE SET position = EXCLUDED.position, text_ar = EXCLUDED.text_ar, text_en = EXCLUDED.text_en`,
        [id, o.id, i + 1, o.text.ar, o.text.en]
      );
    }
    return id;
  });
}

/**
 * Deletes a question nobody answered yet, as long as its difficulty keeps
 * enough questions for a test (QUESTIONS_PER_DIFFICULTY).
 */
export async function deleteQuestion(id) {
  return edit(async (db) => {
    const { rows } = await db.query('SELECT track_id, difficulty FROM level_questions WHERE id = $1', [id]);
    if (!rows.length) throw new HttpError(404, 'UNKNOWN_QUESTION', 'Question not found');
    const { track_id: track, difficulty } = rows[0];
    const used = await db.query('SELECT 1 FROM level_result_answers WHERE question_id = $1 LIMIT 1', [id]);
    if (used.rowCount) throw new HttpError(409, 'QUESTION_IN_USE', 'Students already answered this question; edit it instead');
    await db.query('DELETE FROM level_questions WHERE id = $1', [id]);
    await checkBank(db, track, difficulty);
  });
}

// ---------- Tasks ----------

// Refuses a change that would leave a level without tasks.
async function checkLevelTasks(db, track, level) {
  const { rowCount } = await db.query('SELECT 1 FROM tasks WHERE track_id = $1 AND level = $2 LIMIT 1', [track, level]);
  if (!rowCount) throw new HttpError(409, 'LEVEL_NEEDS_TASK', 'Each level needs at least one task');
}

export async function saveTask(track, id, task) {
  return edit(async (db) => {
    const values = [task.level, task.title.ar, task.title.en, task.description.ar, task.description.en, task.deliverable.ar, task.deliverable.en];
    if (!id) {
      id = await nextId(db, 'tasks', track, /^([a-z]+)-t(\d+)$/, (p, n) => `${p}-t${n}`);
      const position = await nextPosition(db, 'tasks', track);
      await db.query(
        `INSERT INTO tasks (id, track_id, position, level, title_ar, title_en, description_ar, description_en, deliverable_ar, deliverable_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, track, position, ...values]
      );
    } else {
      const { rows: old } = await db.query('SELECT level FROM tasks WHERE id = $1 AND track_id = $2', [id, track]);
      if (!old.length) throw new HttpError(404, 'UNKNOWN_TASK', 'Task not found');
      await db.query(
        `UPDATE tasks SET level = $3, title_ar = $4, title_en = $5, description_ar = $6, description_en = $7,
                          deliverable_ar = $8, deliverable_en = $9
         WHERE id = $1 AND track_id = $2`,
        [id, track, ...values]
      );
      if (old[0].level !== task.level) await checkLevelTasks(db, track, old[0].level);
    }
    return id;
  });
}

/** Deletes a task nobody submitted, as long as its level keeps at least one task. */
export async function deleteTask(id) {
  return edit(async (db) => {
    const { rows } = await db.query('SELECT track_id, level FROM tasks WHERE id = $1', [id]);
    if (!rows.length) throw new HttpError(404, 'UNKNOWN_TASK', 'Task not found');
    const used = await db.query('SELECT 1 FROM submissions WHERE task_id = $1 LIMIT 1', [id]);
    if (used.rowCount) throw new HttpError(409, 'TASK_IN_USE', 'Students already submitted this task; edit it instead');
    await db.query('DELETE FROM tasks WHERE id = $1', [id]);
    await checkLevelTasks(db, rows[0].track_id, rows[0].level);
  });
}

// ---------- Plan steps and resources ----------

/** Saves a step with its lessons (the whole list, in order) and its check question (null = none). */
export async function saveStep(track, level, stepId, step) {
  const key = [track, level, stepId];
  return edit(async (db) => {
    const { rowCount } = await db.query(
      `UPDATE plan_steps SET title_ar = $4, title_en = $5, details_ar = $6, details_en = $7, hours = $8
       WHERE track_id = $1 AND level = $2 AND step_id = $3`,
      [...key, step.title.ar, step.title.en, step.details.ar, step.details.en, step.hours]
    );
    if (!rowCount) throw new HttpError(404, 'UNKNOWN_STEP', 'Plan step not found');

    for (const table of ['step_lessons', 'step_checks']) {
      await db.query(`DELETE FROM ${table} WHERE track_id = $1 AND level = $2 AND step_id = $3`, key);
    }
    for (const [i, l] of step.lessons.entries()) {
      await db.query(
        `INSERT INTO step_lessons (track_id, level, step_id, position, title, url, lang, type) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [...key, i + 1, l.title, l.url, l.lang, l.type]
      );
    }
    const { check } = step;
    if (!check) return;
    await db.query(
      `INSERT INTO step_checks (track_id, level, step_id, text_ar, text_en, correct_option, explain_ar, explain_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [...key, check.q.ar, check.q.en, check.answer, check.explain.ar, check.explain.en]
    );
    for (const [i, o] of check.options.entries()) {
      await db.query(
        `INSERT INTO step_check_options (track_id, level, step_id, option_key, position, text_ar, text_en) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [...key, o.id, i + 1, o.text.ar, o.text.en]
      );
    }
  });
}

/** Replaces a track's whole list of resources, in the given order. */
export async function saveResources(track, list) {
  return edit(async (db) => {
    await db.query('DELETE FROM resources WHERE track_id = $1', [track]);
    for (const [i, r] of list.entries()) {
      await db.query('INSERT INTO resources (track_id, position, title, url, lang, type) VALUES ($1, $2, $3, $4, $5, $6)', [
        track,
        i + 1,
        r.title,
        r.url,
        r.lang,
        r.type,
      ]);
    }
  });
}
