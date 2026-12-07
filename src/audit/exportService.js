import { collection, nextId, persist } from '../common/store.js';
import { audit } from '../common/audit.js';
import { AppError, Codes, assert } from '../common/response.js';
import { utcNow } from '../common/time.js';
import { guardExport, publicFields } from '../common/dataGuard.js';
import { resultSummary as resultSummaryPort } from '../integration/adapters.js';
import { getProject } from '../sourcing/sourcingService.js';
import { getSupplier } from '../supplier/supplierService.js';

/** Only PUBLIC fields may enter the domestic summary (design §6.3 / AC-12). */
export function buildResultSummary(projectId) {
  const project = getProject(projectId);
  const supplier = project.winnerSupplierId ? getSupplier(project.winnerSupplierId) : null;
  return {
    id: project.id,
    projectName: project.nameEn,
    countryCode: project.countryCode,
    category: project.category,
    amount: project.amount || 0,
    savingsRate: project.savingsRate || 0,
    supplierName: supplier?.nameEn || null,
    admissionStatus: supplier?.admissionStatus || null,
    contactName: supplier?.contactName || null,
    contactEmail: supplier?.contactEmail || null,
    idNumber: supplier?.idNumber || null,
    bankAccount: supplier?.bankAccount || null,
    priceDetail: supplier ? 'forbidden-bid-price-detail' : null,
  };
}

export function exportResultSummary(projectId, requestedFields, {
  actor = 'system', purpose = 'domestic-summary', locale = 'en',
} = {}) {
  const row = buildResultSummary(projectId);
  const guarded = guardExport([row], requestedFields || publicFields('resultSummary'),
    { model: 'resultSummary', actor, purpose, locale });
  const record = resultSummaryPort.export(guarded.rows[0]);
  audit({ actor, action: 'RESULT_SUMMARY_EXPORTED', entity: 'project', entityId: projectId,
    details: { fields: guarded.includedFields, exportId: record.id } });
  persist();
  return record;
}

/** Two-person rule: admin requests, supervisor or business approver decides. */
export function requestExportApproval({ entityType, entityId, reason }, actor = 'system') {
  assert(reason, Codes.VALIDATION, 'Export reason is required', 400);
  const approval = {
    id: nextId('expapr', 'EXP'), entityType, entityId, reason,
    requestedBy: actor, requestedAt: utcNow(), status: 'PENDING', approver: null,
  };
  collection('exportApprovals').push(approval);
  audit({ actor, action: 'EXPORT_APPROVAL_REQUESTED', entity: entityType, entityId,
    details: { approvalId: approval.id, reason } });
  persist();
  return approval;
}

export function decideExportApproval(approvalId, decision, actor) {
  const approval = collection('exportApprovals').find((a) => a.id === approvalId);
  assert(approval, Codes.NOT_FOUND, 'Export approval not found', 404);
  assert(approval.requestedBy !== actor, Codes.CONFLICT, 'Two-person rule: requester cannot approve', 409);
  approval.status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  approval.approver = actor;
  approval.decidedAt = utcNow();
  audit({ actor, action: 'EXPORT_APPROVAL_DECIDED', entity: approval.entityType,
    entityId: approval.entityId, details: { approvalId, decision } });
  persist();
  return approval;
}

export function exportEvidencePackage(packageId, approvalId, actor = 'system') {
  const pkg = collection('evidencePackages').find((p) => p.id === packageId);
  assert(pkg, Codes.NOT_FOUND, 'Evidence package not found', 404);
  const approval = collection('exportApprovals').find((a) => a.id === approvalId);
  assert(approval && approval.status === 'APPROVED', Codes.FORBIDDEN,
    'An approved export approval is required', 403);
  audit({ actor, action: 'EVIDENCE_EXPORTED', entity: pkg.entity, entityId: pkg.entityId,
    details: { packageId, approvalId } });
  persist();
  return { ...pkg, exportedAt: utcNow(), exportedBy: actor, approvalId };
}
