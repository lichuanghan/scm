import { collection, nextId, persist } from '../common/store.js';
import { audit } from '../common/audit.js';
import { AppError, Codes } from '../common/response.js';
import { utcNow } from '../common/time.js';
import { blacklistSync } from '../integration/adapters.js';

function candidateValues(attrs) {
  return Object.entries(attrs || {})
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => ({ field: k, value: String(v).trim() }))
    .filter((c) => c.value.length > 0);
}

/**
 * Mandatory screening at two nodes: supplier admission and bid qualification.
 * A hit blocks the transition, creates a traceable record and notifies compliance.
 */
export function screen({ entityType, entityId, attrs, node, actor = 'system' }) {
  const candidates = candidateValues(attrs);
  const matches = [];
  for (const list of blacklistSync.fetchDigest()) {
    const key = String(list.matchKey).trim().toLowerCase();
    for (const c of candidates) {
      const value = c.value.toLowerCase();
      if (value === key || (key.length > 4 && value.includes(key))) {
        matches.push({ listId: list.id, listName: list.name, type: list.type, rule: `${c.field}=${list.matchKey}` });
        break;
      }
    }
  }
  const hit = matches.length > 0;
  const record = {
    id: nextId('screening', 'SCR'),
    entityType, entityId, node, at: utcNow(), actor,
    hit, matches, disposition: hit ? 'BLOCKED_MANUAL_REVIEW' : 'PASS',
    reviewer: null, reviewAt: null, reviewReason: null,
  };
  collection('screeningRecords').push(record);
  if (hit) {
    collection('notifications').push({
      id: nextId('notif', 'NOT'), channel: 'EMAIL', to: 'compliance@example.com',
      templateKey: 'supplier.screening.hit', at: utcNow(), status: 'SENT',
      entityType, entityId, recordId: record.id,
    });
  }
  audit({
    actor, action: hit ? 'SCREENING_HIT' : 'SCREENING_PASS', entity: entityType, entityId,
    details: { node, matches, disposition: record.disposition },
  });
  persist();
  return record;
}

export function manualReview(recordId, decision, actor, reason) {
  const record = collection('screeningRecords').find((r) => r.id === recordId);
  if (!record) throw new AppError(Codes.NOT_FOUND, 'Screening record not found', 404);
  if (!record.hit) throw new AppError(Codes.CONFLICT, 'Record has no hit to review', 409);
  if (!reason) throw new AppError(Codes.VALIDATION, 'Review reason is required', 400);
  record.disposition = decision === 'CLEAR' ? 'CLEARED' : 'MAINTAINED';
  record.reviewer = actor;
  record.reviewAt = utcNow();
  record.reviewReason = reason;
  audit({ actor, action: 'SCREENING_REVIEW', entity: record.entityType, entityId: record.entityId,
    details: { recordId, decision: record.disposition, reason } });
  persist();
  return record;
}

export function screeningFor(entityType, entityId) {
  return collection('screeningRecords').filter((r) => r.entityType === entityType && r.entityId === entityId);
}
