/**
 * Catalog discovery across DSH versions.
 *
 * DSH 0.2 answered `session/modelCatalog`; DSH 0.3 renamed it to
 * `models/catalog` and added `routableProviders`. The sidecar must read either
 * shape, remember which method answered, and never turn a failed read into an
 * empty provider list (that would hide configured providers).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const {
  CATALOG_METHODS,
  catalogFromValue,
  catalogModelGroups,
  catalogProviderIds,
  forgetCatalog,
  resetCatalogCache,
} = await import('../src/catalog.js');

const DSH_03_CATALOG = {
  default: { provider: 'opendesign-apple1734', model: 'deepseek-v4.1-flash-1214' },
  routableProviders: ['opendesign', 'deepseek', 'opendesign-google', 'opendesign-apple1734'],
  groups: [
    { id: 'opendesign', models: [{ id: 'deepseek-v4.1-flash-eco' }] },
    { id: 'deepseek', models: [{ id: 'deepseek-flash' }] },
    { id: 'opendesign-google', models: [{ id: 'deepseek-v4.1-flash-1214' }] },
    { id: 'opendesign-apple1734', models: [{ id: 'deepseek-v4.1-flash-1214' }] },
  ],
};

// DSH 0.4.0-alpha.1 adds auxiliary-model and failure fields to the same catalog
// response. They must be tolerated, not make the catalog look unreadable.
const DSH_04_CATALOG = {
  ...DSH_03_CATALOG,
  auxiliarySlots: {},
  auxiliaryAutomatic: {},
  failures: [],
};

function fakeRpc(tree) {
  const calls = [];
  const rpc = async (method) => {
    calls.push(method);
    return tree[method] || { ok: false, error: 'method not found: ' + method };
  };
  return { calls, rpc };
}

test('the new DSH 0.3 shape keeps both groups and routable providers', () => {
  const shaped = catalogFromValue(DSH_03_CATALOG);
  assert.ok(shaped, 'a real 0.3 response must be accepted');
  assert.deepEqual(shaped.providerIds, [
    'opendesign', 'deepseek', 'opendesign-google', 'opendesign-apple1734',
  ]);
  assert.equal(shaped.groups.length, 4);
});

test('the DSH 0.4 shape keeps both groups and routable providers', () => {
  const shaped = catalogFromValue(DSH_04_CATALOG);
  assert.ok(shaped, 'a real 0.4 response must be accepted');
  assert.deepEqual(shaped.providerIds, [
    'opendesign', 'deepseek', 'opendesign-google', 'opendesign-apple1734',
  ]);
  assert.equal(shaped.groups.length, 4);
});

test('the 0.2.x shape (groups only) still works', () => {
  const shaped = catalogFromValue({ groups: [{ id: 'opendesign' }, { id: 'deepseek' }] });
  assert.deepEqual(shaped.providerIds, ['opendesign', 'deepseek']);
});

test('a flat routable list is enough on its own', () => {
  const shaped = catalogFromValue({ routableProviders: ['opendesign-apple1734'] });
  assert.ok(shaped);
  assert.deepEqual(shaped.providerIds, ['opendesign-apple1734']);
  assert.deepEqual(shaped.groups, []);
});

test('a non-catalog payload is rejected instead of reported as empty', () => {
  for (const value of [null, undefined, [], 'x', {}, { groups: 'nope' }]) {
    assert.equal(catalogFromValue(value), null, JSON.stringify(value));
  }
});

test('the 0.3 method is tried first and remembered', async () => {
  resetCatalogCache();
  const { calls, rpc } = fakeRpc({
    'models/catalog': { ok: true, value: DSH_03_CATALOG },
    'session/modelCatalog': { ok: true, value: { groups: [{ id: 'legacy' }] } },
  });
  assert.equal(CATALOG_METHODS[0], 'models/catalog');
  assert.deepEqual(await catalogProviderIds({ rpc }), [
    'opendesign', 'deepseek', 'opendesign-google', 'opendesign-apple1734',
  ]);
  assert.deepEqual(calls, ['models/catalog'], 'no fallback call when 0.3 answers');

  forgetCatalog();
  await catalogProviderIds({ rpc });
  assert.deepEqual(calls, ['models/catalog', 'models/catalog'], 'the winning method is remembered');
});

test('an old DSH falls back to session/modelCatalog, then stays on it', async () => {
  resetCatalogCache();
  const { calls, rpc } = fakeRpc({
    'models/catalog': { ok: false, error: 'http 404' },
    'session/modelCatalog': { ok: true, value: { groups: [{ id: 'opendesign' }, { id: 'deepseek' }] } },
  });
  assert.deepEqual(await catalogProviderIds({ rpc }), ['opendesign', 'deepseek']);
  assert.deepEqual(calls, ['models/catalog', 'session/modelCatalog']);

  forgetCatalog();
  await catalogProviderIds({ rpc });
  assert.deepEqual(calls.slice(2), ['session/modelCatalog'], 'remembered legacy method avoids a second 404');
});

test('both methods failing means unknown, not an empty catalog', async () => {
  resetCatalogCache();
  const { rpc } = fakeRpc({});
  assert.equal(await catalogProviderIds({ rpc }), null);
  assert.equal(await catalogModelGroups({ rpc }), null);
});

test('a failed refresh keeps the last good catalog', async () => {
  resetCatalogCache();
  const { rpc: good } = fakeRpc({ 'models/catalog': { ok: true, value: DSH_03_CATALOG } });
  assert.equal((await catalogProviderIds({ rpc: good })).length, 4);

  forgetCatalog();
  const { rpc: broken } = fakeRpc({});
  assert.equal((await catalogProviderIds({ rpc: broken })).length, 4, 'last good answer is retained');
});

test('an empty catalog is authoritative', async () => {
  resetCatalogCache();
  const { rpc } = fakeRpc({ 'models/catalog': { ok: true, value: { groups: [], routableProviders: [] } } });
  assert.deepEqual(await catalogProviderIds({ rpc }), []);
});
