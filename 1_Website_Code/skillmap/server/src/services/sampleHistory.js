// What the sample students did, ready to be saved: by sampleData.js in the
// database and by the offline demo in the browser. The answers are picked to
// lead each student to their track and level, then scored by the real scoring
// code, and the reviews go through the checks of the AI's answers.
import { TRACK_IDS, TRACK_QUIZ, getTrackContent, isTrack } from '../content/index.js';
import { SAMPLE_REVIEWS } from '../content/sampleReviews.js';
import { SAMPLE_STUDENTS } from '../content/sampleStudents.js';
import { checkExplainQuestions, checkMarks, checkReview } from '../ai/prompts.js';
import { certificateStatus } from './plan.js';
import { pickLevelTest, scoreLevelTest, scoreTrackQuiz } from './scoring.js';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const DIFFICULTIES = ['easy', 'medium', 'hard'];

// The answers that lead to `track`. Nobody likes only one thing, so every
// third question can go to another track: {uiux: 2} gives it two of them.
function quizAnswersFor(track, others = {}) {
  const elsewhere = Object.entries(others).flatMap(([id, n]) => Array(n).fill(id));
  return Object.fromEntries(
    TRACK_QUIZ.questions.map((q, i) => {
      const goesTo = (i % 3 === 2 && elsewhere[(i - 2) / 3]) || track;
      const points = (option) => option.points?.[goesTo] || 0;
      return [q.id, q.options.reduce((best, option) => (points(option) > points(best) ? option : best)).id];
    })
  );
}

// Right answers on the first `right[0]` easy questions, `right[1]` medium ones and so on.
function levelAnswersFor(questions, right) {
  const seen = { easy: 0, medium: 0, hard: 0 };
  return Object.fromEntries(
    questions.map((q) => {
      const known = (seen[q.difficulty] += 1) <= right[DIFFICULTIES.indexOf(q.difficulty)];
      return [q.id, known ? q.answer : q.options.find((o) => o.id !== q.answer).id];
    })
  );
}

// Git on Windows may save the sample files with \r\n at the end of each line.
const withPlainLines = (file) => ({ ...file, content: file.content.replaceAll('\r\n', '\n') });

// The number of the line in `files` that holds `at`.
function lineOf(files, name, at) {
  const content = files.find((f) => f.name === name).content;
  const index = content.indexOf(at);
  if (index < 0) throw new Error(`The sample code ${name} has no "${at}"`);
  return content.slice(0, index).split('\n').length;
}

/** The review and the explanation of some sample code, as the AI's answers would be saved. */
export function sampleReview(name, files) {
  const { review, explanation } = SAMPLE_REVIEWS[name];
  const notes = review.notes.map(({ at, ...note }) => ({ ...note, line: lineOf(files, note.file, at) }));
  const asked = checkExplainQuestions(
    {
      questions: explanation.questions.map(({ file, at, lines = 1, question, expected }) => {
        const first = lineOf(files, file, at);
        return { file, first_line: first, last_line: first + lines - 1, question, expected };
      }),
    },
    files
  );
  const answers = explanation.questions.map((q) => q.answer);
  const marks = checkMarks(
    { answers: explanation.questions.map(({ result, comment }) => ({ result, comment })), summary: explanation.summary },
    answers.map((answer) => ({ answer }))
  );
  return {
    review: { ...checkReview({ ...review, notes }), lang: 'ar', model: 'sample' },
    explanation: { lang: 'ar', model: 'sample', minutes: explanation.minutes, questions: asked, answers, ...marks },
  };
}

/**
 * The history of each student: who they are, their track quiz, and for each
 * level test what followed it (steps, tasks, certificate).
 * `codeOf(name)` gives the files of a sample project: [{ name, content }].
 */
export function sampleHistory({ codeOf, students = SAMPLE_STUDENTS, now = Date.now() }) {
  const ago = (days) => new Date(now - days * DAY);

  return students.map(({ track, likes, levels, joined, lastSeen, ...student }) => {
    const chosen = track && (isTrack(track) ? track : TRACK_IDS[0]); // the demo can be built with fewer tracks
    const history = { ...student, createdAt: ago(joined), lastSeenAt: ago(lastSeen), track: chosen, quiz: null, levels: [] };
    if (!chosen) return history;
    history.quiz = { ...scoreTrackQuiz(quizAnswersFor(chosen, likes)), at: ago(joined - 0.02) };

    const { plans, tasks } = getTrackContent(chosen);
    history.levels = levels.map((part, i) => {
      const questions = pickLevelTest(chosen, `sample:${student.email}:${i}`);
      const result = scoreLevelTest(chosen, levelAnswersFor(questions, part.right), questions);
      const { level } = result;
      const steps = plans[level].steps.slice(0, part.steps.length).map((step, n) => ({ id: step.id, at: ago(part.steps[n]) }));
      const submissions = part.tasks
        // The supervisor may have changed the tasks of the site since.
        .filter((t) => tasks.some((task) => task.id === t.id && task.level === level))
        .map(({ id, sent, code, reply }) => {
          const files = code ? codeOf(code).map(withPlainLines) : [];
          const sentAt = ago(sent);
          const work = { files, review: null, explanation: null };
          if (code) {
            Object.assign(work, sampleReview(code, files));
            work.review.createdAt = new Date(sentAt.getTime() + MINUTE);
            work.explanation.askedAt = new Date(sentAt.getTime() + 3 * MINUTE);
            work.explanation.answeredAt = new Date(work.explanation.askedAt.getTime() + work.explanation.minutes * MINUTE);
          }
          const [days, status = 'pending', feedback = ''] = reply ?? [];
          const link = code ? '' : `https://example.com/${student.email.split('@')[0]}/${id}`;
          return { taskId: id, link, sentAt, status, feedback, reviewedAt: reply ? ago(days) : null, ...work };
        });
      const earned = certificateStatus({ plan: plans[level], done: steps.map((s) => s.id), tasks, level, submissions });
      const completedAt = new Date(Math.max(steps.at(-1)?.at ?? 0, earned.lastApproval ?? 0));
      const certificate = part.certificate && earned.earned ? { ...part.certificate, completedAt } : null;
      return { questions, result, at: ago(part.tested), steps, submissions, certificate };
    });
    return history;
  });
}
