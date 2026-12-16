/** Keep Antigravity quota rows only when a configured model uses that family. */
import { inCatalog } from './providers.js';

export function agyQuotaFamily(model) {
  const id = String(model || '').split('/').pop().toLowerCase();
  if (id.startsWith('gemini-') && id.includes('argon')) return 'agy-argon';
  if (/^(claude|gpt)/.test(id)) return 'agy-opus';
  if (id.startsWith('gemini')) return 'agy-gemini';
  return null;
}

/** null means unknown: do not mistake a failed catalog read for no models. */
export function configuredAgyFamilies(groups) {
  if (!Array.isArray(groups)) return null;
  const wanted = new Set();
  for (const group of groups) {
    if (!group || !inCatalog('agy', [group.id])) continue;
    if (!Array.isArray(group.models)) return null;
    for (const model of group.models) {
      const family = agyQuotaFamily(typeof model === 'string' ? model : model && model.id);
      if (family) wanted.add(family);
    }
  }
  return wanted;
}

/** Apply after reading the cache, so catalog changes never poison raw readings. */
export function quotaForCatalog(payload, groups, model) {
  if (!payload || payload.provider !== 'agy' || payload.kind !== 'subscription-quota'
      || !Array.isArray(payload.windows)) return payload;
  const wanted = configuredAgyFamilies(groups);
  if (wanted === null) return payload;
  const windows = payload.windows.filter((w) => wanted.has(w.key));
  if (!windows.length) return {
    kind: 'none', provider: 'agy', displayName: payload.displayName,
    error: 'no reported quota family matches a configured Antigravity model',
  };
  const current = agyQuotaFamily(model);
  const primary = windows.find((w) => w.key === current)
    || windows.find((w) => w.key === payload.window) || windows[0];
  return {
    ...payload, windows,
    window: primary.key, remainingPct: primary.remainPct,
    usedPct: Math.round((100 - primary.remainPct) * 100) / 100,
    resetAt: primary.resetAt || null,
  };
}
