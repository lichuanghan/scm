import crypto from 'node:crypto';
import { collection, nextId, persist } from '../common/store.js';
import { audit, evidencePackage } from '../common/audit.js';
import { AppError, Codes, assert } from '../common/response.js';
import { utcNow, localToUtc, displayMoment } from '../common/time.js';
import { t } from '../common/i18n.js';
import { getTemplate } from '../config/config.js';
import { budgetApproval as budgetPort } from '../integration/adapters.js';
import { screen } from '../screening/screeningService.js';
import { assertEligibleForBid, getSupplier } from '../supplier/supplierService.js';
import { requestApproval, decideApproval } from '../config/approval.js';

const DEMO_KEY = crypto.createHash('sha256').update('overseas-mvp-demo-bid-key').digest();

const ALLOWED = {
  DRAFT: ['APPROVED'],
  APPROVED: ['ANNOUNCED'],
  ANNOUNCED: ['BID_OPEN', 'SUSPENDED'],
  BID_OPEN: ['OPENED', 'SUSPENDED'],
  OPENED: ['EVALUATING'],
  EVALUATING: ['AWARD_PENDING'],
  AWARD_PENDING: ['AWARDED', 'EVALUATING'],
  AWARDED: ['PUBLISHED'],
  PUBLISHED: ['CLOSED'],
  SUSPENDED: ['BID_OPEN'],
};

function transition(project, to, actor, action) {
  assert(ALLOWED[project.status]?.includes(to), Codes.INVALID_TRANSITION,
    `Illegal transition ${project.status} -> ${to}`, 409, { from: project.status, to });
  const from = project.status;
  project.status = to;
  audit({ actor, action: action || `PROJECT_${to}`, entity: 'project', entityId: project.id,
    details: { from, to } });
  return project;
}

function encrypt(content) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DEMO_KEY, iv);
  const enc = Buffer.concat([cipher.update(String(content), 'utf8'), cipher.final()]);
  return {
    cipherBase64: enc.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

function decrypt(bid) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', DEMO_KEY, Buffer.from(bid.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(bid.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(bid.cipherBase64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export function getProject(id) {
  const p = collection('projects').find((x) => x.id === id);
  assert(p, Codes.NOT_FOUND, 'Project not found', 404);
  return p;
}

export function createPurchaseRequest(payload, actor = 'buyer') {
  const approval = budgetPort.getApproval(payload.budgetRef);
  assert(approval && approval.status === 'APPROVED', Codes.VALIDATION,
    'Budget approval reference is invalid', 400, { budgetRef: payload.budgetRef });
  const pr = {
    id: nextId('pr', 'PR'), budgetRef: payload.budgetRef,
    title: payload.title, category: payload.category,
    method: payload.method || 'open', sourceMode: payload.sourceMode || 'local',
    amount: payload.amount || 0, currency: payload.currency || 'THB',
    status: 'DRAFT', createdAt: utcNow(), createdBy: actor,
  };
  collection('purchaseRequests').push(pr);
  audit({ actor, action: 'PURCHASE_REQUEST_CREATED', entity: 'purchaseRequest', entityId: pr.id });
  persist();
  return pr;
}

/** PLT-03: a new project copies the whole country-template snapshot. */
export function createProject(payload, actor = 'buyer') {
  const template = getTemplate(payload.countryCode || 'TH');
  const pr = payload.purchaseRequestId
    ? collection('purchaseRequests').find((x) => x.id === payload.purchaseRequestId)
    : null;
  const project = {
    id: nextId('project', 'P'),
    code: payload.code || `PRJ-${Date.now()}`,
    name: payload.name, nameEn: payload.nameEn || payload.name,
    countryCode: template.countryCode, currency: template.currency,
    timeZone: template.timeZone, publicationMinDays: template.publicationMinDays,
    templateSnapshot: structuredClone(template),
    purchaseRequestId: pr?.id || null, budgetRef: pr?.budgetRef || null,
    method: payload.method || pr?.method || 'open',
    sourceMode: payload.sourceMode || pr?.sourceMode || 'local',
    category: payload.category || pr?.category || 'civil-works',
    packages: [], status: 'DRAFT', createdAt: utcNow(), createdBy: actor,
    deadlineUtc: null, openingUtc: null, winnerSupplierId: null,
  };
  collection('projects').push(project);
  audit({ actor, action: 'PROJECT_CREATED', entity: 'project', entityId: project.id,
    details: { templateId: template.id, snapshot: template.countryCode } });
  persist();
  return project;
}

export function addPackage(projectId, payload, actor = 'buyer') {
  const project = getProject(projectId);
  const pkg = {
    id: nextId('pkg', 'PKG'), projectId, name: payload.name, category: payload.category,
    items: payload.items || [], estimatedAmount: payload.estimatedAmount || 0,
    status: 'ACTIVE',
  };
  project.packages.push(pkg);
  audit({ actor, action: 'PACKAGE_CREATED', entity: 'project', entityId: projectId,
    details: { packageId: pkg.id } });
  persist();
  return pkg;
}

export function approveProject(projectId, actor = 'buyer') {
  const project = getProject(projectId);
  const approval = requestApproval({ entityType: 'project', entityId: projectId,
    countryCode: project.countryCode, amount: project.amount || 0, actor });
  const decision = decideApproval(approval.id, 'APPROVE', actor, 'Demo single-level approval');
  if (decision.status !== 'APPROVED') throw new AppError(Codes.CONFLICT, 'Project not approved', 409);
  transition(project, 'APPROVED', actor, 'PROJECT_APPROVED');
  persist();
  return project;
}

export function setSchedule(projectId, { deadlineLocal, openingLocal }, actor = 'buyer') {
  const project = getProject(projectId);
  if (deadlineLocal) project.deadlineUtc = localToUtc(deadlineLocal, project.timeZone);
  if (openingLocal) project.openingUtc = localToUtc(openingLocal, project.timeZone);
  audit({ actor, action: 'SCHEDULE_SET', entity: 'project', entityId: projectId,
    details: { deadlineUtc: project.deadlineUtc, openingUtc: project.openingUtc, zone: project.timeZone } });
  persist();
  return {
    deadline: displayMoment(project.deadlineUtc, project.timeZone),
    opening: displayMoment(project.openingUtc, project.timeZone),
  };
}

export function publishTenderDocuments(projectId, documents, actor = 'buyer') {
  const project = getProject(projectId);
  assert(project.status === 'APPROVED', Codes.INVALID_TRANSITION, 'Project must be approved first', 409);
  for (const d of documents || []) {
    assert(d.i18n?.['zh-CN'] && d.i18n?.en, Codes.VALIDATION,
      'Tender documents require both zh-CN and en versions', 400);
  }
  project.tenderDocuments = documents.map((d) => ({
    id: nextId('doc', 'DOC'), i18n: d.i18n, version: 1, publishedAt: utcNow(), immutable: true,
  }));
  transition(project, 'ANNOUNCED', actor, 'TENDER_DOCUMENTS_PUBLISHED');
  persist();
  return project.tenderDocuments;
}

export function createDocumentChange(projectId, documentId, payload, actor = 'buyer') {
  const project = getProject(projectId);
  const original = project.tenderDocuments?.find((d) => d.id === documentId);
  assert(original, Codes.NOT_FOUND, 'Tender document not found', 404);
  const change = {
    id: nextId('chg', 'CHG'), projectId, documentId,
    type: payload.type || 'clarification', i18n: payload.i18n,
    at: utcNow(), actor,
  };
  collection('documentChanges').push(change);
  audit({ actor, action: 'TENDER_DOCUMENT_CHANGE', entity: 'project', entityId: projectId,
    details: { documentId, changeId: change.id, immutableOriginal: true } });
  persist();
  return change;
}

export function openBidding(projectId, actor = 'buyer') {
  const project = getProject(projectId);
  transition(project, 'BID_OPEN', actor, 'BIDDING_OPENED');
  persist();
  return project;
}

export function inviteSuppliers(projectId, supplierIds, actor = 'buyer') {
  const project = getProject(projectId);
  const invited = [];
  for (const id of supplierIds) {
    const supplier = getSupplier(id);
    assertEligibleForBid(supplier.id);
    invited.push({ supplierId: id, at: utcNow() });
  }
  project.invitations = invited;
  audit({ actor, action: 'SUPPLIERS_INVITED', entity: 'project', entityId: projectId,
    details: { supplierIds } });
  persist();
  return invited;
}

/**
 * SRC-07 / AC-3 / AC-6: eligibility -> mandatory screening node #2 -> encrypted upload
 * -> project-time-zone deadline guard -> idempotent submission.
 */
export function submitBid({ projectId, packageId, supplierId, content, priceDetail, idempotencyKey }, actor = supplierId, now = utcNow(), locale = 'en') {
  const project = getProject(projectId);
  assert(['BID_OPEN', 'ANNOUNCED'].includes(project.status), Codes.INVALID_TRANSITION,
    'Bidding is not open', 409);
  if (idempotencyKey) {
    const existing = collection('bids').find((b) => b.idempotencyKey === idempotencyKey);
    if (existing) return existing;
  }
  const supplier = assertEligibleForBid(supplierId);
  const screening = screen({
    entityType: 'BID', entityId: `${projectId}:${supplierId}`, node: 'BID_QUALIFICATION', actor,
    attrs: { name: supplier.name, idNumber: supplier.idNumber, country: supplier.country },
  });
  if (screening.hit) {
    throw new AppError(Codes.SCREENING_HIT, t('supplier.screening.blocked', {}, locale), 403,
      { screeningRecordId: screening.id, matches: screening.matches });
  }
  if (project.deadlineUtc && Date.parse(now) > Date.parse(project.deadlineUtc)) {
    const message = t('msg.bid.late.detail', {
      deadline: displayMoment(project.deadlineUtc, project.timeZone).local,
      zone: project.timeZone,
    }, locale);
    audit({ actor, action: 'BID_REJECTED_LATE', entity: 'project', entityId: projectId,
      details: { now, deadlineUtc: project.deadlineUtc } });
    throw new AppError(Codes.BID_DEADLINE_PASSED, message, 400,
      { deadlineUtc: project.deadlineUtc, zone: project.timeZone });
  }
  const cipher = encrypt(content ?? '');
  const sha256 = crypto.createHash('sha256').update(String(content ?? '')).digest('hex');
  const bid = {
    id: nextId('bid', 'BID'), projectId, packageId, supplierId,
    status: 'ENCRYPTED_SUBMITTED', ...cipher,
    cipherObjectKey: `minio://${project.countryCode.toLowerCase()}/bids/${projectId}/${supplierId}.enc`,
    sha256, size: Buffer.byteLength(String(content ?? '')),
    submittedAt: now, idempotencyKey: idempotencyKey || null,
    plainContent: null, priceDetail,
  };
  collection('bids').push(bid);
  audit({ actor, action: 'BID_SUBMITTED_ENCRYPTED', entity: 'bid', entityId: bid.id,
    details: { projectId, sha256, size: bid.size } });
  persist();
  return bid;
}

export function withdrawBid(bidId, actor = 'supplier') {
  const bid = collection('bids').find((b) => b.id === bidId);
  assert(bid, Codes.NOT_FOUND, 'Bid not found', 404);
  const project = getProject(bid.projectId);
  assert(bid.status === 'ENCRYPTED_SUBMITTED', Codes.CONFLICT, 'Bid cannot be withdrawn in its current state', 409);
  assert(!project.deadlineUtc || Date.now() < Date.parse(project.deadlineUtc), Codes.BID_DEADLINE_PASSED,
    'Bids cannot be withdrawn after the deadline', 400);
  bid.status = 'WITHDRAWN';
  audit({ actor, action: 'BID_WITHDRAWN', entity: 'bid', entityId: bidId });
  persist();
  return bid;
}

/** SRC-08 / AC-7: local-zone opening, decryption and immutable opening record. */
export function openBids(projectId, actor = 'buyer', now = utcNow()) {
  const project = getProject(projectId);
  assert(['BID_OPEN', 'ANNOUNCED', 'OPENED'].includes(project.status), Codes.INVALID_TRANSITION,
    'Project is not in an openable state', 409);
  if (project.status !== 'OPENED') transition(project, 'OPENED', actor, 'BID_OPENING');
  const bids = collection('bids').filter((b) => b.projectId === projectId && b.status === 'ENCRYPTED_SUBMITTED');
  const lines = bids.map((b) => {
    let decrypted = null;
    let decryptOk = false;
    try { decrypted = decrypt(b); decryptOk = true; } catch { decryptOk = false; }
    b.status = 'OPENED_DECRYPTED';
    b.plainContent = null; // plaintext is never stored
    return { bidId: b.id, supplierId: b.supplierId, sha256: b.sha256, decryptOk, previewLength: decrypted?.length || 0 };
  });
  const record = {
    id: nextId('opening', 'OPR'), projectId,
    openedAtUtc: now,
    openedAtLocal: displayMoment(now, project.timeZone).local,
    zone: project.timeZone, lines, operator: actor,
  };
  collection('openingRecords').push(record);
  audit({ actor, action: 'BID_OPENING_RECORDED', entity: 'project', entityId: projectId,
    details: { recordId: record.id, count: lines.length } });
  const pkg = evidencePackage({ name: 'Bid opening evidence', entity: 'project', entityId: projectId,
    auditIds: collection('auditLogs').filter((a) => a.entityId === projectId).map((a) => a.id),
    fileHashes: lines.map((l) => l.sha256), actor });
  persist();
  return { record, evidencePackageId: pkg.id };
}

export function beginEvaluation(projectId, actor = 'buyer') {
  const project = getProject(projectId);
  transition(project, 'EVALUATING', actor, 'EVALUATION_STARTED');
  persist();
  return project;
}

export function proposeAward(projectId, winnerSupplierId, actor = 'buyer') {
  const project = getProject(projectId);
  assert(['EVALUATING', 'AWARD_PENDING'].includes(project.status), Codes.INVALID_TRANSITION,
    'Evaluation must be completed before award', 409);
  if (project.status === 'EVALUATING') transition(project, 'AWARD_PENDING', actor, 'AWARD_PROPOSED');
  project.winnerSupplierId = winnerSupplierId;
  const approval = requestApproval({ entityType: 'award', entityId: projectId,
    countryCode: project.countryCode, amount: project.amount || 0, actor });
  audit({ actor, action: 'AWARD_PROPOSED', entity: 'project', entityId: projectId,
    details: { winnerSupplierId, approvalId: approval.id } });
  persist();
  return { project, approvalId: approval.id };
}

export function approveAward(approvalId, actor = 'buyer') {
  const approval = decideApproval(approvalId, 'APPROVE', actor, 'Demo award approval');
  const project = getProject(approval.entityId);
  transition(project, 'AWARDED', actor, 'AWARD_APPROVED');
  persist();
  return { project, approval };
}

export function publishAwardedProject(projectId, actor = 'buyer') {
  const project = getProject(projectId);
  transition(project, 'PUBLISHED', actor, 'AWARD_PUBLISHED');
  persist();
  return project;
}

export function fileObjection(projectId, payload, actor = 'supplier') {
  const project = getProject(projectId);
  const objection = {
    id: nextId('obj', 'OBJ'), projectId, raisedBy: actor,
    reason: payload.reason, at: utcNow(), status: 'RECEIVED',
    suspendAward: Boolean(payload.suspendAward), answer: null,
  };
  collection('objections').push(objection);
  if (objection.suspendAward && project.status === 'AWARD_PENDING') {
    transition(project, 'SUSPENDED', actor, 'AWARD_SUSPENDED_BY_OBJECTION');
  }
  audit({ actor, action: 'OBJECTION_FILED', entity: 'project', entityId: projectId,
    details: { objectionId: objection.id } });
  persist();
  return objection;
}

export function answerObjection(objectionId, answer, actor = 'buyer') {
  const objection = collection('objections').find((o) => o.id === objectionId);
  assert(objection, Codes.NOT_FOUND, 'Objection not found', 404);
  objection.answer = answer;
  objection.status = 'ANSWERED';
  objection.answeredAt = utcNow();
  audit({ actor, action: 'OBJECTION_ANSWERED', entity: 'objection', entityId: objectionId });
  persist();
  return objection;
}

export function projectStatus(id) {
  return getProject(id).status;
}
