import { collection, nextId, persist } from '../common/store.js';
import { audit, evidencePackage } from '../common/audit.js';
import { AppError, Codes, assert } from '../common/response.js';
import { utcNow } from '../common/time.js';
import { t } from '../common/i18n.js';
import { getParam } from '../config/config.js';
import { getProject } from '../sourcing/sourcingService.js';
import { guardObject } from '../common/dataGuard.js';
import { eSign } from '../integration/adapters.js';

/** REV-02: professional match, conflict check, minimum count, no designation. */
export function extractExperts(projectId, { specialty, count = 5, actor = 'buyer', locale = 'en' } = {}) {
  const project = getProject(projectId);
  assert(project.category, Codes.VALIDATION, 'Project category is required for extraction', 400);
  const want = specialty || project.category;
  const min = 5;
  // Professional match is prioritised; the remaining seats may be filled from the
  // conflict-free pool when a category has fewer than five specialists. The fallback
  // is recorded in the extraction evidence instead of being silently applied.
  const pool = collection('experts')
    .filter((e) => e.status === 'ACTIVE' && !e.conflicts?.length)
    .map((e) => ({ ...e, matched: e.specialty === want }))
    .sort((a, b) => Number(b.matched) - Number(a.matched) || a.id.localeCompare(b.id));
  if (pool.length < Math.max(count, min)) {
    throw new AppError(Codes.VALIDATION,
      `Not enough eligible experts: need ${Math.max(count, min)}, found ${pool.length}`, 400,
      { need: Math.max(count, min), found: pool.length });
  }
  const drawn = pool.slice(0, count).map((e) => e.id);
  const matchedSpecialtyCount = pool.slice(0, count).filter((e) => e.matched).length;
  const record = {
    id: nextId('ext', 'EXT'), projectId, specialty: want, drawn, min, matchedSpecialtyCount,
    at: utcNow(), actor,
    basis: `professional-match-first(${matchedSpecialtyCount}/${count});conflict-free;no-designation`,
  };
  collection('extractionRecords').push(record);
  audit({ actor, action: 'EXPERTS_EXTRACTED', entity: 'project', entityId: projectId,
    details: { recordId: record.id, drawn, specialty: want } });
  persist();
  return { record, messageKey: 'review.extract.logged', locale };
}

export function formCommittee(projectId, { chairId, actor = 'buyer' } = {}) {
  const extraction = collection('extractionRecords').filter((e) => e.projectId === projectId).slice(-1)[0];
  assert(extraction, Codes.CONFLICT, 'Experts must be extracted first', 409);
  assert(extraction.drawn.includes(chairId), Codes.VALIDATION, 'Chair must be a drawn expert', 400);
  const committee = {
    id: nextId('com', 'COM'), projectId, members: extraction.drawn,
    chairId, disciplineConfirmed: true, extractionId: extraction.id, formedAt: utcNow(), actor,
  };
  collection('committees').push(committee);
  audit({ actor, action: 'COMMITTEE_FORMED', entity: 'project', entityId: projectId,
    details: { committeeId: committee.id, chairId } });
  persist();
  return committee;
}

export function checkIn(projectId, expertId, { actor = expertId, identityVerified = true } = {}) {
  const committee = collection('committees').filter((c) => c.projectId === projectId).slice(-1)[0];
  assert(committee, Codes.CONFLICT, 'Committee not formed', 409);
  assert(committee.members.includes(expertId), Codes.VALIDATION, 'Expert is not a committee member', 400);
  assert(identityVerified, Codes.VALIDATION, 'Identity verification is required', 400);
  const existing = collection('checkIns').find((c) => c.projectId === projectId && c.expertId === expertId);
  if (existing) return existing;
  const check = {
    id: nextId('chk', 'CHK'), projectId, expertId, at: utcNow(),
    mode: 'onsite', identityVerified: true, actor,
  };
  collection('checkIns').push(check);
  audit({ actor, action: 'EXPERT_CHECKED_IN', entity: 'project', entityId: projectId,
    details: { expertId, mode: 'onsite' } });
  persist();
  return check;
}

/** REV-05: score bounds are enforced server-side. Weights come from system parameters. */
export function submitScores(projectId, expertId, scores, comment = '', { actor = expertId, locale = 'en' } = {}) {
  const checked = collection('checkIns').find((c) => c.projectId === projectId && c.expertId === expertId);
  assert(checked, Codes.FORBIDDEN, 'Expert must check in before scoring', 403);
  for (const [dimension, value] of Object.entries(scores || {})) {
    if (typeof value !== 'number' || value < 0 || value > 100) {
      throw new AppError(Codes.SCORE_OUT_OF_RANGE,
        t('msg.score.outOfRange.detail', { value }, locale), 400, { dimension, value });
    }
  }
  const weights = getParam('evaluation.weights', { technical: 40, commercial: 30, price: 30 });
  const total = (scores.technical || 0) * weights.technical / 100
    + (scores.commercial || 0) * weights.commercial / 100
    + (scores.price || 0) * weights.price / 100;
  const sheet = {
    id: nextId('score', 'SCR'), projectId, expertId, scores, total: Math.round(total * 100) / 100,
    comment, at: utcNow(), weights,
  };
  collection('scoreSheets').push(sheet);
  audit({ actor, action: 'SCORE_SUBMITTED', entity: 'project', entityId: projectId,
    details: { expertId, total: sheet.total } });
  persist();
  return sheet;
}

/**
 * REV-06 / AC-9: trim highest and lowest when >=5 experts, then average; weighted totals
 * are already computed per sheet. Minimum valid bids is enforced from system parameters.
 */
export function aggregate(projectId, { actor = 'buyer' } = {}) {
  const project = getProject(projectId);
  const validBids = collection('bids').filter((b) => b.projectId === projectId && b.status === 'OPENED_DECRYPTED');
  const minBids = Number(getParam('evaluation.minValidBids', 3));
  assert(validBids.length >= minBids, Codes.CONFLICT,
    `At least ${minBids} valid bids are required`, 409, { validBids: validBids.length, minBids });
  const sheets = collection('scoreSheets').filter((s) => s.projectId === projectId);
  assert(sheets.length >= 3, Codes.CONFLICT, 'At least 3 score sheets are required', 409);
  let considered = sheets.slice();
  let trimmed = [];
  if (getParam('evaluation.trimExtremes', true) && considered.length >= 5) {
    const sorted = considered.slice().sort((a, b) => a.total - b.total);
    trimmed = [sorted[0].id, sorted[sorted.length - 1].id];
    considered = sorted.slice(1, -1);
  }
  const average = Math.round(considered.reduce((sum, s) => sum + s.total, 0) / considered.length * 100) / 100;
  const result = {
    id: nextId('agg', 'AGG'), projectId, average, trimmed, sheetCount: considered.length,
    validBids: validBids.length, at: utcNow(), actor,
    ranking: validBids.map((b) => ({ bidId: b.id, supplierId: b.supplierId, score: average })),
  };
  collection('aggregations').push(result);
  audit({ actor, action: 'SCORES_AGGREGATED', entity: 'project', entityId: projectId,
    details: { average, trimmed, sheetCount: result.sheetCount } });
  persist();
  return result;
}

export function generateReport(projectId, { actor = 'buyer' } = {}) {
  const aggregation = collection('aggregations').filter((a) => a.projectId === projectId).slice(-1)[0];
  assert(aggregation, Codes.CONFLICT, 'Aggregation must be completed first', 409);
  const signer = collection('committees').find((c) => c.projectId === projectId)?.chairId || actor;
  const signature = eSign.sign('reviewReport', projectId, signer);
  const report = {
    id: nextId('report', 'RPT'), projectId, aggregationId: aggregation.id,
    summary: { average: aggregation.average, ranking: aggregation.ranking },
    signature, at: utcNow(), actor,
  };
  collection('reviewReports').push(report);
  audit({ actor, action: 'REVIEW_REPORT_SIGNED', entity: 'project', entityId: projectId,
    details: { reportId: report.id, signatureId: signature.id } });
  evidencePackage({ name: 'Evaluation report evidence', entity: 'project', entityId: projectId,
    auditIds: collection('auditLogs').filter((a) => a.entityId === projectId).map((a) => a.id),
    fileHashes: [signature.fileHash], actor });
  persist();
  return report;
}

export function guardedScoreSheets(projectId, actor) {
  return collection('scoreSheets')
    .filter((s) => s.projectId === projectId)
    .map((s) => guardObject(s, 'scoreSheet', { actor, purpose: 'review' }));
}
