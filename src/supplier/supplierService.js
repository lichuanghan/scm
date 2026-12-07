import { collection, nextId, persist } from '../common/store.js';
import { audit } from '../common/audit.js';
import { AppError, Codes, assert } from '../common/response.js';
import { utcNow } from '../common/time.js';
import { getTemplate } from '../config/config.js';
import { t } from '../common/i18n.js';
import { screen } from '../screening/screeningService.js';

const ENTITY_TYPES = ['company', 'partnership', 'consortium', 'individual'];

export function registerSupplier(payload, actor = 'supplier') {
  assert(ENTITY_TYPES.includes(payload.entityType), Codes.VALIDATION, 'Unsupported entity type', 400);
  assert(payload.country && payload.categories?.length, Codes.VALIDATION, 'Country and categories are required', 400);
  assert(/^\S+@\S+\.\S+$/.test(payload.email || ''), Codes.VALIDATION, 'Valid primary email is required', 400);
  const exists = collection('suppliers').find((s) => s.contactEmail.toLowerCase() === payload.email.toLowerCase());
  assert(!exists, Codes.CONFLICT, 'Supplier email already registered', 409);
  const supplier = {
    id: nextId('sup', 'SUP'),
    name: payload.name, nameEn: payload.nameEn || payload.name,
    entityType: payload.entityType, country: payload.country, categories: payload.categories,
    idNumber: payload.idNumber || null,
    contactName: payload.contactName || payload.name,
    contactEmail: payload.email, contactPhone: payload.phone || null,
    admissionStatus: 'DRAFT', admissionLevel: null, screeningStatus: 'NOT_SCREENED',
    qualificationDocs: [], bankAccount: null, status: 'ACTIVE', createdAt: utcNow(),
  };
  collection('suppliers').push(supplier);
  collection('privacyConsents').push({
    id: nextId('consent', 'CON'), supplierId: supplier.id, at: utcNow(), accepted: Boolean(payload.privacyConsent),
    purpose: 'registration-and-bid', retentionDays: 180,
  });
  audit({ actor, action: 'SUPPLIER_REGISTERED', entity: 'supplier', entityId: supplier.id });
  persist();
  return supplier;
}

/** SUP-02: mandatory qualification sets come from the country template. */
export function requiredQualifications(supplier) {
  const template = getTemplate(supplier.country);
  const required = new Set();
  for (const cat of supplier.categories) {
    for (const q of template.qualificationRequired[cat] || []) required.add(q);
  }
  return [...required];
}

export function submitQualifications(supplierId, documents, actor = 'supplier', locale = 'en') {
  const supplier = collection('suppliers').find((s) => s.id === supplierId);
  assert(supplier, Codes.NOT_FOUND, 'Supplier not found', 404);
  const required = requiredQualifications(supplier);
  const provided = new Set((documents || []).filter((d) => d && d.value).map((d) => d.type || d.key));
  const missing = required.filter((q) => !provided.has(q));
  if (missing.length) {
    audit({ actor, action: 'QUALIFICATION_BLOCKED', entity: 'supplier', entityId: supplierId,
      details: { missing } });
    throw new AppError(
      Codes.QUALIFICATION_INCOMPLETE,
      t('msg.qualification.missing.detail', { items: missing.join(', ') }, locale),
      400, { missing },
    );
  }
  supplier.qualificationDocs = documents.map((d) => ({ type: d.type || d.key, at: utcNow() }));
  supplier.status = 'SUBMITTED';
  audit({ actor, action: 'QUALIFICATIONS_SUBMITTED', entity: 'supplier', entityId: supplierId });
  persist();
  return supplier;
}

/** SUP-03/04: admission approval triggers mandatory screening node #1. */
export function approveAdmission(supplierId, actor = 'buyer', locale = 'en') {
  const supplier = collection('suppliers').find((s) => s.id === supplierId);
  assert(supplier, Codes.NOT_FOUND, 'Supplier not found', 404);
  assert(['SUBMITTED', 'DRAFT'].includes(supplier.status), Codes.INVALID_TRANSITION,
    'Supplier must submit qualifications before admission', 409);
  const result = screen({
    entityType: 'SUPPLIER', entityId: supplier.id, node: 'ADMISSION', actor,
    attrs: { name: supplier.name, idNumber: supplier.idNumber, country: supplier.country },
  });
  supplier.screeningStatus = result.hit ? 'HIT' : 'PASS';
  if (result.hit) {
    supplier.admissionStatus = 'BLOCKED_MANUAL_REVIEW';
    supplier.status = 'BLOCKED';
    audit({ actor, action: 'ADMISSION_BLOCKED', entity: 'supplier', entityId: supplier.id,
      details: { screeningRecordId: result.id, matches: result.matches } });
  } else {
    supplier.admissionStatus = 'APPROVED';
    supplier.admissionLevel = 'ACTIVE';
    supplier.status = 'ACTIVE';
    audit({ actor, action: 'ADMISSION_APPROVED', entity: 'supplier', entityId: supplier.id });
  }
  persist();
  return { supplier, screening: result, messageKey: result.hit ? 'supplier.screening.blocked' : 'supplier.screening.pass' };
}

export function listSuppliers(filters = {}) {
  let list = collection('suppliers').slice();
  if (filters.country) list = list.filter((s) => s.country === filters.country);
  if (filters.category) list = list.filter((s) => s.categories.includes(filters.category));
  if (filters.admissionStatus) list = list.filter((s) => s.admissionStatus === filters.admissionStatus);
  return list;
}

export function getSupplier(id) {
  const s = collection('suppliers').find((x) => x.id === id);
  assert(s, Codes.NOT_FOUND, 'Supplier not found', 404);
  return s;
}

/** SUP-07: bid eligibility = approved admission AND clean screening. */
export function assertEligibleForBid(supplierId) {
  const s = getSupplier(supplierId);
  if (s.admissionStatus !== 'APPROVED' || s.screeningStatus !== 'PASS') {
    throw new AppError(Codes.SCREENING_HIT, 'Supplier is not eligible to bid', 403, {
      admissionStatus: s.admissionStatus, screeningStatus: s.screeningStatus,
    });
  }
  return s;
}

export function collectBankAccount(supplierId, bankAccount, actor) {
  const s = getSupplier(supplierId);
  assert(s.admissionStatus === 'APPROVED', Codes.CONFLICT, 'Only awarded suppliers may provide bank details', 409);
  s.bankAccount = bankAccount; // FORBIDDEN-to-export: stays local, model-tagged
  audit({ actor, action: 'BANK_DETAILS_COLLECTED', entity: 'supplier', entityId: supplierId });
  persist();
  return { id: s.id, bankAccountCollected: true };
}
