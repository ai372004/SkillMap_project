// Queries for the supervisor's dashboard: statistics, the student list and the export.
import { query } from './pool.js';
import { toUser } from './users.js';

const USER_COLUMNS = `u.id, u.name, u.email, u.role, u.university, u.academic_year, u.recommended_track,
  u.chosen_track, u.token_version, u.must_change_password, u.reset_requested_at, u.last_seen_at, u.created_at, u.updated_at`;

// A student "has gone quiet" when they haven't used the platform for a week
// and have no approved task yet (finished students are not chased).
const QUIET = `(
  NOT EXISTS (SELECT 1 FROM submissions s WHERE s.user_id = u.id AND s.status = 'approved')
  AND COALESCE(u.last_seen_at, u.created_at) < now() - interval '7 days'
)`;

const countsBy = (rows, key) => Object.fromEntries(rows.map((r) => [r[key], r.n]));

/** Everything the overview tab shows, in a handful of queries. */
export async function overview() {
  const [students, recommended, chosen, levels, statuses, attempts, topics] = await Promise.all([
    // How many students reached each station of the journey, to show where they stop.
    query(`
      SELECT count(*)::int AS registered,
             count(*) FILTER (WHERE u.created_at >= now() - interval '7 days')::int AS new_this_week,
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM track_results r WHERE r.user_id = u.id))::int AS track_quiz,
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM level_results r WHERE r.user_id = u.id))::int AS level_test,
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM submissions s WHERE s.user_id = u.id))::int AS submitted,
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM submissions s
                                           WHERE s.user_id = u.id AND s.status = 'approved'))::int AS approved,
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM certificates c
                                           WHERE c.user_id = u.id AND c.revoked_at IS NULL))::int AS certified,
             count(*) FILTER (WHERE ${QUIET})::int AS quiet,
             count(*) FILTER (WHERE u.reset_requested_at IS NOT NULL)::int AS reset_requests
      FROM users u WHERE u.role = 'student'`),
    query(`SELECT recommended_track AS track, count(*)::int AS n FROM users
           WHERE role = 'student' AND recommended_track IS NOT NULL GROUP BY recommended_track`),
    query(`SELECT chosen_track AS track, count(*)::int AS n FROM users
           WHERE role = 'student' AND chosen_track IS NOT NULL GROUP BY chosen_track`),
    // Each student's latest level in each track.
    query(`SELECT l.track_id AS track, l.level, count(*)::int AS n
           FROM latest_level_results l JOIN users u ON u.id = l.user_id AND u.role = 'student'
           GROUP BY l.track_id, l.level`),
    query('SELECT status, count(*)::int AS n FROM submissions GROUP BY status'),
    query(`SELECT (SELECT count(*)::int FROM track_results) AS track_quizzes,
                  (SELECT count(*)::int FROM level_results) AS level_tests`),
    // All the answers of the level tests, by the plan step their question belongs to.
    query(`SELECT a.track_id AS track, a.topic_level AS level, a.topic_step AS step,
                  count(*) FILTER (WHERE NOT a.is_correct)::int AS wrong, count(*)::int AS total
           FROM level_test_answers a
           JOIN level_results r ON r.id = a.result_id
           JOIN users u ON u.id = r.user_id AND u.role = 'student'
           WHERE a.topic_step IS NOT NULL
           GROUP BY a.track_id, a.topic_level, a.topic_step`),
  ]);
  return {
    students: students.rows[0],
    recommended: countsBy(recommended.rows, 'track'),
    chosen: countsBy(chosen.rows, 'track'),
    levels: levels.rows,
    statuses: countsBy(statuses.rows, 'status'),
    trackQuizzes: attempts.rows[0].track_quizzes,
    levelTests: attempts.rows[0].level_tests,
    topics: topics.rows,
  };
}

// Search text is matched as it is: % and _ have no special meaning.
const likePattern = (text) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * One page of students, newest first, with their level in their chosen track
 * and how many tasks they submitted and got approved.
 */
export async function students({ search, track, quiet, resetRequested, limit, offset }) {
  const where = ["u.role = 'student'"];
  const params = [];
  if (search) {
    params.push(likePattern(search));
    where.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }
  if (track) {
    params.push(track);
    where.push(`u.chosen_track = $${params.length}`);
  }
  if (quiet) where.push(QUIET);
  if (resetRequested) where.push('u.reset_requested_at IS NOT NULL');
  const filter = `WHERE ${where.join(' AND ')}`;

  const [page, count] = await Promise.all([
    query(
      `SELECT ${USER_COLUMNS}, lr.level, lr.percent AS level_percent,
              COALESCE(sc.total, 0) AS submissions, COALESCE(sc.approved, 0) AS approved
       FROM users u
       LEFT JOIN latest_level_results lr ON lr.user_id = u.id AND lr.track_id = u.chosen_track
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS total, count(*) FILTER (WHERE s.status = 'approved')::int AS approved
         FROM submissions s WHERE s.user_id = u.id
       ) sc ON TRUE
       ${filter}
       ORDER BY u.created_at DESC, u.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    query(`SELECT count(*)::int AS total FROM users u ${filter}`, params),
  ]);

  return {
    students: page.rows.map((row) => ({
      ...toUser(row),
      level: row.level ?? null,
      levelPercent: row.level_percent ?? null,
      submissions: row.submissions,
      approved: row.approved,
    })),
    total: count.rows[0].total,
  };
}

/** All students with what the export needs, oldest first. */
export async function exportData() {
  const [students, levels, firsts, submissions] = await Promise.all([
    query(`SELECT ${USER_COLUMNS} FROM users u WHERE u.role = 'student' ORDER BY u.created_at, u.id`),
    query(`SELECT l.user_id, l.track_id, l.level, l.percent
           FROM latest_level_results l JOIN users u ON u.id = l.user_id AND u.role = 'student'`),
    query(`SELECT u.id AS user_id,
                  (SELECT min(created_at) FROM track_results r WHERE r.user_id = u.id) AS track_quiz,
                  (SELECT min(created_at) FROM level_results r WHERE r.user_id = u.id) AS level_test
           FROM users u WHERE u.role = 'student'`),
    query(`SELECT s.user_id, s.status, s.created_at, s.reviewed_at, s.updated_at
           FROM submissions s JOIN users u ON u.id = s.user_id AND u.role = 'student'`),
  ]);
  return {
    students: students.rows.map(toUser),
    levels: levels.rows.map((r) => ({ user: r.user_id, track: r.track_id, level: r.level, percent: r.percent })),
    firsts: firsts.rows.map((r) => ({ user: r.user_id, trackQuiz: r.track_quiz, levelTest: r.level_test })),
    submissions: submissions.rows.map((r) => ({
      user: r.user_id,
      status: r.status,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at,
      updatedAt: r.updated_at,
    })),
  };
}
