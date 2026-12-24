// The supervisor edits each track's content from the dashboard: level test
// questions, tasks, plan steps (with their lessons and check questions) and
// learning resources. Everything sent is checked here; the database rules
// (keys and constraints) check it again.
import { Router } from 'express';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import * as contentAdmin from '../db/contentAdmin.js';
import { getTrack, getTrackContent, isTrack, planSteps } from '../content/index.js';
import { badRequest, notFound } from '../utils/httpError.js';
import { readText } from '../utils/text.js';

const router = Router();
router.use(requireAuth, requireAdmin);

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const LEVEL_IDS = ['beginner', 'intermediate', 'advanced'];
const OPTION_KEYS = ['a', 'b', 'c', 'd'];
const RESOURCE_TYPES = ['docs', 'course', 'video', 'article', 'roadmap'];
const MAX_LESSONS = 8;
const MAX_HOURS = 200;

function trackOf(req) {
  if (!isTrack(req.params.track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
  return req.params.track;
}

// Both languages are required: every text in the content is shown in Arabic and English.
function bilingual(value, field, max, fields) {
  const ar = readText(value?.ar);
  const en = readText(value?.en);
  if (!ar || ar.length > max) fields.push(`${field}.ar`);
  if (!en || en.length > max) fields.push(`${field}.en`);
  return { ar, en };
}

function check(fields) {
  if (fields.length) throw badRequest('VALIDATION', 'Please fill in every field in both languages', { fields });
}

// A question with four options, the right one and its explanation. `prefix`
// goes before the names of the fields that need correcting.
function readChoices(body, fields, prefix = '') {
  const q = bilingual(body?.q, `${prefix}q`, 500, fields);
  const given = Array.isArray(body?.options) ? body.options : [];
  const options = OPTION_KEYS.map((key, i) => ({ id: key, text: bilingual(given[i]?.text, `${prefix}options.${key}`, 300, fields) }));
  const answer = OPTION_KEYS.includes(body?.answer) ? body.answer : (fields.push(`${prefix}answer`), null);
  const explain = bilingual(body?.explain, `${prefix}explain`, 500, fields);
  return { q, options, answer, explain };
}

// The plan step a question belongs to: one of the track's own steps, or none.
function readTopic(topic, track, fields) {
  if (!topic) return null;
  const known = planSteps(track).some(({ level, step }) => level === topic.level && step.id === topic.step);
  if (!known) fields.push('topic');
  return { level: topic.level, step: topic.step };
}

function readQuestion(body, track) {
  const fields = [];
  const difficulty = DIFFICULTIES.includes(body?.difficulty) ? body.difficulty : (fields.push('difficulty'), null);
  const question = { difficulty, topic: readTopic(body?.topic, track, fields), ...readChoices(body, fields) };
  check(fields);
  return question;
}

function readTask(body) {
  const fields = [];
  const level = LEVEL_IDS.includes(body?.level) ? body.level : (fields.push('level'), null);
  const task = {
    level,
    title: bilingual(body?.title, 'title', 200, fields),
    description: bilingual(body?.description, 'description', 1500, fields),
    deliverable: bilingual(body?.deliverable, 'deliverable', 300, fields),
  };
  check(fields);
  return task;
}

const isHttpUrl = (value) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

// A list of links (resources, or the lessons of a step), in the order given.
function readLinks(value, name, max, fields) {
  const list = Array.isArray(value) ? value : null;
  if (!list || list.length > max) throw badRequest('VALIDATION', `Send between 0 and ${max} ${name}`, { fields: [name] });
  return list.map((r, i) => {
    const title = readText(r?.title);
    const url = readText(r?.url);
    if (!title || title.length > 200) fields.push(`${name}.${i}.title`);
    if (!isHttpUrl(url) || url.length > 500) fields.push(`${name}.${i}.url`);
    if (!['ar', 'en'].includes(r?.lang)) fields.push(`${name}.${i}.lang`);
    if (!RESOURCE_TYPES.includes(r?.type)) fields.push(`${name}.${i}.type`);
    return { title, url, lang: r?.lang, type: r?.type };
  });
}

function readResources(body) {
  const fields = [];
  const list = readLinks(body?.resources, 'resources', 30, fields);
  check(fields);
  return list;
}

function readStep(body) {
  const fields = [];
  const hours = typeof body?.hours === 'object' ? NaN : Number(body?.hours ?? 0); // the form sends it as text
  if (!Number.isInteger(hours) || hours < 0 || hours > MAX_HOURS) fields.push('hours');
  const step = {
    hours,
    title: bilingual(body?.title, 'title', 200, fields),
    details: bilingual(body?.details, 'details', 1000, fields),
    lessons: readLinks(body?.lessons, 'lessons', MAX_LESSONS, fields),
    check: body?.check ? readChoices(body.check, fields, 'check.') : null,
  };
  check(fields);
  return step;
}

// Everything the editor shows for one track, answers included (admins only).
async function trackEditor(track) {
  const content = getTrackContent(track);
  // The content's own `track` field is its id; the editor needs the full track (name, colour).
  return { ...content, track: getTrack(track), ...(await contentAdmin.usage(track)), resourceTypes: RESOURCE_TYPES };
}

router.get('/content/:track', async (req, res) => {
  res.json(await trackEditor(trackOf(req)));
});

router.post('/content/:track/questions', async (req, res) => {
  const track = trackOf(req);
  const id = await contentAdmin.saveQuestion(track, null, readQuestion(req.body, track));
  res.status(201).json({ id, ...(await trackEditor(track)) });
});

router.put('/content/:track/questions/:id', async (req, res) => {
  const track = trackOf(req);
  const id = await contentAdmin.saveQuestion(track, req.params.id, readQuestion(req.body, track));
  res.json({ id, ...(await trackEditor(track)) });
});

router.delete('/content/:track/questions/:id', async (req, res) => {
  const track = trackOf(req);
  await contentAdmin.deleteQuestion(req.params.id);
  res.json(await trackEditor(track));
});

router.post('/content/:track/tasks', async (req, res) => {
  const track = trackOf(req);
  const id = await contentAdmin.saveTask(track, null, readTask(req.body));
  res.status(201).json({ id, ...(await trackEditor(track)) });
});

router.put('/content/:track/tasks/:id', async (req, res) => {
  const track = trackOf(req);
  const id = await contentAdmin.saveTask(track, req.params.id, readTask(req.body));
  res.json({ id, ...(await trackEditor(track)) });
});

router.delete('/content/:track/tasks/:id', async (req, res) => {
  const track = trackOf(req);
  await contentAdmin.deleteTask(req.params.id);
  res.json(await trackEditor(track));
});

router.put('/content/:track/plans/:level/steps/:stepId', async (req, res) => {
  const track = trackOf(req);
  if (!LEVEL_IDS.includes(req.params.level)) throw notFound('UNKNOWN_LEVEL', 'Unknown level');
  await contentAdmin.saveStep(track, req.params.level, req.params.stepId, readStep(req.body));
  res.json(await trackEditor(track));
});

router.put('/content/:track/resources', async (req, res) => {
  const track = trackOf(req);
  await contentAdmin.saveResources(track, readResources(req.body));
  res.json(await trackEditor(track));
});

export default router;
