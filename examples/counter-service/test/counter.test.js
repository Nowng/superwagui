// One test per spec id in specs-drafts.json.
// Run with: node --test   (from the examples/counter-service directory)

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createCounter } from '../src/counter.js';

test('counter.value: starts at 0 and tracks adds', () => {
  const c = createCounter();
  assert.equal(c.value, 0);
  c.add(5);
  assert.equal(c.value, 5);
});

test('counter.add: increases the value and returns the new value', () => {
  const c = createCounter();
  assert.equal(c.add(3), 3);
  assert.equal(c.add(4), 7);
  assert.equal(c.add(0), 7); // 0 is a non-negative integer
});

test('counter.reset: sets the value to 0 and returns 0', () => {
  const c = createCounter();
  c.add(9);
  assert.equal(c.reset(), 0);
  assert.equal(c.value, 0);
});

test('counter.negative-guard: rejects invalid add arguments with RangeError', () => {
  const c = createCounter();
  c.add(2);
  for (const bad of [-1, -0.5, 1.5, NaN, Infinity, '3', null, undefined, {}]) {
    assert.throws(() => c.add(bad), RangeError, `expected RangeError for ${String(bad)}`);
  }
  assert.equal(c.value, 2); // state unchanged after rejected adds
});