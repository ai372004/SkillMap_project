/**
 * The text in a field of a request, without the spaces around it. A request
 * can hold any JSON, so a field that is a number, a list or an object (or is
 * missing) counts as empty.
 */
export const readText = (value) => (typeof value === 'string' ? value.trim() : '');
