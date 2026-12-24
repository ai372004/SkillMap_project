import { HttpError } from '../utils/httpError.js';
import { ScoringError } from '../services/scoring.js';

export function notFoundHandler(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.originalUrl}` } });
}

// PostgreSQL error codes the API turns into clear answers instead of a 500.
const PG_ERRORS = {
  23505: [409, 'DUPLICATE', 'This record already exists'], // unique_violation
  23503: [400, 'VALIDATION', 'Invalid data'], // foreign_key_violation
  23514: [400, 'VALIDATION', 'Invalid data'], // check_violation
  22001: [400, 'VALIDATION', 'Invalid data'], // string_data_right_truncation
  22003: [400, 'VALIDATION', 'Invalid data'], // numeric_value_out_of_range
  22021: [400, 'VALIDATION', 'Invalid data'], // character_not_in_repertoire: a text with a NUL character
  '22P02': [400, 'INVALID_ID', 'Invalid id'], // invalid_text_representation
};

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err instanceof ScoringError) {
    return res.status(400).json({ error: { code: 'INCOMPLETE_ANSWERS', message: err.message, details: err.details } });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'The upload is too large', details: { max: err.limit } } });
  }
  // Express and its body parser could not read the request: a broken address, an unknown encoding...
  if (err?.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: { code: 'VALIDATION', message: 'The request could not be read' } });
  }
  const known = PG_ERRORS[err?.code];
  if (known) {
    const [status, code, message] = known;
    return res.status(status).json({ error: { code, message } });
  }
  console.error(err);
  return res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong' } });
}
