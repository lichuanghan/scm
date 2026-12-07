import { collection, persist } from '../common/store.js';
import { utcNow } from '../common/time.js';

/**
 * Integration ports (design §6.2). MVP uses deterministic mock adapters; formal Phase-1
 * replaces these with HTTP clients without changing business modules.
 */
function idempotent(port, key, fn) {
  const logs = collection('integrationCalls');
  const found = logs.find((c) => c.port === port && c.key === key);
  if (found) return found.result;
  const result = fn();
  logs.push({ port, key, at: utcNow(), result });
  persist();
  return result;
}

export const orgSync = {
  fetchOrgTree: () => idempotent('org', 'tree', () => collection('orgUnits').map((o) => ({ ...o }))),
};

export const blacklistSync = {
  fetchDigest: () => idempotent('blacklist', 'daily', () =>
    collection('screeningLists').filter((l) => l.active).map((l) => ({ ...l }))),
};

export const materialSync = {
  fetchCategories: () => idempotent('material', 'tree', () => collection('materialCategories').map((m) => ({ ...m }))),
};

export const budgetApproval = {
  getApproval: (ref) => idempotent('budget', String(ref), () =>
    collection('budgetApprovals').find((b) => b.ref === ref) || null),
};

export const referenceData = {
  rateSnapshot: () => idempotent('rates', utcNow().slice(0, 10), () =>
    collection('rateSnapshots').slice(-1)[0] || null),
};

export const eSign = {
  sign: (entity, entityId, signer) => idempotent('esign', `${entity}:${entityId}:${signer}`, () => {
    const result = {
      id: `SIG_${entityId}_${collection('esignEvents').length + 1}`,
      entity, entityId, signer, at: utcNow(), status: 'SIGNED',
      fileHash: `mock-${entityId}`,
    };
    collection('esignEvents').push(result);
    return result;
  }),
};

export const resultSummary = {
  /** Only PUBLIC-classified fields are passed by the caller (already screened by DataAccessGuard). */
  export: (payload) => {
    const record = { id: `SUM_${collection('resultSummaries').length + 1}`, at: utcNow(), payload };
    collection('resultSummaries').push(record);
    persist();
    return record;
  },
};
