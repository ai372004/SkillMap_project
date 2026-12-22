// The AI review of a task's code: the files the student uploaded, or the main
// code files of the GitHub repository they linked to. One review per version
// of the code, and one request for it however often the button is pressed.
import * as aiData from '../db/ai.js';
import * as submissions from '../db/submissions.js';
import { findTask } from '../content/index.js';
import { CODE_REVIEWER, REVIEW_SCHEMA, checkReview, reviewPrompt } from '../ai/prompts.js';
import { AI_LIMITS, getAi } from './ai.js';
import { parseGithubUrl, readGithubCode } from './github.js';
import { HttpError, badRequest, conflict } from '../utils/httpError.js';

const running = new Map(); // submission id -> { version, promise } of the review being written
const changed = () => conflict('SUBMISSION_CHANGED', 'The code changed while it was being reviewed');

// Replaced in the tests, so they don't call GitHub.
let readRepository = (link) => readGithubCode(link, { token: process.env.GITHUB_TOKEN });
export function setRepositoryReader(fn) {
  readRepository = fn;
}

async function review(submission, lang, job) {
  const { user: userId, id } = submission;
  const ai = getAi();
  if (!ai) throw new HttpError(503, 'AI_DISABLED', 'The AI review is not set up on this server');
  const quota = await aiData.useQuota(userId, 'review', AI_LIMITS.review);
  if (!quota.allowed) throw new HttpError(429, 'AI_LIMIT', 'You reached today’s limit of AI reviews', { limit: AI_LIMITS.review });

  let checked;
  try {
    let files = await submissions.filesOf(id);
    if (!files.length) {
      files = await readRepository(submission.link);
      if (!(await submissions.saveGithubCode(id, job.version, files))) throw changed();
      job.version += 1;
      submission = await submissions.findForUser(id, userId);
    }
    const json = await ai.json({
      system: CODE_REVIEWER,
      prompt: reviewPrompt({ task: findTask(submission.taskId), files, notes: submission.notes, lang, source: submission.codeSource }),
      schema: REVIEW_SCHEMA,
      effort: 'medium',
      kind: 'review',
    });
    checked = checkReview(json);
  } catch (err) {
    await aiData.refundQuota(userId, 'review');
    if (err instanceof HttpError) throw err;
    console.error(`AI review failed: ${err.message}`);
    throw new HttpError(502, 'AI_ERROR', 'The AI review failed; try again in a moment');
  }
  if (!(await aiData.saveReview(id, job.version, { ...checked, lang, model: ai.model }))) throw changed();
  return submissions.findForUser(id, userId);
}

/** Reviews a student's submission and resolves with it, review included. */
export async function reviewSubmission(submission, lang) {
  if (submission.review) return submission;
  if (!submission.files.length && !parseGithubUrl(submission.link)) {
    throw badRequest('NO_CODE', 'Add your code files or a GitHub link to get an AI review');
  }
  // A review of older code is left to end by itself; the new code gets its own.
  const current = running.get(submission.id);
  if (current && current.version >= submission.codeVersion) return current.promise;
  const job = { version: submission.codeVersion };
  job.promise = review(submission, lang, job).finally(() => {
    if (running.get(submission.id) === job) running.delete(submission.id);
  });
  running.set(submission.id, job);
  return job.promise;
}
