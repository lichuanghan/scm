import express from 'express';
import { ok, wrap, AppError, Codes } from './common/response.js';
import { collection, resetStore } from './common/store.js';
import { t, messages, missingKeys, availableLanguages } from './common/i18n.js';
import { displayMoment, utcNow } from './common/time.js';
import { seed, getTemplate, getParam, setParam } from './config/config.js';
import { classificationReport } from './common/dataclass.js';
import { guardObject } from './common/dataGuard.js';
import {
  authenticate, issueOtp, verifyOtp, verifyMfa, requirePermission,
  requireSupervisor, requireAdmin, hasPermission, demoMfaCode,
} from './iam/auth.js';
import { ROLES } from './config/config.js';
import {
  registerSupplier, submitQualifications, approveAdmission, listSuppliers,
  getSupplier, assertEligibleForBid, collectBankAccount,
} from './supplier/supplierService.js';
import { manualReview } from './screening/screeningService.js';
import {
  createPurchaseRequest, createProject, addPackage, approveProject, setSchedule,
  publishTenderDocuments, createDocumentChange, openBidding, inviteSuppliers,
  submitBid, withdrawBid, openBids, beginEvaluation, proposeAward, approveAward,
  publishAwardedProject, fileObjection, answerObjection, getProject,
} from './sourcing/sourcingService.js';
import {
  publishAnnouncement, listAnnouncements, getAnnouncement, downloadAttachment, publicationView,
} from './portal/portalService.js';
import {
  extractExperts, formCommittee, checkIn, submitScores, aggregate, generateReport, guardedScoreSheets,
} from './review/reviewService.js';
import * as supervision from './supervision/supervisionService.js';
import {
  exportResultSummary, requestExportApproval, decideExportApproval, exportEvidencePackage,
  buildResultSummary,
} from './audit/exportService.js';
import { auditList } from './common/audit.js';
import { blacklistSync, orgSync, materialSync, referenceData } from './integration/adapters.js';

const router = express.Router();

function locale(req) {
  const header = String(req.get('accept-language') || 'en');
  if (header.startsWith('zh')) return 'zh-CN';
  return 'en';
}

function actor(req) {
  return req.user?.email || 'anonymous';
}

/** Read-model endpoints require a session but expose whitelisted fields only. */
function requireUser(req, _res, next) {
  if (!req.user) return next(new AppError(Codes.UNAUTHORIZED, 'Not authenticated', 401));
  next();
}

/** Read-only / config-only roles cannot write business data even on public endpoints. */
function denyReadOnlyRoles(req, _res, next) {
  if (req.user?.roles.some((r) => ['supervisor', 'admin', 'compliance'].includes(r))) {
    return next(new AppError(Codes.FORBIDDEN, 'This role cannot write business data', 403));
  }
  next();
}

router.get('/health', (_req, res) => res.json(ok({ status: 'UP', at: utcNow() })));

// ---------- i18n ----------
router.get('/i18n/messages', (req, res) => {
  const lang = ['zh-CN', 'en'].includes(req.query.lang) ? req.query.lang : 'en';
  res.json(ok({ lang, bundle: messages(lang) }));
});
router.get('/i18n/missing-keys', requireAdmin, (_req, res) =>
  res.json(ok({ keys: missingKeys(), languages: availableLanguages() })));

// ---------- auth ----------
router.post('/auth/login', wrap((req, res) => {
  const user = authenticate(req.body?.email, req.body?.password);
  const otp = issueOtp(user);
  res.json(ok({ step: 'OTP_REQUIRED', email: user.email, ...otp }));
}));
router.post('/auth/otp', wrap((req, res) => {
  const result = verifyOtp(req.body?.email, req.body?.otp);
  res.json(ok(result));
}));
router.post('/auth/mfa/verify', wrap((req, res) => {
  const result = verifyMfa(req.body?.pendingToken, req.body?.code);
  res.json(ok({ ...result, demoMfaCode: demoMfaCode() }));
}));
router.get('/auth/me', (req, res) => {
  if (!req.user) throw new AppError(Codes.UNAUTHORIZED, 'Not authenticated', 401);
  res.json(ok({ id: req.user.id, email: req.user.email, roles: req.user.roles,
    permissions: req.user.roles.flatMap((r) => ROLES[r]?.permissions || []), mfa: req.user._mfa }));
});

// ---------- config / models ----------
router.get('/config/params', requireAdmin, (_req, res) =>
  res.json(ok({ countryTemplates: [getTemplate('TH')], parameters: {
    otpTtl: getParam('otp.ttlSeconds'), minValidBids: getParam('evaluation.minValidBids'),
    weights: getParam('evaluation.weights'),
  } })));
router.post('/config/params', requireAdmin, wrap((req, res) => {
  setParam(req.body.key, req.body.value);
  res.json(ok({ key: req.body.key, value: req.body.value }));
}));
router.get('/config/classification', (_req, res) => res.json(ok(classificationReport())));

// ---------- read models for the Vue SPA (whitelisted fields only) ----------
router.get('/config/template', (_req, res) => res.json(ok(getTemplate('TH'))));
router.get('/projects', requireUser, (_req, res) => {
  const list = collection('projects').map((p) => ({
    id: p.id, code: p.code, name: p.name, nameEn: p.nameEn, status: p.status,
    countryCode: p.countryCode, currency: p.currency, timeZone: p.timeZone,
    method: p.method, sourceMode: p.sourceMode, category: p.category,
    budgetRef: p.budgetRef, amount: p.amount,
    publicationMinDays: p.publicationMinDays,
    deadline: p.deadlineUtc ? displayMoment(p.deadlineUtc, p.timeZone) : null,
    opening: p.openingUtc ? displayMoment(p.openingUtc, p.timeZone) : null,
    winnerSupplierId: p.winnerSupplierId || null,
    packageCount: p.packages?.length || 0,
  }));
  res.json(ok(list));
});
router.get('/experts', requireUser, (req, res) => {
  const list = collection('experts').map((e) =>
    guardObject(e, 'expert', { actor: req.user?.email || 'anonymous', purpose: 'review' }));
  res.json(ok(list));
});
router.get('/bids', requireUser, (req, res) => {
  const list = collection('bids')
    .filter((b) => !req.query.projectId || b.projectId === req.query.projectId)
    .map((b) => ({
      id: b.id, projectId: b.projectId, packageId: b.packageId, supplierId: b.supplierId,
      status: b.status, submittedAt: b.submittedAt, sha256: b.sha256, size: b.size,
      cipherPreview: String(b.cipherBase64 || '').slice(0, 24),
      cipherObjectKey: '[FORBIDDEN - withheld by model class]',
    }));
  res.json(ok(list));
});
router.get('/reviews/:id/state', requireUser, (req, res) => {
  const pid = req.params.id;
  const pick = (name) => collection(name).filter((x) => x.projectId === pid);
  res.json(ok({
    extractionRecords: pick('extractionRecords'),
    committees: pick('committees'),
    checkIns: pick('checkIns'),
    scoreSheets: guardedScoreSheets(pid, req.user?.email || 'anonymous'),
    aggregations: pick('aggregations'),
    reviewReports: pick('reviewReports'),
  }));
});

// ---------- suppliers ----------
router.post('/suppliers', denyReadOnlyRoles, wrap((req, res) =>
  res.json(ok(registerSupplier(req.body, actor(req))))));
router.post('/suppliers/:id/qualifications', requirePermission('supplier:self-write'), wrap((req, res) =>
  res.json(ok(submitQualifications(req.params.id, req.body.documents, actor(req), locale(req))))));
router.post('/suppliers/:id/submit', requirePermission('supplier:admit') , wrap((req, res) => {
  const result = approveAdmission(req.params.id, actor(req), locale(req));
  res.json(ok({ ...result, message: t(result.messageKey, {}, locale(req)) }));
}));
router.get('/suppliers', (req, res) => {
  const list = listSuppliers({ country: req.query.country, category: req.query.category,
    admissionStatus: req.query.admissionStatus });
  res.json(ok(list.map((s) => ({
    id: s.id, name: s.name, nameEn: s.nameEn, country: s.country,
    categories: s.categories, admissionStatus: s.admissionStatus, admissionLevel: s.admissionLevel,
  }))));
});
router.get('/suppliers/:id', wrap((req, res) => {
  const s = getSupplier(req.params.id);
  const restrictedView = hasPermission(req.user, 'buyer') || hasPermission(req.user, 'supervisor');
  const out = {
    id: s.id, name: s.name, nameEn: s.nameEn, country: s.country, categories: s.categories,
    admissionStatus: s.admissionStatus, screeningStatus: s.screeningStatus,
    qualificationDocs: s.qualificationDocs?.length || 0,
  };
  if (restrictedView) {
    out.contactName = `${String(s.contactName)[0]}***`;
    out.contactEmail = String(s.contactEmail).replace(/^(.).*(@.*)$/, '$1***$2');
  }
  res.json(ok(out));
}));
router.post('/suppliers/:id/bank', requirePermission('supplier:admit'), wrap((req, res) =>
  res.json(ok(collectBankAccount(req.params.id, req.body.bankAccount, actor(req))))));
router.post('/screening/:id/review', requirePermission('screening:review'), wrap((req, res) =>
  res.json(ok(manualReview(req.params.id, req.body.decision, actor(req), req.body.reason)))));

// ---------- sourcing ----------
router.post('/purchase-requests', requirePermission('purchase-request:write'), wrap((req, res) =>
  res.json(ok(createPurchaseRequest(req.body, actor(req))))));
router.post('/projects', requirePermission('project:write'), wrap((req, res) =>
  res.json(ok(createProject(req.body, actor(req))))));
router.post('/projects/:id/packages', requirePermission('project:write'), wrap((req, res) =>
  res.json(ok(addPackage(req.params.id, req.body, actor(req))))));
router.post('/projects/:id/approve', requirePermission('project:write'), wrap((req, res) =>
  res.json(ok(approveProject(req.params.id, actor(req))))));
router.post('/projects/:id/schedule', requirePermission('project:write'), wrap((req, res) =>
  res.json(ok(setSchedule(req.params.id, req.body, actor(req))))));
router.post('/projects/:id/documents', requirePermission('tender:write'), wrap((req, res) =>
  res.json(ok(publishTenderDocuments(req.params.id, req.body.documents, actor(req))))));
router.post('/projects/:id/changes', requirePermission('tender:write'), wrap((req, res) =>
  res.json(ok(createDocumentChange(req.params.id, req.body.documentId, req.body, actor(req))))));
router.post('/projects/:id/invite', requirePermission('invitation:write'), wrap((req, res) =>
  res.json(ok(inviteSuppliers(req.params.id, req.body.supplierIds, actor(req))))));
router.post('/projects/:id/open-bidding', requirePermission('bid:open'), wrap((req, res) =>
  res.json(ok(openBidding(req.params.id, actor(req))))));
router.post('/bids', requirePermission('bid:write'), wrap((req, res) =>
  res.json(ok(submitBid({ ...req.body, supplierId: req.user.supplierId || req.body.supplierId },
    actor(req), req.body.now || utcNow(), locale(req))))));
router.post('/bids/:id/withdraw', requirePermission('bid:write'), wrap((req, res) =>
  res.json(ok(withdrawBid(req.params.id, actor(req))))));
router.post('/projects/:id/open', requirePermission('bid:open'), wrap((req, res) =>
  res.json(ok(openBids(req.params.id, actor(req), req.body.now || utcNow())))));
router.post('/projects/:id/evaluate', requirePermission('review:conduct'), wrap((req, res) =>
  res.json(ok(beginEvaluation(req.params.id, actor(req))))));
router.post('/projects/:id/award', requirePermission('award:write'), wrap((req, res) =>
  res.json(ok(proposeAward(req.params.id, req.body.winnerSupplierId, actor(req))))));
router.post('/approvals/:id/decide', wrap((req, res) => {
  if (!hasPermission(req.user, 'award:write') && !hasPermission(req.user, 'config:write')) {
    throw new AppError(Codes.FORBIDDEN, 'Permission denied', 403);
  }
  // lazy import avoided by dynamic require of service via stored approval resolution
  res.json(ok(requireApprovalDecision(req.params.id, req.body.decision, actor(req))));
}));
router.post('/projects/:id/publish', requirePermission('announcement:write'), wrap((req, res) =>
  res.json(ok(publishAwardedProject(req.params.id, actor(req))))));
router.post('/objections', denyReadOnlyRoles, wrap((req, res) =>
  res.json(ok(fileObjection(req.body.projectId, req.body, actor(req))))));
router.post('/objections/:id/answer', requirePermission('objection:write'), wrap((req, res) =>
  res.json(ok(answerObjection(req.params.id, req.body.answer, actor(req))))));
router.get('/projects/:id', (req, res) => {
  const p = getProject(req.params.id);
  res.json(ok({
    id: p.id, code: p.code, name: p.name, nameEn: p.nameEn, status: p.status,
    countryCode: p.countryCode, currency: p.currency, timeZone: p.timeZone,
    method: p.method, sourceMode: p.sourceMode, budgetRef: p.budgetRef,
    packages: p.packages, winnerSupplierId: p.winnerSupplierId,
    deadline: displayMoment(p.deadlineUtc, p.timeZone),
    opening: displayMoment(p.openingUtc, p.timeZone),
  }));
});

// ---------- review ----------
router.post('/reviews/:id/extract', requirePermission('review:conduct'), wrap((req, res) =>
  res.json(ok(extractExperts(req.params.id, { ...req.body, actor: actor(req), locale: locale(req) })))));
router.post('/reviews/:id/committee', requirePermission('review:conduct'), wrap((req, res) =>
  res.json(ok(formCommittee(req.params.id, { ...req.body, actor: actor(req) })))));
router.post('/reviews/:id/check-in', requirePermission('review:checkin'), wrap((req, res) => {
  const expertId = req.body.expertId || req.user.expertId;
  res.json(ok(checkIn(req.params.id, expertId, { actor: actor(req), identityVerified: req.body.identityVerified !== false })));
}));
router.post('/reviews/:id/scores', requirePermission('review:score'), wrap((req, res) => {
  const expertId = req.body.expertId || req.user.expertId;
  res.json(ok(submitScores(req.params.id, expertId, req.body.scores, req.body.comment || '',
    { actor: actor(req), locale: locale(req) })));
}));
router.post('/reviews/:id/aggregate', requirePermission('review:conduct'), wrap((req, res) =>
  res.json(ok(aggregate(req.params.id, { actor: actor(req) })))));
router.post('/reviews/:id/report', requirePermission('review:conduct'), wrap((req, res) =>
  res.json(ok(generateReport(req.params.id, { actor: actor(req) })))));
router.get('/reviews/:id/scores', (req, res) =>
  res.json(ok(guardedScoreSheets(req.params.id, actor(req)))));

// ---------- portal ----------
router.get('/announcements', (req, res) =>
  res.json(ok(listAnnouncements({ type: req.query.type, locale: locale(req), actor: actor(req) }))));
router.get('/announcements/:id', (req, res) =>
  res.json(ok(getAnnouncement(req.params.id, locale(req), actor(req)))));
router.post('/announcements', requirePermission('announcement:write'), wrap((req, res) =>
  res.json(ok(publishAnnouncement({ ...req.body, actor: actor(req), locale: locale(req) })))));
router.get('/download/:id', (req, res) =>
  res.json(ok(downloadAttachment(req.params.id, { actor: actor(req) }))));
router.get('/publication-records/:id', (req, res) =>
  res.json(ok(publicationView(req.params.id))));

// ---------- supervision (read-only) ----------
router.get('/supervision/overview', requireSupervisor, (_req, res) => res.json(ok(supervision.overview())));
router.get('/supervision/audit', requireSupervisor, (req, res) =>
  res.json(ok(supervision.auditTrail({ entity: req.query.entity, action: req.query.action }))));
router.get('/supervision/screening', requireSupervisor, (_req, res) =>
  res.json(ok(supervision.screeningRecords())));
router.get('/supervision/openings', requireSupervisor, (_req, res) =>
  res.json(ok(supervision.openingRecords())));
router.get('/supervision/publications', requireSupervisor, (_req, res) =>
  res.json(ok(supervision.publicationRecords())));
router.get('/supervision/evidence', requireSupervisor, (_req, res) =>
  res.json(ok(supervision.evidencePackages())));

// ---------- audit / export ----------
router.get('/audit/logs', requireAdmin, (req, res) =>
  res.json(ok(auditList({ entity: req.query.entity, action: req.query.action }))));
router.get('/result-summary/:id', (_req, res) => res.json(ok(buildResultSummary(req.params.id))));
router.post('/exports/summary', wrap((req, res) =>
  res.json(ok(exportResultSummary(req.body.projectId, req.body.fields,
    { actor: actor(req), purpose: req.body.purpose, locale: locale(req) })))));
router.post('/audit/export-approvals', wrap((req, res) =>
  res.json(ok(requestExportApproval(req.body, actor(req))))));
router.post('/audit/export-approvals/:id/decide', wrap((req, res) => {
  if (!req.user) throw new AppError(Codes.UNAUTHORIZED, 'Auth required', 401);
  res.json(ok(decideExportApproval(req.params.id, req.body.decision, actor(req))));
}));
router.get('/audit/evidence/:id', (req, res) =>
  res.json(ok(supervision.evidencePackages().find((p) => p.id === req.params.id) || null)));
router.post('/audit/exports', wrap((req, res) =>
  res.json(ok(exportEvidencePackage(req.body.packageId, req.body.approvalId, actor(req))))));

// ---------- integration mock views ----------
router.get('/integration/blacklist', requireSupervisor, (_req, res) =>
  res.json(ok(blacklistSync.fetchDigest())));
router.get('/integration/org', requireSupervisor, (_req, res) => res.json(ok(orgSync.fetchOrgTree())));
router.get('/integration/categories', requireSupervisor, (_req, res) =>
  res.json(ok(materialSync.fetchCategories())));
router.get('/integration/rates', (_req, res) => res.json(ok(referenceData.rateSnapshot())));

// ---------- demo helpers ----------
router.get('/demo/seed', (_req, res) => res.json(ok(seed())));
router.post('/demo/reset', (_req, res) => {
  resetStore();
  seed();
  res.json(ok({ reset: true }));
});
router.get('/demo/state', (_req, res) => res.json(ok({
  projects: collection('projects').length, suppliers: listSuppliers().length,
  announcements: supervision.overview().announcements, at: utcNow(),
})));

function requireApprovalDecision(approvalId, decision, actorName) {
  // Import lazily to avoid a circular dependency at module load.
  return approveAward(approvalId, actorName);
}

export default router;
