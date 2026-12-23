// The platform content (tracks, questions, tasks, plans, resources) held in
// memory, and safe public versions of it.
//
// On start-up the server loads the content from the database and calls
// useContent() (see src/db/content.js). Until then, and in unit tests, it holds
// the same content read from the JSON files the database is seeded from.
import { readContentFiles } from './files.js';

// These are live bindings: modules that import them always see the content
// passed to the latest useContent() call.
export let TRACKS = [];
export let TRACK_IDS = [];
export let TRACK_QUIZ = { info: { ar: '', en: '' }, questions: [] };
let trackContent = {};

/** Replaces the content in memory. `byTrack` maps a track id to its test, tasks, plans and resources. */
export function useContent({ tracks, quiz, byTrack }) {
  TRACKS = tracks;
  TRACK_IDS = tracks.map((t) => t.id);
  TRACK_QUIZ = quiz;
  trackContent = byTrack;
}

useContent(readContentFiles());

export const isTrack = (id) => TRACK_IDS.includes(id);

export function getTrack(id) {
  return TRACKS.find((t) => t.id === id) || null;
}

export function getTrackContent(id) {
  return trackContent[id] || null;
}

export function findTask(taskId) {
  for (const id of TRACK_IDS) {
    const task = trackContent[id].tasks.find((t) => t.id === taskId);
    if (task) return { ...task, track: id };
  }
  return null;
}

/** Every plan step of a track, in the order of the levels: [{ level, step }]. */
export function planSteps(trackId) {
  const plans = getTrackContent(trackId)?.plans || {};
  return Object.entries(plans).flatMap(([level, plan]) => plan.steps.map((step) => ({ level, step })));
}

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Track quiz without the points, with options shuffled so the
// tracks don't always appear in the same position.
export function publicTrackQuiz() {
  return {
    info: TRACK_QUIZ.info,
    questions: TRACK_QUIZ.questions.map((q) => ({
      id: q.id,
      q: q.q,
      options: shuffle(q.options.map(({ id, text }) => ({ id, text }))),
    })),
  };
}

// A plan step with its check question, without the right answer.
export function publicStep(step) {
  if (!step.check) return step;
  return { ...step, check: { q: step.check.q, options: shuffle(step.check.options) } };
}

// Level test questions without the correct answers or explanations
// (the questions drawn for this attempt; the whole bank if none are given).
export function publicLevelTest(trackId, questions) {
  const content = getTrackContent(trackId);
  if (!content) return null;
  return (questions ?? content.levelTest).map((q) => ({
    id: q.id,
    difficulty: q.difficulty,
    q: q.q,
    options: shuffle(q.options),
  }));
}
