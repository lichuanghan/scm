import crypto from 'node:crypto';
import { collection, nextId, persist } from './store.js';
import { utcNow } from './time.js';

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Append-only audit log with a hash chain so records are tamper-evident (NFR-10 concept,
 * evidence retained in the MVP). No update/delete API is exposed.
 */
export function audit({
  actor = 'system',
  action,
  entity,
  entityId = null,
  before = null,
  after = null,
  details = {},
  traceId = null,
  dataClass = null,
} = {}) {
  const logs = collection('auditLogs');
  const record = {
    id: nextId('audit', 'AUD'),
    at: utcNow(),
    actor,
    action,
    entity,
    entityId,
    before,
    after,
    details,
    traceId,
    dataClass,
    prevHash: logs.length ? logs[logs.length - 1].hash : 'GENESIS',
  };
  record.hash = sha256(JSON.stringify(record));
  logs.push(record);
  persist();
  return record;
}

export function auditList(filter = {}) {
  let logs = collection('auditLogs');
  if (filter.entity) logs = logs.filter((r) => r.entity === filter.entity);
  if (filter.actor) logs = logs.filter((r) => r.actor === filter.actor);
  if (filter.action) logs = logs.filter((r) => r.action === filter.action);
  if (filter.since) logs = logs.filter((r) => Date.parse(r.at) >= Date.parse(filter.since));
  return logs.slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function evidencePackage({ name, entity, entityId, auditIds = [], fileHashes = [], actor }) {
  const logs = collection('auditLogs');
  const pkg = {
    id: nextId('evidence', 'EVD'),
    at: utcNow(),
    name,
    entity,
    entityId,
    auditIds,
    fileHashes,
    auditTrail: auditIds.map((id) => logs.find((l) => l.id === id)).filter(Boolean),
    createdBy: actor,
  };
  collection('evidencePackages').push(pkg);
  persist();
  return pkg;
}
