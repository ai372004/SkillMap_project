// The example on the home page is a copy (the client is built without the
// server's files), so this keeps it equal to the sample student it comes from.
import { describe, it, expect } from 'vitest';
import * as example from '../pages/home/example.js';
import { EXAMPLE_CODE } from '../certificates.js';
import { getTrackContent } from '../../../server/src/content/index.js';
import { SAMPLE_REVIEWS } from '../../../server/src/content/sampleReviews.js';
import { sampleHistory, sampleReview } from '../../../server/src/services/sampleHistory.js';
import { topicScores } from '../../../server/src/services/plan.js';

const sources = import.meta.glob('../../../server/src/content/sample/code/*/*', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const codeOf = (name) =>
  Object.entries(sources)
    .filter(([path]) => path.includes(`/code/${name}/`))
    .map(([path, content]) => ({ name: path.split('/').at(-1), content }));

const [omar] = sampleHistory({ codeOf });
const [beginner, intermediate] = omar.levels;
const PLAN = getTrackContent(example.TRACK).plans.beginner.steps;

describe('The example of the home page', () => {
  it('has the track and level results of the sample student', () => {
    expect(omar.name).toBe(example.NAME.ar);
    expect(omar.quiz.scores.map(({ track, percent }) => ({ track, percent }))).toEqual(example.MATCH);
    expect(example.ATTEMPTS.map(({ level, percent }) => ({ level, percent }))).toEqual(
      [beginner, intermediate].map(({ result }) => ({ level: result.level, percent: result.percent }))
    );
  });

  it('has the topics the first test found weak, and the step of the plan for the weakest', () => {
    const review = beginner.result.review.map((r) => ({
      ...r,
      topic: beginner.questions.find((q) => q.id === r.id).topic,
    }));
    const weak = topicScores(review)
      .filter((topic) => topic.level === 'beginner' && topic.wrong)
      .map(({ step, wrong, total }) => ({ title: PLAN.find((s) => s.id === step).title, wrong, total }));
    expect(example.WEAK_TOPICS).toHaveLength(weak.length);
    for (const topic of weak) expect(example.WEAK_TOPICS).toContainEqual(topic);

    const step = PLAN.find((s) => s.title.ar === example.STEP.title.ar);
    const { answer, explain, options, q } = step.check;
    expect(example.STEP).toMatchObject({ hours: step.hours, details: step.details, lessons: step.lessons });
    expect(example.STEP.check.q).toEqual(q);
    expect([...example.STEP.check.options].sort((a, b) => a.id.localeCompare(b.id))).toEqual(options);
    expect([example.ANSWER, example.EXPLAIN]).toEqual([answer, explain]);
  });

  it('has the review and the question of the code that was sent', () => {
    const files = codeOf('todo-list');
    const { review, explanation } = sampleReview('todo-list', files);
    const { score, verdict, notes } = example.REVIEW.ar;
    expect([score, verdict]).toEqual([review.score, review.verdict]);
    for (const note of notes) expect(review.notes).toContainEqual(expect.objectContaining(note));
    expect(example.REVIEW.en.notes.map((n) => [n.kind, n.file, n.line])).toEqual(
      notes.map((n) => [n.kind, n.file, n.line])
    );

    const { file, line, code, question, answer, comment, result } = example.QUESTION;
    const lines = files.find((f) => f.name === file).content.split('\n');
    expect(code.split('\n')).toEqual(lines.slice(line - 1, line - 1 + code.split('\n').length));
    const asked = SAMPLE_REVIEWS['todo-list'].explanation.questions.find((x) => x.question === question.ar);
    expect(asked).toMatchObject({ answer: answer.ar, comment: comment.ar, result });
    expect(explanation.questions.some((x) => x.line >= line && x.line < line + code.split('\n').length)).toBe(true);
  });

  it('has the number of the certificate', () => {
    expect(beginner.certificate.code).toBe(EXAMPLE_CODE);
  });
});
