import { collection } from '../common/store.js';
import { guardObject } from '../common/dataGuard.js';

/** AC-11: read-only repositories only. This module exposes no write function. */
export function overview() {
  return {
    projects: collection('projects').map((p) => guardObject(p, 'project', { actor: 'supervisor', purpose: 'supervision' })),
    announcements: collection('announcements').filter((a) => a.status === 'PUBLISHED').length,
    screeningRecords: collection('screeningRecords').length,
    blockedScreenings: collection('screeningRecords').filter((r) => r.hit).length,
    openingRecords: collection('openingRecords').length,
    objections: collection('objections').length,
  };
}

export function auditTrail(filter = {}) {
  let logs = collection('auditLogs').slice();
  if (filter.entity) logs = logs.filter((r) => r.entity === filter.entity);
  if (filter.action) logs = logs.filter((r) => r.action === filter.action);
  return logs;
}

export function screeningRecords() {
  return collection('screeningRecords').slice();
}

export function openingRecords() {
  return collection('openingRecords').slice();
}

export function publicationRecords() {
  return collection('publicationRecords').slice();
}

export function evidencePackages() {
  return collection('evidencePackages').slice();
}
