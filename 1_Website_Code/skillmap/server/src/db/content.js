// Reads the content back from the content tables, in the same shape as the
// JSON files, so the scoring, plans and pages work the same way.
import { query } from './pool.js';

const both = (row, name) => ({ ar: row[`${name}_ar`], en: row[`${name}_en`] });

// Groups rows into lists by a key, keeping their order.
function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const k = typeof key === 'function' ? key(row) : row[key];
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  return groups;
}

export async function loadContentFromDb() {
  const [tracks, tools, texts, questions, options, points, levelQuestions, levelOptions, tasks, plans, steps, resources] =
    await Promise.all(
      [
        'SELECT * FROM tracks ORDER BY position',
        'SELECT * FROM track_tools ORDER BY track_id, position',
        "SELECT * FROM site_texts WHERE key = 'track_quiz.info'",
        'SELECT * FROM quiz_questions ORDER BY position',
        'SELECT * FROM quiz_options ORDER BY question_id, position',
        'SELECT * FROM quiz_option_points ORDER BY question_id, option_key, track_id',
        'SELECT * FROM level_questions ORDER BY track_id, position',
        'SELECT * FROM level_options ORDER BY question_id, position',
        'SELECT * FROM tasks ORDER BY track_id, position',
        'SELECT p.* FROM plans p JOIN levels l ON l.id = p.level ORDER BY p.track_id, l.position',
        'SELECT * FROM plan_steps ORDER BY track_id, level, position',
        'SELECT * FROM resources ORDER BY track_id, position',
      ].map((sql) => query(sql).then((r) => r.rows))
    );

  const toolsByTrack = groupBy(tools, 'track_id');
  const optionsByQuestion = groupBy(options, 'question_id');
  const pointsByOption = groupBy(points, (p) => `${p.question_id}|${p.option_key}`);
  const levelOptionsByQuestion = groupBy(levelOptions, 'question_id');
  const levelQuestionsByTrack = groupBy(levelQuestions, 'track_id');
  const tasksByTrack = groupBy(tasks, 'track_id');
  const plansByTrack = groupBy(plans, 'track_id');
  const stepsByPlan = groupBy(steps, (s) => `${s.track_id}|${s.level}`);
  const resourcesByTrack = groupBy(resources, 'track_id');

  const quiz = {
    info: texts[0] ? { ar: texts[0].text_ar, en: texts[0].text_en } : { ar: '', en: '' },
    questions: questions.map((q) => ({
      id: q.id,
      q: both(q, 'text'),
      options: (optionsByQuestion.get(q.id) || []).map((o) => ({
        id: o.option_key,
        text: both(o, 'text'),
        points: Object.fromEntries(
          (pointsByOption.get(`${q.id}|${o.option_key}`) || []).map((p) => [p.track_id, p.points])
        ),
      })),
    })),
  };

  const byTrack = {};
  for (const t of tracks) {
    byTrack[t.id] = {
      track: t.id,
      levelTest: (levelQuestionsByTrack.get(t.id) || []).map((q) => ({
        id: q.id,
        difficulty: q.difficulty,
        q: both(q, 'text'),
        options: (levelOptionsByQuestion.get(q.id) || []).map((o) => ({ id: o.option_key, text: both(o, 'text') })),
        answer: q.correct_option,
        explain: both(q, 'explain'),
      })),
      tasks: (tasksByTrack.get(t.id) || []).map((task) => ({
        id: task.id,
        level: task.level,
        title: both(task, 'title'),
        description: both(task, 'description'),
        deliverable: both(task, 'deliverable'),
      })),
      plans: Object.fromEntries(
        (plansByTrack.get(t.id) || []).map((p) => [
          p.level,
          {
            title: both(p, 'title'),
            summary: both(p, 'summary'),
            steps: (stepsByPlan.get(`${t.id}|${p.level}`) || []).map((s) => ({
              id: s.step_id,
              title: both(s, 'title'),
              details: both(s, 'details'),
            })),
          },
        ])
      ),
      resources: (resourcesByTrack.get(t.id) || []).map((r) => ({ title: r.title, url: r.url, lang: r.lang, type: r.type })),
    };
  }

  return {
    tracks: tracks.map((t) => ({
      id: t.id,
      icon: t.icon,
      color: t.color,
      name: both(t, 'name'),
      short: both(t, 'short'),
      description: both(t, 'description'),
      tools: (toolsByTrack.get(t.id) || []).map((x) => x.name),
    })),
    quiz,
    byTrack,
  };
}
