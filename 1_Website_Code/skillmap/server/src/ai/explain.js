// "Explain your code" with the AI: writes the questions about a student's code
// and marks the answers. Shared by the server and the offline demo.
import { askChecked } from './anthropic.js';
import { CODE_EXAMINER, EXPLAIN_SCHEMA, MARKS_SCHEMA, checkExplainQuestions, checkMarks, explainPrompt, marksPrompt } from './prompts.js';

/** Three questions about places in `files`: [{ file, line, code, question, expected }]. */
export function writeExplainQuestions(ai, { task, files, lang, source }) {
  const request = {
    system: CODE_EXAMINER,
    prompt: explainPrompt({ task, files, lang, source }),
    schema: EXPLAIN_SCHEMA,
    effort: 'medium',
    kind: 'explain',
  };
  return askChecked(ai, request, (json) => checkExplainQuestions(json, files));
}

/** Marks a set of questions, each with its `answer`: { marks: [{ result, comment }], score, summary }. */
export function markAnswers(ai, { task, questions, lang }) {
  const request = {
    system: CODE_EXAMINER,
    prompt: marksPrompt({ task, questions, lang }),
    schema: MARKS_SCHEMA,
    effort: 'medium',
    kind: 'explain',
  };
  return askChecked(ai, request, (json) => checkMarks(json, questions));
}
