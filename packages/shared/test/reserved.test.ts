import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidAlias, isReservedAlias, RANDOM_CODE_REGEX } from '../src/reserved.ts';

test('alias rules', () => {
  assert.equal(isValidAlias('my-link_1'), true);
  assert.equal(isValidAlias('My-Link'), true); // lower-cased first
  assert.equal(isValidAlias('ab'), false);
  assert.equal(isValidAlias('-abc'), false);
  assert.equal(isValidAlias('abc_'), false);
  assert.equal(isValidAlias('a'.repeat(33)), false);
  assert.equal(isValidAlias('ADMIN'), false);
  assert.equal(isReservedAlias('Login'), true);
  assert.equal(RANDOM_CODE_REGEX.test('a1b2c3d'), true);
  assert.equal(RANDOM_CODE_REGEX.test('A1b2c3d'), false);
});
