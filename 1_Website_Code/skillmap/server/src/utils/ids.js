import { badRequest } from './httpError.js';

/** Whether a value from a request can be a database id: a positive whole number (SERIAL), as a number or as text. */
export const isId = (value) => (typeof value === 'number' || typeof value === 'string') && /^[1-9]\d{0,8}$/.test(value);

/** The id in a URL or a body. Anything else is refused before it reaches a query. */
export function parseId(value) {
  if (!isId(value)) throw badRequest('INVALID_ID', 'Invalid id');
  return Number(value);
}
