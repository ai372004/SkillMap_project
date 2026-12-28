// The demo's bell, reports and AI check: the same answers as the server's
// notifications.routes.js and moderation.routes.js, over the demo's own data.
import { costOf, failureReason } from '../../server/src/ai/anthropic.js';
import { writeBatch } from '../../server/src/ai/levelTest.js';
import { DIFFICULTY_WEIGHTS, levelFromPercent } from '../../server/src/services/scoring.js';
import { topicScores, weakTopics } from '../../server/src/services/plan.js';
import { HttpError, badRequest, conflict, notFound } from '../../server/src/utils/httpError.js';
import { findTask, getTrack, getTrackContent, isTrack } from './content.js';
import { demoAi } from './ai.js';

const now = () => new Date().toISOString();
const REASONS = ['spam', 'rude', 'copied', 'other'];

/** Adds a notification, unless it is about the person's own action. */
export function notify(db, { userId, actorId, kind, text = '', ...about }) {
  if (!userId || userId === actorId) return;
  db.notifications.push({
    id: `n${(db.seq += 1).toString(36)}`,
    user: userId,
    actor: actorId,
    kind,
    text,
    readAt: null,
    createdAt: now(),
    ...about,
  });
}

/** A task that was reviewed or sent again: what the supervisor hasn't read about it goes. */
export function forgetSubmitted(db, submissionId) {
  db.notifications = db.notifications.filter(
    (n) => n.kind !== 'task_submitted' || n.submission !== submissionId || n.readAt
  );
}

// The questions of a finished attempt: kept with it when the AI wrote them, else from the bank.
const questionsOf = (r) =>
  r.source === 'ai' ? r.questions || [] : getTrackContent(r.track).levelTest.filter((q) => r.answers?.[q.id]);

/** The review of an attempt, as GET /me/level-results/:track/review sends it. */
export function reviewOf(result) {
  const order = ['easy', 'medium', 'hard'];
  return questionsOf(result)
    .map((q) => ({
      id: q.id,
      difficulty: q.difficulty,
      topic: q.topic ?? null,
      q: q.q,
      options: q.options,
      chosen: result.answers[q.id],
      correct: q.answer,
      isCorrect: result.answers[q.id] === q.answer,
      voided: !!result.voided?.includes(q.id),
      explain: q.explain,
    }))
    .sort((a, b) => order.indexOf(a.difficulty) - order.indexOf(b.difficulty));
}

// Takes a question answered "wrong" out of the score, as voidAnswer() does on the server.
function voidAnswer(result, questionId) {
  const target = reviewOf(result).find((q) => q.id === questionId);
  if (!target || target.isCorrect || target.voided) return null;
  const before = { percent: result.percent, level: result.level };
  result.voided = [...(result.voided || []), questionId];
  const counted = reviewOf(result).filter((q) => !q.voided);
  const right = counted.filter((q) => q.isCorrect);
  const points = (list) => list.reduce((sum, q) => sum + DIFFICULTY_WEIGHTS[q.difficulty], 0);
  const maxScore = points(counted);
  const percent = maxScore ? Math.round((points(right) / maxScore) * 100) : 0;
  const byDifficulty = {};
  for (const q of counted) {
    byDifficulty[q.difficulty] ??= { correct: 0, total: 0 };
    byDifficulty[q.difficulty].total += 1;
    if (q.isCorrect) byDifficulty[q.difficulty].correct += 1;
  }
  Object.assign(result, {
    correctCount: right.length,
    total: counted.length,
    weightedScore: points(right),
    maxScore,
    percent,
    level: levelFromPercent(percent),
    byDifficulty,
  });
  return { before, after: { percent, level: result.level } };
}

const openContent = (db) => {
  const groups = new Map();
  for (const r of db.contentReports.filter((x) => x.status === 'open')) {
    const key = `${r.post}|${r.comment ?? ''}`;
    groups.set(key, [...(groups.get(key) || []), r]);
  }
  return [...groups.values()];
};

export function addOversightRoutes({ route, paging, pageInfo, latestResult, levelOut, findPost, findComment }) {
  const page = (query, list) => {
    const pg = paging(query);
    return [list.slice(pg.skip, pg.skip + pg.pageSize), pageInfo(pg, list.length)];
  };
  const nameOf = (db, id) => db.users.find((u) => u.id === id)?.name ?? '?';

  // ---------- The bell ----------
  route(
    'GET',
    '/notifications',
    ({ db, user }) => {
      const mine = db.notifications.filter((n) => n.user === user.id);
      const items = [...mine]
        .reverse()
        .slice(0, 30)
        .map((n) => {
          const sub = db.submissions.find((s) => s.id === n.submission);
          const report = db.questionReports.find((r) => r.id === n.report);
          const result = report && db.levelResults.find((r) => r.id === report.result);
          const question = result && questionsOf(result).find((q) => q.id === report.question);
          const certificate = db.certificates.find((c) => c.code === n.certificate);
          const certified = certificate && getTrack(certificate.track).short;
          const post = db.posts.find((p) => p.id === n.post);
          const actor = db.users.find((u) => u.id === n.actor);
          return {
            id: n.id,
            kind: n.kind,
            actor: actor ? { id: actor.id, name: actor.name, role: actor.role } : null,
            postId: post?.id ?? null,
            commentId: n.comment ?? null,
            about:
              (sub && findTask(sub.taskId)?.title) ??
              question?.q ??
              certified ??
              getTrack(n.track)?.short ??
              post?.title ??
              n.text,
            taskId: sub?.taskId ?? null,
            status: sub?.status ?? null,
            track: result?.track ?? n.track ?? null,
            attempt: result?.id ?? null,
            certificate: certificate?.code ?? null,
            read: !!n.readAt,
            createdAt: n.createdAt,
          };
        });
      return { unread: mine.filter((n) => !n.readAt).length, items };
    },
    'user'
  );
  route(
    'POST',
    '/notifications/read',
    ({ db, user, body }) => {
      const mine = db.notifications.filter((n) => n.user === user.id);
      const newest = mine.findIndex((n) => n.id === body?.upTo);
      mine.slice(0, newest + 1).forEach((n) => (n.readAt ??= now()));
      return { unread: mine.filter((n) => !n.readAt).length };
    },
    'user'
  );

  // ---------- Wrong questions ----------
  route(
    'GET',
    '/me/level-results/:track/review',
    ({ db, user, params, query }) => {
      if (!isTrack(params.track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
      const latest = latestResult(db, user.id, params.track);
      if (!latest) return { result: null, latest: true, review: [], topics: [], reports: {} };
      const asked = (r) => r.id === query.get('attempt') && r.user === user.id && r.track === params.track;
      const result = db.levelResults.find(asked) ?? latest;
      const mine = db.questionReports.filter((r) => r.result === result.id);
      return {
        result: levelOut(result),
        latest: result === latest,
        review: reviewOf(result),
        topics: weakTopics(result.track, topicScores(reviewOf(result))),
        reports: Object.fromEntries(mine.map((r) => [r.question, { status: r.status, reply: r.reply }])),
      };
    },
    'user'
  );
  route(
    'POST',
    '/me/question-reports',
    ({ db, user, body }) => {
      const result = db.levelResults.find((r) => r.id === body?.resultId && r.user === user.id);
      if (!result || !questionsOf(result).some((q) => q.id === body.questionId)) {
        throw notFound('UNKNOWN_QUESTION', 'Question not found in this attempt');
      }
      if (db.questionReports.some((r) => r.result === result.id && r.question === body.questionId)) {
        throw conflict('ALREADY_REPORTED', 'You already reported this question');
      }
      const report = {
        id: `r${(db.seq += 1).toString(36)}`,
        user: user.id,
        result: result.id,
        question: body.questionId,
        note: String(body.note ?? '')
          .trim()
          .slice(0, 500),
        status: 'open',
        reply: '',
        createdAt: now(),
      };
      db.questionReports.push(report);
      return [201, { report: { id: report.id, questionId: report.question, status: 'open', reply: '' } }];
    },
    'user'
  );
  route(
    'GET',
    '/admin/open-reports',
    ({ db }) => ({
      questions: db.questionReports.filter((r) => r.status === 'open').length,
      content: openContent(db).length,
    }),
    'admin'
  );
  route(
    'GET',
    '/admin/question-reports',
    ({ db, query }) => {
      const [list, info] = page(
        query,
        db.questionReports.filter((r) => r.status === (query.get('status') || 'open')).reverse()
      );
      const reports = list.map((r) => {
        const result = db.levelResults.find((x) => x.id === r.result);
        const q = questionsOf(result).find((x) => x.id === r.question);
        return {
          id: r.id,
          note: r.note,
          status: r.status,
          reply: r.reply,
          student: nameOf(db, r.user),
          source: result.source === 'ai' ? 'ai' : 'bank',
          chosen: result.answers[r.question],
          question: { ...q, track: result.track },
          createdAt: r.createdAt,
        };
      });
      return { reports, ...info };
    },
    'admin'
  );
  route(
    'PATCH',
    '/admin/question-reports/:id',
    ({ db, user, params, body }) => {
      const report = db.questionReports.find((r) => r.id === params.id);
      if (!report) throw notFound('UNKNOWN_REPORT', 'Report not found');
      if (report.status !== 'open') throw conflict('ALREADY_REVIEWED', 'This report was already reviewed');
      report.status = body?.accepted ? 'accepted' : 'rejected';
      report.reply = String(body?.reply ?? '')
        .trim()
        .slice(0, 500);
      const result = db.levelResults.find((r) => r.id === report.result);
      const change = body?.accepted ? voidAnswer(result, report.question) : null;
      notify(db, { userId: report.user, actorId: user.id, kind: `report_${report.status}`, report: report.id });
      return { report: { id: report.id, status: report.status, reply: report.reply, change } };
    },
    'admin'
  );
  route(
    'GET',
    '/admin/ai-questions',
    ({ db, query }) => {
      const track = query.get('track');
      const all = db.levelResults
        .filter((r) => r.source === 'ai' && (!isTrack(track) || r.track === track))
        .reverse()
        .flatMap((r) => reviewOf(r).map(({ correct, ...q }) => ({ ...q, track: r.track, answer: correct })));
      const [questions, info] = page(query, all);
      return { questions, ...info };
    },
    'admin'
  );

  // ---------- Reported content ----------
  const report = (db, user, owner, body, target) => {
    if (owner === user.id) throw badRequest('OWN_CONTENT', 'You can edit or delete your own');
    if (!REASONS.includes(body?.reason)) throw badRequest('VALIDATION', 'Invalid reason', { fields: ['reason'] });
    // One report per person; reporting again opens it again, because the content may have changed.
    const same = (r) =>
      r.user === user.id && r.post === target.post && (r.comment ?? null) === (target.comment ?? null);
    db.contentReports = db.contentReports.filter((r) => !same(r));
    db.contentReports.push({
      user: user.id,
      ...target,
      reason: body.reason,
      note: String(body.note ?? '')
        .trim()
        .slice(0, 500),
      status: 'open',
      createdAt: now(),
    });
    return [201, { ok: true }];
  };
  route(
    'POST',
    '/community/posts/:id/report',
    ({ db, user, params, body }) => {
      const post = findPost(db, params.id);
      return report(db, user, post.user, body, { post: post.id, comment: null });
    },
    'user'
  );
  route(
    'POST',
    '/community/comments/:id/report',
    ({ db, user, params, body }) => {
      const comment = findComment(db, params.id);
      return report(db, user, comment.user, body, { post: comment.post, comment: comment.id });
    },
    'user'
  );
  route(
    'GET',
    '/admin/content-reports',
    ({ db, query }) => {
      const [groups, info] = page(
        query,
        openContent(db).sort((a, b) => b.length - a.length)
      );
      const items = groups.map((list) => {
        const post = db.posts.find((p) => p.id === list[0].post);
        const comment = db.comments.find((c) => c.id === list[0].comment);
        return {
          postId: post.id,
          commentId: comment?.id ?? null,
          title: post.title,
          body: (comment?.body ?? post.body).slice(0, 600),
          author: nameOf(db, (comment ?? post).user),
          count: list.length,
          reports: list.map(({ reason, note }) => ({ reason, note })),
          newest: list.at(-1).createdAt,
        };
      });
      return { items, ...info };
    },
    'admin'
  );
  route(
    'POST',
    '/admin/content-reports/keep',
    ({ db, body }) => {
      for (const r of db.contentReports) {
        if (r.post === body?.postId && (r.comment ?? null) === (body?.commentId ?? null)) r.status = 'kept';
      }
      return { ok: true };
    },
    'admin'
  );

  // ---------- Does the AI work? ----------
  route(
    'POST',
    '/admin/ai-check',
    async ({ body }) => {
      const ai = demoAi();
      if (!ai) throw new HttpError(503, 'AI_DISABLED', 'The AI is not set up');
      const track = isTrack(body?.track) ? body.track : 'frontend';
      const size = { inputTokens: 0, outputTokens: 0 };
      const start = Date.now();
      try {
        const questions = await writeBatch(ai, {
          track: getTrack(track),
          content: getTrackContent(track),
          difficulty: 'medium',
          count: 5,
          kind: 'check',
          onUsage: (call) => {
            size.inputTokens += call.inputTokens;
            size.outputTokens += call.outputTokens;
          },
        });
        const cost = costOf(ai.model, size.inputTokens, size.outputTokens);
        return { ok: true, model: ai.model, ms: Date.now() - start, ...size, cost, questions };
      } catch (err) {
        console.warn('AI check failed', err);
        return { ok: false, model: ai.model, ms: Date.now() - start, reason: failureReason(err) };
      }
    },
    'admin'
  );
}
