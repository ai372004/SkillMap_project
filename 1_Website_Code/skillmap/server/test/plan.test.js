// Unit tests for the plan: its content, and the order it takes from the level
// test. No database needed: npm test
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { TRACK_IDS, getTrackContent, planSteps, publicStep } from '../src/content/index.js';
import { hardestTopics, personalPlan, planSnapshot, topicScores, weakTopics, withinLevel } from '../src/services/plan.js';

const both = (text) => assert.ok(text?.ar?.trim() && text?.en?.trim(), JSON.stringify(text));
const ids = (steps) => steps.map((s) => s.id);

describe('the content of the plans', () => {
  test('every step has its time, lessons with links and a check question', () => {
    for (const track of TRACK_IDS) {
      const steps = planSteps(track);
      assert.equal(steps.length, 12, `${track}: 4 steps in each of the 3 levels`);
      for (const { level, step } of steps) {
        const where = `${track} ${level} ${step.id}`;
        assert.ok(step.hours > 0, where);
        assert.ok(step.lessons.length >= 2 && step.lessons.length <= 4, where);
        for (const lesson of step.lessons) assert.equal(new URL(lesson.url).protocol, 'https:', where);
        both(step.check.q);
        both(step.check.explain);
        step.check.options.forEach((o) => both(o.text));
        assert.deepEqual(ids(step.check.options), ['a', 'b', 'c', 'd'], where);
        assert.ok(ids(step.check.options).includes(step.check.answer), where);
      }
    }
  });

  test('every question of the bank belongs to a step', () => {
    for (const track of TRACK_IDS) {
      const known = new Set(planSteps(track).map(({ level, step }) => `${level}:${step.id}`));
      for (const q of getTrackContent(track).levelTest) {
        assert.ok(known.has(`${q.topic?.level}:${q.topic?.step}`), `${track} ${q.id}`);
      }
    }
  });

  test('students get the check question without its answer', () => {
    const [{ step }] = planSteps('data');
    const sent = publicStep(step);
    assert.equal(sent.check.answer, undefined);
    assert.equal(sent.check.explain, undefined);
    assert.deepEqual(ids(sent.check.options).sort(), ['a', 'b', 'c', 'd']);
    assert.ok(step.check.answer, 'the original is untouched');
    assert.equal(publicStep({ id: 's1', check: null }).check, null);
  });
});

describe('the plan of one student', () => {
  const at = (level, step) => ({ topic: { level, step } });
  const answers = [
    { ...at('beginner', 's2'), isCorrect: false },
    { ...at('beginner', 's2'), isCorrect: true },
    { ...at('intermediate', 's3'), isCorrect: false },
    { ...at('intermediate', 's1'), isCorrect: true },
    { ...at('advanced', 's1'), isCorrect: false },
    { ...at('intermediate', 's4'), isCorrect: false, voided: true }, // a supervisor agreed the question is wrong
    { topic: null, isCorrect: false },
  ];
  const topics = topicScores(answers);

  test('the answers are counted by topic, without the ones out of the score', () => {
    assert.deepEqual(topics, [
      { level: 'beginner', step: 's2', wrong: 1, total: 2 },
      { level: 'intermediate', step: 's3', wrong: 1, total: 1 },
      { level: 'intermediate', step: 's1', wrong: 0, total: 1 },
      { level: 'advanced', step: 's1', wrong: 1, total: 1 },
    ]);
    assert.deepEqual(
      weakTopics('frontend', topics).map((t) => `${t.level}:${t.step}`),
      ['beginner:s2', 'intermediate:s3', 'advanced:s1']
    );
  });

  test('the mistakes come first, and the ones of lower levels apart', () => {
    const { steps, review } = personalPlan('frontend', 'intermediate', topics);
    assert.deepEqual(ids(steps), ['s3', 's1', 's2', 's4']);
    assert.deepEqual(steps.map((s) => s.test), [{ wrong: 1, total: 1 }, { wrong: 0, total: 1 }, null, null]);
    assert.deepEqual(review.map((s) => `${s.level}:${s.id}`), ['beginner:s2']);
    // Without a mistake the plan keeps its own order.
    assert.deepEqual(ids(personalPlan('frontend', 'beginner', []).steps), ['s1', 's2', 's3', 's4']);
    assert.deepEqual(['beginner', 'intermediate', 'advanced', 'expert'].map((l) => withinLevel(l, 'intermediate')), [true, true, false, false]);
  });

  test('the assistant gets the lessons of the next two steps only', () => {
    const { plan, weakTopics: weak } = planSnapshot({ track: 'frontend', level: 'intermediate', topics, done: ['s3'], lang: 'en' });
    assert.deepEqual(plan.steps.map((s) => [s.done, s.lessons.length > 0]), [[true, false], [false, true], [false, true], [false, false]]);
    assert.equal(weak.length, 3);
  });
});

test('the hardest topics of a group: enough answers, a real step, highest share first', () => {
  const score = (step, wrong, total, track = 'data') => ({ track, level: 'beginner', step, wrong, total });
  const list = hardestTopics([score('s1', 2, 6), score('s2', 3, 4), score('s3', 2, 2), score('s4', 0, 9), score('s9', 5, 5), score('s1', 4, 4, 'uiux')]);
  assert.deepEqual(list.map((t) => `${t.track}:${t.step}`), ['uiux:s1', 'data:s2', 'data:s1']);
  assert.ok(list.every((t) => t.title.ar && t.title.en));
});
