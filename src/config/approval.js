import { collection, nextId, persist } from '../common/store.js';
import { audit } from '../common/audit.js';
import { AppError, Codes } from '../common/response.js';
import { utcNow } from '../common/time.js';
import { getTemplate } from './config.js';

/** PLT-02: approval chain is resolved from the country-template snapshot. */
export function requestApproval({ entityType, entityId, countryCode = 'TH', amount = 0, actor }) {
  const template = getTemplate(countryCode);
  const flow = collection('approvalFlows').find((f) => f.id === template.approvalFlowId)
    || { steps: [{ role: 'buyer', order: 1 }] };
  const approval = {
    id: nextId('apr', 'APR'), entityType, entityId, countryCode, amount,
    steps: flow.steps.map((s) => ({ ...s, status: 'PENDING' })),
    status: 'PENDING', requestedAt: utcNow(), requestedBy: actor,
  };
  collection('approvals').push(approval);
  audit({ actor, action: 'APPROVAL_REQUESTED', entity: entityType, entityId, details: { approvalId: approval.id } });
  persist();
  return approval;
}

export function decideApproval(approvalId, decision, actor, comment = '') {
  const approval = collection('approvals').find((a) => a.id === approvalId);
  if (!approval) throw new AppError(Codes.NOT_FOUND, 'Approval not found', 404);
  if (approval.status !== 'PENDING') throw new AppError(Codes.CONFLICT, 'Approval already decided', 409);
  const step = approval.steps.find((s) => s.status === 'PENDING');
  step.status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  step.actor = actor;
  step.comment = comment;
  step.at = utcNow();
  approval.status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  approval.decidedAt = utcNow();
  audit({ actor, action: 'APPROVAL_DECIDED', entity: approval.entityType, entityId: approval.entityId,
    details: { approvalId, decision, comment } });
  persist();
  return approval;
}
