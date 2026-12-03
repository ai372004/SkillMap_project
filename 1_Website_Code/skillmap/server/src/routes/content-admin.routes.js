// The supervisor edits each track's content from the dashboard: level test
// questions, tasks, plan steps and learning resources. Everything sent is
// checked here; the database rules (keys and constraints) check it again.
import { Router } from 'express';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import * as contentAdmin from '../db/contentAdmin.js';
import { getTrack, getTrackContent, isTrack } from '../content/index.js';
import { badRequest, notFound } from '../utils/httpError.js';

const router = Router();
router.use(requireAuth, requireAdmin);

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const LEVEL_IDS = ['beginner', 'intermediate', 'advanced'];
const OPTION_KEYS = ['a', 'b', 'c', 'd'];
const RESOURCE_TYPES = ['docs', 'course', 'video', 'article', 'roadmap'];

function trackOf(req) {
  if (!isTrack(req.params.track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
  return req.params.track;
}

// Both languages are required: every text in the content is shown in Arabic and English.
function bilingual(value, field, max, fields) {
  const ar = String(value?.ar ?? '').trim();
  const en = String(value?.en ?? '').trim();
  if (!ar || ar.length > max) fields.push(`${field}.ar`);
  if (!en || en.length > max) fields.push(`${field}.en`);
  return { ar, en };
}

function check(fields) {
  if (fields.length) throw badRequest('VALIDATION', 'Please fill in every field in both languages', { fields });
}

function readQuestion(body) {
  const fields = [];
  const difficulty = DIFFICULTIES.includes(body?.difficulty) ? body.difficulty : (fields.push('difficulty'), null);
  const q = bilingual(body?.q, 'q', 500, fields);
  const given = Array.isArray(body?.options) ? body.options : [];
  const options = OPTION_KEYS.map((key, i) => ({ id: key, text: bilingual(given[i]?.text, `options.${key}`, 300, fields) }));
  const answer = OPTION_KEYS.includes(body?.answer) ? body.answer : (fields.push('answer'), null);
  const explain = bilingual(body?.explain, 'explain', 500, fields);
  check(fields);
  return { difficulty, q, options, answer, explain };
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

function readResources(body) {
  const list = Array.isArray(body?.resources) ? body.resources : null;
  if (!list || list.length > 30) throw badRequest('VALIDATION', 'Send between 0 and 30 resources', { fields: ['resources'] });
  const fields = [];
  const out = list.map((r, i) => {
    const title = String(r?.title ?? '').trim();
    const url = String(r?.url ?? '').trim();
    if (!title || title.length > 200) fields.push(`resources.${i}.title`);
    if (!isHttpUrl(url) || url.length > 500) fields.push(`resources.${i}.url`);
    if (!['ar', 'en'].includes(r?.lang)) fields.push(`resources.${i}.lang`);
    if (!RESOURCE_TYPES.includes(r?.type)) fields.push(`resources.${i}.type`);
    return { title, url, lang: r?.lang, type: r?.type };
  });
  check(fields);
  return out;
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
  const id = await contentAdmin.saveQuestion(track, null, readQuestion(req.body));
  res.status(201).json({ id, ...(await trackEditor(track)) });
});

router.put('/content/:track/questions/:id', async (req, res) => {
  const track = trackOf(req);
  const id = await contentAdmin.saveQuestion(track, req.params.id, readQuestion(req.body));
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
  const fields = [];
  const step = { title: bilingual(req.body?.title, 'title', 200, fields), details: bilingual(req.body?.details, 'details', 1000, fields) };
  check(fields);
  await contentAdmin.saveStep(track, req.params.level, req.params.stepId, step);
  res.json(await trackEditor(track));
});

router.put('/content/:track/resources', async (req, res) => {
  const track = trackOf(req);
  await contentAdmin.saveResources(track, readResources(req.body));
  res.json(await trackEditor(track));
});

export default router;
