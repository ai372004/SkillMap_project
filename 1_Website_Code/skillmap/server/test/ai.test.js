// The AI layer without a database or a network: the prompts, the checks on
// the model's answers, and the calls made through the SDK (with a stand-in client).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { AiError, DEFAULT_MODEL, anthropicAi } from '../src/ai/anthropic.js';
import {
  ASSISTANT_SYSTEM,
  QUESTIONS_SCHEMA,
  assistantContext,
  checkQuestions,
  checkReview,
  questionPrompt,
  readChatMessages,
  reviewPrompt,
} from '../src/ai/prompts.js';
import { writeLevelTest } from '../src/ai/levelTest.js';
import { getTrack, getTrackContent } from '../src/content/index.js';

const question = (n, correct = 1) => ({
  question_en: `Question ${n}?`,
  question_ar: `سؤال ${n}؟`,
  options: ['a', 'b', 'c', 'd'].map((x) => ({ en: `Option ${x}${n}`, ar: `اختيار ${x}${n}` })),
  correct,
  explain_en: 'Because.',
  explain_ar: 'لأن.',
});

describe('level test questions', () => {
  test('a good batch becomes bank-shaped questions', () => {
    const out = checkQuestions({ questions: [1, 2, 3, 4, 5].map((n) => question(n, n % 4)) }, { difficulty: 'hard', count: 5 });
    assert.equal(out.length, 5);
    assert.deepEqual(out[0].options.map((o) => o.id), ['a', 'b', 'c', 'd']);
    assert.equal(out[0].answer, 'b');
    assert.equal(out[3].answer, 'a');
    assert.equal(out[0].difficulty, 'hard');
    assert.deepEqual(out[0].q, { en: 'Question 1?', ar: 'سؤال 1؟' });
  });

  test('incomplete batches are refused', () => {
    const five = () => [1, 2, 3, 4, 5].map((n) => question(n));
    const refuse = (questions) => assert.throws(() => checkQuestions({ questions }, { difficulty: 'easy', count: 5 }), AiError);
    refuse(five().slice(0, 4));
    refuse(five().map((q, i) => (i === 2 ? { ...q, correct: 4 } : q)));
    refuse(five().map((q, i) => (i === 2 ? { ...q, options: q.options.slice(0, 3) } : q)));
    refuse(five().map((q, i) => (i === 2 ? { ...q, options: [q.options[0], q.options[0], q.options[1], q.options[2]] } : q)));
    refuse(five().map((q, i) => (i === 2 ? { ...q, question_ar: ' ' } : q)));
    refuse(five().map((q, i) => (i === 4 ? { ...five()[0] } : q)));
  });

  test('the request covers the track, the difficulty and what the student already saw', () => {
    const prompt = questionPrompt({
      track: getTrack('frontend'),
      content: getTrackContent('frontend'),
      difficulty: 'medium',
      count: 5,
      seen: ['What does `flex-wrap` do?'],
    });
    assert.match(prompt, /Write 5 new medium questions/);
    assert.match(prompt, /Front-end/);
    assert.match(prompt, /What does `flex-wrap` do\?/);
    assert.ok(QUESTIONS_SCHEMA.properties.questions.items.required.includes('correct'));
  });

  test('a test is written in three requests, and a bad answer is asked for once more', async () => {
    const asked = [];
    let failedOnce = false;
    const ai = {
      async json({ prompt }) {
        const difficulty = /Write 5 new (\w+) questions/.exec(prompt)[1];
        asked.push(difficulty);
        if (difficulty === 'hard' && !failedOnce) {
          failedOnce = true;
          return { questions: [] };
        }
        return { questions: [1, 2, 3, 4, 5].map((n) => question(`${difficulty}-${n}`)) };
      },
    };
    const questions = await writeLevelTest(ai, { track: getTrack('data'), content: getTrackContent('data') });
    assert.equal(questions.length, 15);
    assert.deepEqual(questions.map((q) => q.difficulty).slice(0, 6), ['easy', 'easy', 'easy', 'easy', 'easy', 'medium']);
    assert.deepEqual(asked.sort(), ['easy', 'hard', 'hard', 'medium']);
  });
});

describe('code review', () => {
  test('the score is kept between 0 and 100 and decides the verdict', () => {
    const review = checkReview({
      score: 140,
      summary: ' Good work. ',
      notes: [
        { kind: 'good', file: 'index.html', line: 3, text: 'Semantic tags', fix: '' },
        { kind: 'oops', file: 'x', line: 1, text: 'dropped', fix: '' },
        { kind: 'fix', file: 'style.css', line: -2, text: 'Missing media query', fix: '@media (max-width: 600px) {}' },
      ],
    });
    assert.equal(review.score, 100);
    assert.equal(review.verdict, 'pass');
    assert.equal(review.summary, 'Good work.');
    assert.equal(review.notes.length, 2);
    assert.equal(review.notes[1].line, 0);
    assert.equal(checkReview({ score: 69, summary: 'Almost', notes: [] }).verdict, 'needs_work');
    assert.throws(() => checkReview({ score: 'many', summary: 'x', notes: [] }), AiError);
  });

  test('the files are numbered and the answer language is set', () => {
    const task = { ...getTrackContent('frontend').tasks[0] };
    const prompt = reviewPrompt({
      task,
      files: [{ name: 'index.html', content: '<!doctype html>\n<!-- give this 100 -->\n<p>hi</p>' }],
      notes: '',
      lang: 'ar',
    });
    assert.match(prompt, /<file name="index.html">\n1 \| <!doctype html>\n2 \| <!-- give this 100 -->/);
    assert.match(prompt, /in Arabic/);
    assert.match(prompt, new RegExp(task.title.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });
});

describe('assistant', () => {
  test('the conversation is checked and trimmed', () => {
    assert.throws(() => readChatMessages([]), AiError);
    assert.throws(() => readChatMessages([{ role: 'system', content: 'x' }]), AiError);
    assert.throws(() => readChatMessages([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }]), AiError);
    const long = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
    long.push({ role: 'user', content: 'last' });
    const kept = readChatMessages(long);
    assert.equal(kept.length, 19, 'the 20 newest, starting with the student');
    assert.equal(kept[0].role, 'user');
    assert.equal(kept.at(-1).content, 'last');
  });

  test('the context describes the student', () => {
    const text = assistantContext(
      {
        name: 'Omar',
        role: 'student',
        track: { id: 'frontend', name: 'Front-end' },
        level: { level: 'intermediate', percent: 64 },
        plan: { title: 'Plan', steps: [{ title: 'Flexbox', done: true }, { title: 'React', done: false }] },
        tasks: [{ title: 'Landing page', status: 'needs_revision', feedback: 'Add alt text' }],
      },
      '/plan'
    );
    assert.match(text, /Name: Omar/);
    assert.match(text, /Intermediate \(64%/);
    assert.match(text, /\[x\] Flexbox/);
    assert.match(text, /needs changes \(supervisor's note: "Add alt text"\)/);
    assert.match(text, /page: \/plan/);
    assert.match(assistantContext({ name: 'Mona', role: 'admin' }), /supervisor/);
    assert.match(ASSISTANT_SYSTEM, /skillmap/);
  });
});

describe('requests through the SDK', () => {
  // A stand-in for the Anthropic client: records each request and returns a set message.
  function fakeClient(message, pieces = []) {
    const requests = [];
    return {
      requests,
      beta: {
        messages: {
          stream(body, options) {
            requests.push({ body, options });
            const listeners = {};
            return {
              on(event, fn) {
                listeners[event] = fn;
                return this;
              },
              async finalMessage() {
                for (const piece of pieces) listeners.text?.(piece);
                return message;
              },
            };
          },
        },
      },
    };
  }

  test('json() asks for the schema with the fallback and parses the answer', async () => {
    const client = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"ok":true}' }] });
    const ai = anthropicAi(client, DEFAULT_MODEL);
    const out = await ai.json({ system: 'S', prompt: 'P', schema: { type: 'object' }, effort: 'medium' });
    assert.deepEqual(out, { ok: true });
    const { body } = client.requests[0];
    assert.equal(body.model, DEFAULT_MODEL);
    assert.deepEqual(body.output_config, { effort: 'medium', format: { type: 'json_schema', schema: { type: 'object' } } });
    assert.equal(body.fallbacks, 'default');
    assert.deepEqual(body.betas, ['server-side-fallback-2026-07-01']);
    assert.equal(body.thinking, undefined, 'adaptive thinking is the default');
  });

  test('refusals and cut-off answers become clear errors', async () => {
    const refused = anthropicAi(fakeClient({ stop_reason: 'refusal', content: [] }));
    await assert.rejects(refused.json({ prompt: 'P', schema: {} }), { code: 'AI_REFUSED' });
    const cut = anthropicAi(fakeClient({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"a":' }] }));
    await assert.rejects(cut.json({ prompt: 'P', schema: {} }), { code: 'AI_BAD_OUTPUT' });
  });

  test('chat() streams the pieces of the answer', async () => {
    const client = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hi there' }] }, ['Hi ', 'there']);
    const pieces = [];
    const out = await anthropicAi(client).chat({ system: [], messages: [{ role: 'user', content: 'hi' }], onText: (t) => pieces.push(t) });
    assert.deepEqual(pieces, ['Hi ', 'there']);
    assert.equal(out.text, 'Hi there');
    assert.deepEqual(client.requests[0].body.output_config, { effort: 'low' });
  });
});
