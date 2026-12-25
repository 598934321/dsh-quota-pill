/**
 * Which providers this user actually has.
 *
 * A hardcoded adapter list is wrong in both directions: it lists providers that
 * were removed or never configured, and it cannot know about new ones. DSH's own
 * model catalog is the authoritative answer — it is literally the set of
 * providers the app can route to right now.
 *
 * DSH renamed that RPC in 0.3: `session/modelCatalog` (0.2.x and earlier)
 * became `models/catalog` (0.3.0-rc.2 and later). The 0.3 response also carries
 * `routableProviders`, a flat list of every provider the session may route to.
 * DSH 0.4 keeps that method and response shape; the extra auxiliary-model and
 * failure fields are ignored here.
 * Both shapes are accepted here, and the method that answered is remembered so
 * a refresh does not pay for two failing calls every time.
 *
 * If the catalog is unavailable (DSH not running, or no method answered),
 * callers fall back to showing whatever the adapters can read, so the pill
 * degrades rather than going blank.
 */
import { dshRpc } from './dsh.js';

const TTL_MS = 120 * 1000;

/** NEW first: the running DSH is 0.3/0.4; the old name keeps 0.2.x profiles working. */
export const CATALOG_METHODS = ['models/catalog', 'session/modelCatalog'];

let cache = { at: 0, groups: null, providerIds: null, method: null };

/**
 * Normalise either response shape into the two things callers need.
 * Returns null when the payload is not a catalog at all.
 */
export function catalogFromValue(value) {
  if (!value || typeof value !== 'object') return null;
  const groups = Array.isArray(value.groups) ? value.groups.filter(Boolean) : null;
  const routable = Array.isArray(value.routableProviders)
    ? value.routableProviders.filter(Boolean)
    : null;
  if (!groups && !routable) return null;

  const ids = new Set();
  for (const id of routable || []) ids.add(String(id));
  for (const group of groups || []) {
    if (group && group.id) ids.add(String(group.id));
  }
  return { groups: groups || [], providerIds: Array.from(ids) };
}

/** One catalog read, trying the remembered method first and then the other one. */
async function readCatalog(rpc) {
  const methods = cache.method
    ? [cache.method, ...CATALOG_METHODS.filter((m) => m !== cache.method)]
    : CATALOG_METHODS;
  for (const method of methods) {
    const res = await rpc(method, {});
    const shaped = res && res.ok ? catalogFromValue(res.value) : null;
    if (!shaped) continue;
    cache.method = method;
    return shaped;
  }
  return null;
}

/** Complete model groups, or null when no valid catalog has been read. */
export async function catalogModelGroups({ rpc = dshRpc } = {}) {
  if (cache.groups && Date.now() - cache.at < TTL_MS) return cache.groups;

  const shaped = await readCatalog(rpc);
  if (!shaped) return cache.groups; // keep the last good answer, if any

  // An empty catalog is authoritative too (all providers may have been removed).
  cache = {
    at: Date.now(),
    groups: shaped.groups,
    providerIds: shaped.providerIds,
    method: cache.method,
  };
  return cache.groups;
}

/** Provider ids DSH currently exposes, or null when unknown. */
export async function catalogProviderIds({ rpc = dshRpc } = {}) {
  const groups = await catalogModelGroups({ rpc });
  if (groups === null) return null;
  if (cache.providerIds && cache.groups === groups) return cache.providerIds;
  return groups.map((g) => g && g.id).filter(Boolean);
}

/** Which RPC answered the catalog (diagnostics; null when none did). */
export function catalogMethod() {
  return cache.method;
}

/** Force a catalog refresh, retaining the last good groups if DSH is offline. */
export function forgetCatalog() {
  cache.at = 0;
}

/** Drop the cached catalog entirely (tests, or after a DSH restart). */
export function resetCatalogCache() {
  cache = { at: 0, groups: null, providerIds: null, method: null };
}
