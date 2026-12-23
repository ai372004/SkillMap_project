// The demo's certificates: the same rule and answers as the server's
// services/certificates.js and certificates.routes.js, over the demo's own data.
import { newCertificateCode, readCertificateCode } from '../../server/src/services/certificateCode.js';
import { certificateStatus } from '../../server/src/services/plan.js';
import { badRequest, notFound } from '../../server/src/utils/httpError.js';
import { findTask, getTrack, getTrackContent } from './content.js';
import { notify } from './oversight.js';

const unknown = () => notFound('UNKNOWN_CERTIFICATE', 'There is no certificate with this number');
const out = ({ user: _user, ...certificate }) => certificate;
const withTrack = (certificate) => ({ ...certificate, track: getTrack(certificate.track) });
const find = (db, userId, track, level) =>
  db.certificates.find((c) => c.user === userId && c.track === track && c.level === level);

/** A student's certificates, newest first. */
export const certificatesOf = (db, userId) =>
  db.certificates
    .filter((c) => c.user === userId)
    .sort((a, b) => (a.completedAt < b.completedAt ? 1 : -1))
    .map(out);

function progressOf(db, user, track, level) {
  const { plans, tasks } = getTrackContent(track);
  const prefix = `${track}:${level}:`;
  return certificateStatus({
    plan: plans[level],
    done: (user.planDone || []).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)),
    tasks,
    level,
    submissions: db.submissions.filter((s) => s.user === user.id && s.track === track),
  });
}

/** The student's certificate for a level, given now if it is due; null if it isn't earned yet. */
export function awardCertificate(db, user, track, level) {
  const held = find(db, user.id, track, level);
  if (held && !held.withdrawn) return out(held);
  if (!progressOf(db, user, track, level).earned) return null;
  const completedAt = new Date().toISOString();
  const certificate = held ?? { code: newCertificateCode(), user: user.id, track, level, completedAt, showWork: false };
  certificate.withdrawn = false;
  if (!held) db.certificates.push(certificate);
  notify(db, { userId: user.id, actorId: null, kind: 'certificate', certificate: certificate.code });
  return out(certificate);
}

/** After the supervisor's decision on a task: gives the certificate of its level, or withdraws it. */
export function certificateAfterReview(db, submission) {
  const { user: userId, track, level, status } = submission;
  if (status === 'approved') {
    const student = db.users.find((u) => u.id === userId);
    if (student) awardCertificate(db, student, track, level);
    return;
  }
  const held = find(db, userId, track, level);
  if (held) held.withdrawn = true;
}

export function addCertificateRoutes({ route, latestLevels }) {
  route('GET', '/certificates/:code', ({ db, params }) => {
    const code = readCertificateCode(params.code);
    const certificate = db.certificates.find((c) => c.code === code);
    if (!certificate) throw unknown();
    if (certificate.withdrawn) return { certificate: { code, valid: false } };
    const { user, track, level, completedAt, showWork } = certificate;
    const { name } = db.users.find((u) => u.id === user);
    const projects = showWork
      ? db.submissions
          .filter((s) => s.user === user && s.track === track && s.level === level && s.status === 'approved')
          .sort((a, b) => (a.taskId < b.taskId ? -1 : 1))
          .map((s) => ({ title: findTask(s.taskId).title, link: s.link || null }))
      : null;
    return { certificate: withTrack({ code, valid: true, name, track, level, completedAt, projects }) };
  });

  route(
    'GET',
    '/me/certificates',
    ({ db, user }) => {
      const track = user.chosenTrack;
      const current = track && latestLevels(db, user.id)[track];
      let next = null;
      if (!current) next = { needs: track ? 'level' : 'track' };
      else if (!awardCertificate(db, user, track, current.level)) {
        const { stepsDone, stepsTotal, tasksApproved, tasksTotal } = progressOf(db, user, track, current.level);
        next = { track: getTrack(track), level: current.level, stepsDone, stepsTotal, tasksApproved, tasksTotal };
      }
      return { name: user.name, certificates: certificatesOf(db, user.id).map(withTrack), next };
    },
    'user'
  );

  route(
    'PATCH',
    '/me/certificates/:code',
    ({ db, user, params, body }) => {
      if (typeof body?.showWork !== 'boolean') throw badRequest('VALIDATION', 'showWork must be true or false');
      const certificate = db.certificates.find((c) => c.code === params.code && c.user === user.id);
      if (!certificate) throw unknown();
      certificate.showWork = body.showWork;
      return { certificate: withTrack(out(certificate)) };
    },
    'user'
  );
}
