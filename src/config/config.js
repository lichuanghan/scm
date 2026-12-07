import crypto from 'node:crypto';
import { collection, nextId, persist } from '../common/store.js';
import { utcNow } from '../common/time.js';

export const ROLES = {
  buyer: {
    label: 'buyer',
    permissions: [
      'purchase-request:write', 'project:write', 'tender:write', 'invitation:write',
      'bid:open', 'review:conduct', 'award:write', 'announcement:write',
      'objection:write', 'supplier:read', 'project:read', 'supplier:admit',
    ],
    scopes: ['region:SEAsia', 'country:TH', 'project:P001'],
  },
  supplier: {
    label: 'supplier',
    permissions: ['supplier:self-write', 'bid:write', 'project:read', 'announcement:read'],
    scopes: ['own-supplier'],
  },
  expert: {
    label: 'expert',
    permissions: ['review:checkin', 'review:score', 'project:read'],
    scopes: ['assigned-package'],
  },
  supervisor: {
    label: 'supervisor',
    permissions: ['supervision:read', 'audit:read', 'audit:export-request'],
    scopes: ['region:SEAsia'],
  },
  admin: {
    label: 'admin',
    permissions: ['config:write', 'user:manage', 'audit:read', 'i18n:read'],
    scopes: ['global-config'],
  },
  compliance: {
    label: 'compliance',
    permissions: ['screening:review'],
    scopes: ['region:SEAsia'],
  },
};

export const DEFAULT_TEMPLATE = {
  id: 'CT_TH',
  countryCode: 'TH',
  countryName: 'Thailand',
  currency: 'THB',
  timeZone: 'Asia/Bangkok',
  publicationMinDays: 3,
  langs: ['zh-CN', 'en'],
  approvalFlowId: 'AF_SINGLE',
  qualificationRequired: {
    'civil-works': ['business-registration', 'construction-license', 'hse-certificate'],
    equipment: ['business-registration', 'manufacturer-authorisation', 'iso-9001'],
  },
  workweek: [1, 2, 3, 4, 5],
  holidays: [],
};

export function seed() {
  const c = (name) => collection(name);
  if (c('countryTemplates').length) return { seeded: false };

  c('countryTemplates').push(structuredClone(DEFAULT_TEMPLATE));
  c('approvalFlows').push({
    id: 'AF_SINGLE', name: 'Single-level approval (demo)',
    steps: [{ role: 'buyer', order: 1 }],
  });
  c('systemParameters').push(
    { key: 'otp.ttlSeconds', value: 300 },
    { key: 'session.timeoutMinutes', value: 60 },
    { key: 'password.minLength', value: 10 },
    { key: 'retention.days', value: 180 },
    { key: 'evaluation.minValidBids', value: 3 },
    { key: 'evaluation.weights', value: { technical: 40, commercial: 30, price: 30 } },
    { key: 'evaluation.trimExtremes', value: true },
    { key: 'demo.exchangeRate.THB', value: 1 },
  );
  c('orgUnits').push(
    { id: 'ORG_R', level: 'region', code: 'SEAsia', name: 'Southeast Asia' },
    { id: 'ORG_C', level: 'country', code: 'TH', name: 'Thailand', parent: 'ORG_R' },
    { id: 'ORG_P', level: 'project', code: 'P001', name: 'Bangkok Plant Package', parent: 'ORG_C' },
  );
  c('materialCategories').push(
    { code: 'civil-works', name: 'Civil works', hsCode: '9406.00', controlled: false },
    { code: 'equipment', name: 'Packaged equipment', hsCode: '8419.89', controlled: false },
  );
  c('budgetApprovals').push({
    id: 'BA_001', ref: 'BA-2026-TH-001', amount: 10000000, currency: 'THB',
    scope: 'P001', status: 'APPROVED',
  });
  c('rateSnapshots').push({ date: utcNow().slice(0, 10), base: 'THB', rates: { THB: 1 }, source: 'demo-fixed' });

  c('screeningLists').push(
    { id: 'SL_BLACK', name: 'Group blacklist (demo digest)', type: 'GROUP_BLACKLIST', matchKey: 'ID-BLACK-001', active: true },
    { id: 'SL_SANCTION', name: 'Sanction list (demo)', type: 'SANCTION', matchKey: 'Blacklisted Demo Co', active: true },
    { id: 'SL_RESTRICTED', name: 'Restricted party list (demo)', type: 'RESTRICTED', matchKey: 'TH-RESTRICTED-002', active: true },
  );

  const suppliers = [
    ['SUP_001', 'Alpha Construction Co., Ltd.', 'Alpha Construction', 'company', 'TH', ['civil-works'], 'ID-ALPHA-001', 'APPROVED'],
    ['SUP_002', 'Beta Equipment Co., Ltd.', 'Beta Equipment', 'company', 'TH', ['equipment'], 'ID-BETA-002', 'APPROVED'],
    ['SUP_003', 'Blacklisted Demo Co', 'Blacklisted Demo', 'company', 'TH', ['civil-works'], 'ID-BLACK-001', 'DRAFT'],
    ['SUP_004', 'Gamma Works Partnership', 'Gamma Works', 'partnership', 'TH', ['civil-works'], 'ID-GAMMA-004', 'APPROVED'],
    ['SUP_005', 'Delta Systems Co., Ltd.', 'Delta Systems', 'company', 'TH', ['equipment'], 'ID-DELTA-005', 'APPROVED'],
  ];
  for (const [id, name, nameEn, entityType, country, categories, idNumber, admissionStatus] of suppliers) {
    c('suppliers').push({
      id, name, nameEn, entityType, country, categories, idNumber,
      admissionStatus, admissionLevel: 'ACTIVE',
      screeningStatus: admissionStatus === 'APPROVED' ? 'PASS' : 'NOT_SCREENED',
      contactName: `Contact ${nameEn}`, contactEmail: `${id.toLowerCase()}@example.com`,
      contactPhone: '0812345678', qualificationDocs: [],
      bankAccount: null, status: admissionStatus === 'APPROVED' ? 'ACTIVE' : 'DRAFT',
      createdAt: utcNow(),
    });
  }

  const experts = [
    ['EXP_001', 'Expert One', 'civil-works'],
    ['EXP_002', 'Expert Two', 'equipment'],
    ['EXP_003', 'Expert Three', 'civil-works'],
    ['EXP_004', 'Expert Four', 'equipment'],
    ['EXP_005', 'Expert Five', 'civil-works'],
  ];
  for (const [id, name, specialty] of experts) {
    c('experts').push({
      id, name, email: `${id.toLowerCase()}@example.com`, specialty,
      conflicts: [], status: 'ACTIVE', idNumber: `CID-${id}`,
    });
  }

  const users = [
    ['USR_BUYER', 'buyer@example.com', 'Demo@12345', 'buyer', null, null],
    ['USR_SUPPLIER', 'alpha@example.com', 'Demo@12345', 'supplier', 'SUP_001', null],
    ['USR_EXPERT', 'expert@example.com', 'Demo@12345', 'expert', null, 'EXP_001'],
    ['USR_SUPERVISOR', 'supervisor@example.com', 'Demo@12345', 'supervisor', null, null],
    ['USR_ADMIN', 'admin@example.com', 'Demo@12345', 'admin', null, null],
    ['USR_COMPLIANCE', 'compliance@example.com', 'Demo@12345', 'compliance', null, null],
  ];
  for (const [id, email, password, role, supplierId, expertId] of users) {
    c('users').push({
      id, email, displayName: email.split('@')[0],
      passwordHash: hashPassword(password), mfaEnabled: role !== 'supplier',
      mfaSecret: 'DEMOSECRET', status: 'ACTIVE', roles: [role], supplierId, expertId,
    });
  }

  c('privacyConsents').push();
  c('privacyConsents').pop();
  persist();
  return { seeded: true };
}

export function hashPassword(password) {
  return crypto.createHash('sha256').update(`demo-salt:${password}`).digest('hex');
}

export function getTemplate(countryCode = 'TH') {
  return collection('countryTemplates').find((t) => t.countryCode === countryCode) || DEFAULT_TEMPLATE;
}

export function getParam(key, fallback) {
  const p = collection('systemParameters').find((x) => x.key === key);
  return p ? p.value : fallback;
}

export function setParam(key, value) {
  const p = collection('systemParameters').find((x) => x.key === key);
  if (p) p.value = value;
  else collection('systemParameters').push({ key, value });
  persist();
}

export function newId(name, prefix) {
  return nextId(name, prefix);
}
