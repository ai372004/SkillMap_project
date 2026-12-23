// Unit tests for the number on a certificate. No database needed: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newCertificateCode, readCertificateCode } from '../src/services/certificateCode.js';

test('a certificate number is random, readable and never repeats', () => {
  const codes = Array.from({ length: 2000 }, newCertificateCode);
  for (const code of codes) assert.match(code, /^SKM-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/, 'no 0, O, 1 or I, which look alike');
  assert.equal(new Set(codes).size, codes.length);
});

test('a number is read however it is typed, and anything else is refused', () => {
  for (const typed of ['SKM-7K4Q-M2XD', 'skm-7k4q-m2xd', ' SKM 7K4Q M2XD ', 'SKM7K4QM2XD', '7k4q-m2xd']) {
    assert.equal(readCertificateCode(typed), 'SKM-7K4Q-M2XD', typed);
  }
  for (const wrong of ['', null, undefined, 'SKM', 'SKM-7K4Q', 'SKM-7K4Q-M2XDA', 'ABC-7K4Q-M2XD', 'شهادة']) {
    assert.equal(readCertificateCode(wrong), null, String(wrong));
  }
});
