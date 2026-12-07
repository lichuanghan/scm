import { LEVEL, fieldLevel, modelFields } from './dataclass.js';
import { audit } from './audit.js';
import { AppError, Codes } from './response.js';
import { t } from './i18n.js';
import { utcNow } from './time.js';

function maskEmail(value) {
  return String(value).replace(/^(.).*(@.*)$/, '$1***$2');
}

function maskPhone(value) {
  return String(value).replace(/^(\d{2,4}).*(\d{3,4})$/, '$1****$2');
}

function maskText(value) {
  const s = String(value);
  if (s.length <= 2) return `${s[0] || ''}*`;
  return `${s[0]}${'*'.repeat(Math.min(s.length - 2, 5))}${s[s.length - 1]}`;
}

export function maskRestricted(field, value) {
  if (value === undefined || value === null) return value;
  const name = field.toLowerCase();
  if (name.includes('email')) return maskEmail(value);
  if (name.includes('phone') || name.includes('mobile')) return maskPhone(value);
  return maskText(value);
}

/**
 * Single choke point for REST serialization. FORBIDDEN fields never serialize;
 * RESTRICTED fields are masked and each access is logged. Business modules must not
 * implement their own classification logic (design §3.2 / §5.7).
 */
export function guardObject(obj, model, { actor = 'system', purpose = 'view', locale = 'en', logAccess = true } = {}) {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map((o) => guardObject(o, model, { actor, purpose, locale, logAccess }));
  const fields = modelFields(model);
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    const level = fields[key]?.level || fieldLevel(model, key); // unannotated => RESTRICTED
    if (level === LEVEL.FORBIDDEN) continue;
    if (level === LEVEL.RESTRICTED) {
      const masked = maskRestricted(key, value);
      out[key] = masked;
      if (logAccess && value !== undefined && value !== null) {
        audit({
          actor,
          action: 'FIELD_ACCESS',
          entity: model,
          entityId: obj.id || null,
          details: { field: key, level, purpose, at: utcNow() },
          dataClass: LEVEL.RESTRICTED,
        });
      }
      continue;
    }
    out[key] = value;
  }
  return out;
}

/**
 * Export / report / domestic-summary choke point.
 * - FORBIDDEN requested  -> throw EXPORT_BLOCKED and write an audit record (AC-12 evidence)
 * - RESTRICTED requested  -> masked only when purpose==='authorised-restricted-view', otherwise dropped
 * - PUBLIC               -> passed through
 * Returns { rows, includedFields, blockedFields, maskedFields }.
 */
export function guardExport(rows, requestedFields, {
  model,
  actor = 'system',
  purpose = 'domestic-summary',
  locale = 'en',
} = {}) {
  const fields = modelFields(model);
  const blocked = [];
  const masked = [];
  const allowed = [];
  for (const f of requestedFields) {
    const level = fields[f]?.level || LEVEL.RESTRICTED;
    if (level === LEVEL.FORBIDDEN) blocked.push(f);
    else if (level === LEVEL.RESTRICTED) {
      if (purpose === 'authorised-restricted-view') masked.push(f);
      // otherwise: silently excluded from the export projection
    } else allowed.push(f);
  }
  if (blocked.length) {
    audit({
      actor,
      action: 'EXPORT_BLOCKED',
      entity: model,
      details: { fields: blocked, purpose, reason: 'FORBIDDEN_TO_EXPORT' },
      dataClass: LEVEL.FORBIDDEN,
    });
    throw new AppError(
      Codes.EXPORT_BLOCKED,
      t('export.blocked', {}, locale),
      403,
      { fields: blocked },
    );
  }
  const outRows = rows.map((row) => {
    const o = {};
    for (const f of allowed) o[f] = row[f];
    for (const f of masked) o[f] = maskRestricted(f, row[f]);
    if (masked.length) {
      audit({
        actor, action: 'FIELD_ACCESS', entity: model, entityId: row.id || null,
        details: { fields: masked, purpose }, dataClass: LEVEL.RESTRICTED,
      });
    }
    return o;
  });
  return { rows: outRows, includedFields: allowed, blockedFields: [], maskedFields: masked };
}

export function publicFields(model) {
  const fields = modelFields(model);
  return Object.entries(fields).filter(([, v]) => v.level === LEVEL.PUBLIC).map(([k]) => k);
}
