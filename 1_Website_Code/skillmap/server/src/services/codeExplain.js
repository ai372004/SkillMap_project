// "Explain your code": the AI asks three short questions about places in the
// code a student sent, then marks the answers. The score sits next to the
// review's score, so the supervisor sees whether the student understands the
// work, whoever or whatever helped with it.
import * as explanations from '../db/explanations.js';
import * as submissions from '../db/submissions.js';
import { findTask } from '../content/index.js';
import { markAnswers, writeExplainQuestions } from '../ai/explain.js';
import { withAi } from './ai.js';
import { badRequest, conflict } from '../utils/httpError.js';

/** The longest answer, in characters. */
export const MAX_ANSWER = 1000;

// A button pressed twice waits for the same job.
const running = new Map();
function once(key, job) {
  if (!running.has(key)) running.set(key, job().finally(() => running.delete(key)));
  return running.get(key);
}

/**
 * Writes a set of questions about the submission's code and resolves with the
 * submission. A set that still waits for answers is returned as it is, so
 * nobody can ask again and again until the questions are easy.
 */
export async function askAboutCode(submission, lang) {
  const { id, user: userId, codeVersion, explanation } = submission;
  if (explanation && !explanation.answeredAt) return submission;
  if (!submission.files.length) throw badRequest('NO_CODE', 'Send your code files to get questions about them');
  return once(`ask ${id} ${codeVersion}`, async () => {
    const written = await withAi(userId, 'explain', async (ai) => {
      const files = await submissions.filesOf(id);
      const questions = await writeExplainQuestions(ai, { task: findTask(submission.taskId), files, lang, source: submission.codeSource });
      return { questions, lang, model: ai.model };
    });
    if (!(await explanations.saveQuestions(id, codeVersion, written))) {
      throw conflict('SUBMISSION_CHANGED', 'The code changed while the questions were being written');
    }
    return submissions.findForUser(id, userId);
  });
}

/**
 * Marks the answers to a set of questions (`explanationId`), once, and
 * resolves with the submission. An answer can be left empty, but not all.
 */
export async function answerAboutCode(submission, explanationId, answers) {
  const { id, user: userId, explanation } = submission;
  const gone = () => conflict('EXPLAIN_CHANGED', 'These questions were already answered or replaced');
  if (!explanation || explanation.answeredAt || explanation.id !== explanationId) throw gone();
  const given = explanation.questions.map((_, i) => (typeof answers?.[i] === 'string' ? answers[i].trim().slice(0, MAX_ANSWER) : ''));
  if (!given.some(Boolean)) throw badRequest('EXPLAIN_EMPTY', 'Answer at least one question');

  const answeredAt = new Date();
  return once(`mark ${explanationId}`, async () => {
    const questions = (await explanations.questionsToMark(explanationId)).map((q, i) => ({ ...q, answer: given[i] }));
    if (!questions.length) throw gone();
    // Not counted against the day: every set of questions is marked only once.
    const marked = await withAi(userId, 'explain', (ai) => markAnswers(ai, { task: findTask(submission.taskId), questions, lang: explanation.lang }), {
      counted: false,
    });
    if (!(await explanations.saveMarks(explanationId, { ...marked, answers: given, answeredAt }))) throw gone();
    return submissions.findForUser(id, userId);
  });
}
