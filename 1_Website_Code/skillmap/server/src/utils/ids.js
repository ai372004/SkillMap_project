import { badRequest } from './httpError.js';

// Database ids are positive whole numbers (SERIAL). Anything else in a URL is
// refused before it reaches a query.
export function parseId(value) {
  const text = String(value ?? '');
  if (!/^[1-9]\d{0,8}$/.test(text)) throw badRequest('INVALID_ID', 'Invalid id');
  return Number(text);
}
