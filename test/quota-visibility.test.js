import test from 'node:test';
import assert from 'node:assert/strict';
import { agyQuotaFamily, configuredAgyFamilies, quotaForCatalog } from '../src/quota-visibility.js';

const groups = [{ id: 'antigravity', models: [
  { id: 'gemini-4-argon-high' }, { id: 'claude-opus-5-5-high' },
] }];
const reading = {
  kind: 'subscription-quota', provider: 'agy', displayName: 'Antigravity',
  remainingPct: 100, usedPct: 0, window: 'agy-gemini', resetAt: 'general-reset',
  windows: [
    { key: 'agy-gemini', remainPct: 100, resetAt: 'general-reset' },
    { key: 'agy-argon', remainPct: 61.25, resetAt: 'argon-reset' },
    { key: 'agy-opus', remainPct: 46, resetAt: 'opus-reset' },
  ],
};

test('Argon does not map to the general Gemini quota', () => {
  assert.equal(agyQuotaFamily('antigravity/gemini-4-argon-high'), 'agy-argon');
  assert.equal(agyQuotaFamily('agy/gemini-3.8-flash-high'), 'agy-gemini');
  assert.equal(agyQuotaFamily('claude-opus-5-5-high'), 'agy-opus');
  assert.equal(agyQuotaFamily('unknown'), null);
});

test('only configured Antigravity families are visible', () => {
  assert.deepEqual([...configuredAgyFamilies(groups)], ['agy-argon', 'agy-opus']);
  const visible = quotaForCatalog(reading, groups);
  assert.deepEqual(visible.windows.map((w) => w.key), ['agy-argon', 'agy-opus']);
  assert.equal(visible.window, 'agy-argon');
  assert.equal(visible.remainingPct, 61.25);
  assert.equal(visible.usedPct, 38.75);
  assert.equal(visible.resetAt, 'argon-reset');
});

test('current-model headline follows the matching visible family', () => {
  const visible = quotaForCatalog(reading, groups, 'antigravity/claude-opus-5-5-high');
  assert.equal(visible.window, 'agy-opus');
  assert.equal(visible.remainingPct, 46);
  assert.equal(visible.resetAt, 'opus-reset');
});

test('general Gemini returns when a matching model is configured', () => {
  const added = [{ id: 'agy', models: [...groups[0].models, { id: 'gemini-3.8-flash-high' }] }];
  assert.deepEqual(quotaForCatalog(reading, added).windows.map((w) => w.key),
    ['agy-gemini', 'agy-argon', 'agy-opus']);
  assert.deepEqual(quotaForCatalog(reading, groups).windows.map((w) => w.key),
    ['agy-argon', 'agy-opus']);
  assert.equal(reading.windows.length, 3, 'raw cache remains reusable across catalog changes');
});

test('Gemini in another provider must not enable an Antigravity quota', () => {
  const unrelated = [...groups, { id: 'gemini', models: [{ id: 'gemini-3-flash' }] }];
  assert.deepEqual(quotaForCatalog(reading, unrelated).windows.map((w) => w.key), ['agy-argon', 'agy-opus']);
});

test('removed or empty Antigravity models do not display unrelated quotas', () => {
  for (const catalog of [[], [{ id: 'antigravity', models: [] }]]) {
    const result = quotaForCatalog(reading, catalog);
    assert.equal(result.kind, 'none');
    assert.equal(result.remainingPct, undefined);
  }
});

test('unknown catalog and upstream errors are not disguised as zero quota', () => {
  assert.equal(quotaForCatalog(reading, null), reading);
  assert.equal(quotaForCatalog(reading, [{ id: 'antigravity' }]), reading);
  const failure = { kind: 'probe-failed', provider: 'agy', error: 'http 401' };
  assert.equal(quotaForCatalog(failure, groups), failure);
});

test('other providers are unchanged, including Open Design percentages', () => {
  const other = { ...reading, provider: 'opendesign' };
  assert.equal(quotaForCatalog(other, groups), other);
});
