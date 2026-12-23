// Copies the content (tracks, questions, tasks, plans, lessons, resources) into
// the content tables. Each row is inserted, or updated when its key already exists,
// and rows that are no longer in the content are removed. Running it again
// changes nothing, so the server runs it on every start.
import { LEVELS } from '../services/scoring.js';

// INSERT ... ON CONFLICT (key) DO UPDATE for a list of rows that share columns.
async function upsert(db, table, keys, rows) {
  if (!rows.length) return;
  const columns = Object.keys(rows[0]);
  const values = [];
  const tuples = rows.map(
    (row) =>
      `(${columns
        .map((column) => {
          values.push(row[column]);
          return `$${values.length}`;
        })
        .join(', ')})`
  );
  const changes = columns.filter((c) => !keys.includes(c)).map((c) => `${c} = EXCLUDED.${c}`);
  await db.query(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')}
     ON CONFLICT (${keys.join(', ')}) ${changes.length ? `DO UPDATE SET ${changes.join(', ')}` : 'DO NOTHING'}`,
    values
  );
}

// Deletes the rows of `table` whose key is not one of `rows`.
async function removeMissing(db, table, keys, rows) {
  const keyText = keys.map((k) => `${k}::text`).join(` || '|' || `);
  const kept = rows.map((row) => keys.map((k) => String(row[k])).join('|'));
  await db.query(`DELETE FROM ${table} WHERE ${keyText} <> ALL($1::text[])`, [kept]);
}

// Questions the AI wrote earlier may belong to a plan step that is about to be
// removed: they stay, without a topic.
async function forgetRemovedTopics(db, steps) {
  const kept = steps.map((s) => `${s.track_id}|${s.level}|${s.step_id}`);
  await db.query(
    `UPDATE ai_questions SET topic_level = NULL, topic_step = NULL
     WHERE track_id || '|' || topic_level || '|' || topic_step <> ALL($1::text[])`,
    [kept]
  );
}

function assertAnswer(question, name) {
  if (!question.options.some((o) => o.id === question.answer)) {
    throw new Error(`${name}: the answer "${question.answer}" is not one of its options.`);
  }
}

// Turns the content (the shape of the JSON files) into rows for each table.
export function contentRows({ tracks, quiz, byTrack }) {
  const rows = {
    levels: LEVELS.map((l, i) => ({ id: l.id, position: i + 1, min_percent: l.min, name_ar: l.name.ar, name_en: l.name.en })),
    tracks: [],
    track_tools: [],
    site_texts: [{ key: 'track_quiz.info', text_ar: quiz.info.ar, text_en: quiz.info.en }],
    quiz_questions: [],
    quiz_options: [],
    quiz_option_points: [],
    level_questions: [],
    level_options: [],
    tasks: [],
    plans: [],
    plan_steps: [],
    step_lessons: [],
    step_checks: [],
    step_check_options: [],
    resources: [],
  };

  tracks.forEach((t, i) => {
    rows.tracks.push({
      id: t.id,
      position: i + 1,
      icon: t.icon || '',
      color: t.color,
      name_ar: t.name.ar,
      name_en: t.name.en,
      short_ar: t.short.ar,
      short_en: t.short.en,
      description_ar: t.description.ar,
      description_en: t.description.en,
    });
    (t.tools || []).forEach((name, j) => rows.track_tools.push({ track_id: t.id, position: j + 1, name }));
  });

  quiz.questions.forEach((q, i) => {
    rows.quiz_questions.push({ id: q.id, position: i + 1, text_ar: q.q.ar, text_en: q.q.en });
    q.options.forEach((o, j) => {
      rows.quiz_options.push({ question_id: q.id, option_key: o.id, position: j + 1, text_ar: o.text.ar, text_en: o.text.en });
      for (const [track, points] of Object.entries(o.points || {})) {
        rows.quiz_option_points.push({ question_id: q.id, option_key: o.id, track_id: track, points });
      }
    });
  });

  for (const t of tracks) {
    const content = byTrack[t.id];
    content.levelTest.forEach((q, i) => {
      assertAnswer(q, `Level question ${q.id}`);
      if (q.topic && !content.plans[q.topic.level]?.steps.some((s) => s.id === q.topic.step)) {
        throw new Error(`Level question ${q.id}: its topic is not a step of the ${t.id} plans.`);
      }
      rows.level_questions.push({
        id: q.id,
        track_id: t.id,
        position: i + 1,
        difficulty: q.difficulty,
        text_ar: q.q.ar,
        text_en: q.q.en,
        correct_option: q.answer,
        explain_ar: q.explain.ar,
        explain_en: q.explain.en,
        topic_level: q.topic?.level ?? null,
        topic_step: q.topic?.step ?? null,
      });
      q.options.forEach((o, j) =>
        rows.level_options.push({ question_id: q.id, option_key: o.id, position: j + 1, text_ar: o.text.ar, text_en: o.text.en })
      );
    });
    content.tasks.forEach((task, i) =>
      rows.tasks.push({
        id: task.id,
        track_id: t.id,
        level: task.level,
        position: i + 1,
        title_ar: task.title.ar,
        title_en: task.title.en,
        description_ar: task.description.ar,
        description_en: task.description.en,
        deliverable_ar: task.deliverable.ar,
        deliverable_en: task.deliverable.en,
      })
    );
    for (const [level, plan] of Object.entries(content.plans)) {
      rows.plans.push({
        track_id: t.id,
        level,
        title_ar: plan.title.ar,
        title_en: plan.title.en,
        summary_ar: plan.summary.ar,
        summary_en: plan.summary.en,
      });
      plan.steps.forEach((step, i) => {
        const key = { track_id: t.id, level, step_id: step.id };
        rows.plan_steps.push({
          ...key,
          position: i + 1,
          title_ar: step.title.ar,
          title_en: step.title.en,
          details_ar: step.details.ar,
          details_en: step.details.en,
          hours: step.hours ?? 0,
        });
        (step.lessons || []).forEach((l, j) =>
          rows.step_lessons.push({ ...key, position: j + 1, title: l.title, url: l.url, lang: l.lang, type: l.type })
        );
        if (!step.check) return;
        const { check } = step;
        assertAnswer(check, `Check question of ${t.id} ${level} ${step.id}`);
        rows.step_checks.push({
          ...key,
          text_ar: check.q.ar,
          text_en: check.q.en,
          correct_option: check.answer,
          explain_ar: check.explain.ar,
          explain_en: check.explain.en,
        });
        check.options.forEach((o, j) =>
          rows.step_check_options.push({ ...key, option_key: o.id, position: j + 1, text_ar: o.text.ar, text_en: o.text.en })
        );
      });
    }
    content.resources.forEach((r, i) =>
      rows.resources.push({ track_id: t.id, position: i + 1, title: r.title, url: r.url, lang: r.lang, type: r.type })
    );
  }
  return rows;
}

/** Makes the content tables match `content`. Call it inside a transaction. */
export async function syncContent(db, content) {
  const rows = contentRows(content);

  // Parents first, so every reference exists before the rows that point to it.
  await upsert(db, 'levels', ['id'], rows.levels);
  await upsert(db, 'tracks', ['id'], rows.tracks);
  await upsert(db, 'site_texts', ['key'], rows.site_texts);
  await upsert(db, 'quiz_questions', ['id'], rows.quiz_questions);
  await upsert(db, 'quiz_options', ['question_id', 'option_key'], rows.quiz_options);
  await upsert(db, 'plans', ['track_id', 'level'], rows.plans);
  await upsert(db, 'plan_steps', ['track_id', 'level', 'step_id'], rows.plan_steps);
  await upsert(db, 'level_questions', ['id'], rows.level_questions);
  await upsert(db, 'level_options', ['question_id', 'option_key'], rows.level_options);
  await upsert(db, 'tasks', ['id'], rows.tasks);

  // Nothing a student did points to these, so they are simply written again
  // (deleting a check question deletes its options too).
  for (const table of ['track_tools', 'quiz_option_points', 'resources', 'step_lessons', 'step_checks']) {
    await db.query(`DELETE FROM ${table}`);
  }
  await upsert(db, 'track_tools', ['track_id', 'position'], rows.track_tools);
  await upsert(db, 'quiz_option_points', ['question_id', 'option_key', 'track_id'], rows.quiz_option_points);
  await upsert(db, 'resources', ['track_id', 'position'], rows.resources);
  await upsert(db, 'step_lessons', ['track_id', 'level', 'step_id', 'position'], rows.step_lessons);
  await upsert(db, 'step_checks', ['track_id', 'level', 'step_id'], rows.step_checks);
  await upsert(db, 'step_check_options', ['track_id', 'level', 'step_id', 'option_key'], rows.step_check_options);

  // Then remove what the content no longer has, children before parents. A task
  // or track that students already used can't be removed (the database refuses),
  // so the whole sync is cancelled instead of losing their work.
  await removeMissing(db, 'level_options', ['question_id', 'option_key'], rows.level_options);
  await removeMissing(db, 'level_questions', ['id'], rows.level_questions);
  await forgetRemovedTopics(db, rows.plan_steps);
  await removeMissing(db, 'plan_steps', ['track_id', 'level', 'step_id'], rows.plan_steps);
  await removeMissing(db, 'plans', ['track_id', 'level'], rows.plans);
  await removeMissing(db, 'tasks', ['id'], rows.tasks);
  await removeMissing(db, 'quiz_options', ['question_id', 'option_key'], rows.quiz_options);
  await removeMissing(db, 'quiz_questions', ['id'], rows.quiz_questions);
  await removeMissing(db, 'site_texts', ['key'], rows.site_texts);
  await removeMissing(db, 'tracks', ['id'], rows.tracks);

  return Object.fromEntries(Object.entries(rows).map(([table, list]) => [table, list.length]));
}
