import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { dict } from '../i18n/dict.js';

// Every key must exist in both languages with the same placeholders,
// so no screen can fall back to a raw key in one language.
const flatten = (obj, prefix = '') =>
  Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]
  );
const placeholders = (s) => (String(s).match(/\{\w+\}/g) || []).sort();

describe('translation dictionary', () => {
  const ar = Object.fromEntries(flatten(dict.ar));
  const en = Object.fromEntries(flatten(dict.en));

  it('has the same keys in Arabic and English', () => {
    const onlyAr = Object.keys(ar).filter((k) => !(k in en));
    const onlyEn = Object.keys(en).filter((k) => !(k in ar));
    expect(onlyAr, 'keys missing in English').toEqual([]);
    expect(onlyEn, 'keys missing in Arabic').toEqual([]);
  });

  it('has a text for every error the server can send to a person', () => {
    // Only a broken or hand-made request gets these; the general text is enough.
    const technical =
      'INVALID_JSON INVALID_STATUS DUPLICATE UNKNOWN_LEVEL NOT_FOUND FORBIDDEN NOT_GITHUB AI_BAD_OUTPUT';
    const server = path.resolve(import.meta.dirname, '../../../server/src');
    const files = readdirSync(server, { recursive: true }).filter((file) => file.endsWith('.js'));
    const code = files.map((file) => readFileSync(path.join(server, file), 'utf8')).join('\n');
    const thrown = code.matchAll(
      /(?:badRequest|notFound|conflict|forbidden|unauthorized|HttpError|AiError)\((?:\d+, )?'([A-Z_]+)'/g
    );
    const codes = [...new Set([...thrown].map((m) => m[1]))];
    expect(codes.length).toBeGreaterThan(30);
    expect(codes.filter((c) => !dict.en.errors[c] && !technical.split(' ').includes(c))).toEqual([]);
  });

  it('has no empty strings', () => {
    const empty = [...Object.entries(ar), ...Object.entries(en)].filter(([, v]) => String(v).trim() === '');
    expect(empty).toEqual([]);
  });

  it('uses the same placeholders in both languages', () => {
    const diff = Object.keys(ar).filter((k) => k in en && placeholders(ar[k]).join() !== placeholders(en[k]).join());
    expect(diff).toEqual([]);
  });

  it('keeps English text out of the Arabic column except for product names and code', () => {
    const suspicious = Object.entries(ar).filter(([, v]) => /^[A-Za-z][A-Za-z ,.'!?-]{15,}$/.test(String(v)));
    expect(suspicious).toEqual([]);
  });
});
