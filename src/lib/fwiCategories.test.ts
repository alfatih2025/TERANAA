import assert from 'node:assert/strict';
import test from 'node:test';
import { fwiLevelForScore } from './fwiCategories';

test('FWI score uses the requested BMKG category boundaries', () => {
  assert.equal(fwiLevelForScore(0), 0);
  assert.equal(fwiLevelForScore(1.99), 0);
  assert.equal(fwiLevelForScore(2), 1);
  assert.equal(fwiLevelForScore(6.99), 1);
  assert.equal(fwiLevelForScore(7), 2);
  assert.equal(fwiLevelForScore(13), 2);
  assert.equal(fwiLevelForScore(13.01), 3);
});
