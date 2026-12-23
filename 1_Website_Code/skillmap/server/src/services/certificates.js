// Gives a student the certificate of a level once their work has earned it:
// every step of the level's plan is ticked and every task of the level is
// approved (the rule itself is certificateStatus in plan.js, shared with the
// demo). Called after a tick, after an approval, and when the student opens
// their plan or their certificates.
import * as certificates from '../db/certificates.js';
import * as planProgress from '../db/planProgress.js';
import * as submissions from '../db/submissions.js';
import { getTrackContent } from '../content/index.js';
import { newCertificateCode } from './certificateCode.js';
import { certificateStatus } from './plan.js';

/** How far a student is from the certificate of a level (see certificateStatus). */
export async function certificateProgress(userId, track, level) {
  const { plans, tasks } = getTrackContent(track);
  const [done, approved] = await Promise.all([
    planProgress.doneSteps(userId, track, level),
    submissions.approvedTasks(userId, track, level),
  ]);
  return certificateStatus({ plan: plans[level], done, tasks, level, submissions: approved });
}

/** The student's certificate for a level, given now if it is due; null if it isn't earned yet. */
export async function awardCertificate(userId, track, level) {
  const held = await certificates.find(userId, track, level);
  if (held && !held.withdrawn) return held;

  const { earned, lastApproval } = await certificateProgress(userId, track, level);
  if (!earned) return null;
  const lastStep = await planProgress.lastDoneAt(userId, track, level);
  const completedAt = new Date(Math.max(lastStep?.getTime() ?? 0, lastApproval?.getTime() ?? 0));
  return certificates.give({ code: newCertificateCode(), userId, track, level, completedAt });
}
