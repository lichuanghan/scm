/* Nine-step demo script shared by the Workspace and the Sourcing view. */
import { api, quickLogin, session, FLOW, t, tr, notify, failText } from './core.js';

function localized(key, lang) {
  return session.bundles[lang]?.[key] || key;
}
function bilingual(titleKey, bodyKey) {
  return {
    'zh-CN': { title: localized(titleKey, 'zh-CN'), body: localized(bodyKey, 'zh-CN') },
    en: { title: localized(titleKey, 'en'), body: localized(bodyKey, 'en') },
  };
}
function logStep(n, okFlag, detail) {
  session.logs.unshift({
    id: `${Date.now()}-${n}`,
    step: t(`demo.step${n}`),
    ok: okFlag,
    at: new Date().toISOString(),
    detail,
  });
  session.stepStatus[n] = okFlag ? 'done' : 'failed';
}

export async function runStep(n) {
  try {
    let detail;
    if (n === 1) {
      const email = `new-${Date.now()}@example.com`;
      const reg = await api('/suppliers', {
        method: 'POST', token: null,
        body: {
          name: 'New Demo Supplier', nameEn: 'New Demo Supplier', entityType: 'company',
          country: 'TH', categories: ['civil-works'], email, privacyConsent: true,
        },
      });
      const buyer = await quickLogin('buyer@example.com');
      const gap = await api(`/suppliers/${reg.id}/qualifications`, {
        method: 'POST', token: buyer,
        body: { documents: [{ type: 'business-registration', value: 'demo-ref' }] },
      }).catch((error) => ({ error }));
      detail = { supplierId: reg.id, blockedCode: gap.error?.code || null, email };
    } else if (n === 2) {
      const buyer = await quickLogin('buyer@example.com');
      const result = await api('/suppliers/SUP_003/submit', { method: 'POST', token: buyer, body: {} });
      detail = { hit: result.screening.hit, status: result.supplier.admissionStatus, node: 'ADMISSION' };
    } else if (n === 3) {
      const buyer = await quickLogin('buyer@example.com');
      const pr = await api('/purchase-requests', {
        method: 'POST', token: buyer,
        body: {
          title: 'Bangkok plant civil works', category: 'civil-works',
          budgetRef: 'BA-2026-TH-001', method: 'open', sourceMode: 'local', amount: 9000000,
        },
      });
      const project = await api('/projects', {
        method: 'POST', token: buyer,
        body: {
          name: 'Bangkok Plant Civil Works', nameEn: 'Bangkok Plant Civil Works',
          purchaseRequestId: pr.id, category: 'civil-works',
        },
      });
      FLOW.projectId = project.id;
      const pkg = await api(`/projects/${project.id}/packages`, {
        method: 'POST', token: buyer,
        body: { name: 'Lot 1', category: 'civil-works', estimatedAmount: 9000000 },
      });
      FLOW.packageId = pkg.id;
      await api(`/projects/${project.id}/approve`, { method: 'POST', token: buyer, body: {} });
      const schedule = await api(`/projects/${project.id}/schedule`, {
        method: 'POST', token: buyer,
        body: { deadlineLocal: '2026-12-20T10:00', openingLocal: '2026-12-20T11:00' },
      });
      await api(`/projects/${project.id}/documents`, {
        method: 'POST', token: buyer,
        body: { documents: [{ i18n: bilingual('portal.type.procurement', 'portal.announcements') }] },
      });
      detail = {
        projectId: project.id, packageId: pkg.id, deadlineLocal: schedule.deadline.local,
        deadlineUtc: schedule.deadline.utc, zone: schedule.deadline.zone,
      };
    } else if (n === 4) {
      const buyer = await quickLogin('buyer@example.com');
      const short = await api('/announcements', {
        method: 'POST', token: buyer,
        body: {
          projectId: FLOW.projectId, type: 'procurement',
          i18n: bilingual('portal.type.procurement', 'portal.announcements'),
          publishStart: '2026-12-08T00:00:00Z', publishEnd: '2026-12-09T00:00:00Z',
        },
      }).catch((error) => ({ error }));
      const published = await api('/announcements', {
        method: 'POST', token: buyer,
        body: {
          projectId: FLOW.projectId, type: 'procurement',
          i18n: bilingual('portal.type.procurement', 'portal.announcements'),
          publishStart: '2026-12-08T00:00:00Z', publishEnd: '2026-12-12T00:00:00Z',
        },
      });
      FLOW.announcementId = published.announcement.id;
      detail = { blockedCode: short.error?.code || null, workingDays: published.validation.workingDays };
    } else if (n === 5) {
      const buyer = await quickLogin('buyer@example.com');
      const supplier = await quickLogin('alpha@example.com');
      await api(`/projects/${FLOW.projectId}/open-bidding`, { method: 'POST', token: buyer, body: {} });
      for (const [sid, key] of [['SUP_001', 'flow-a1'], ['SUP_002', 'flow-a2'], ['SUP_004', 'flow-a4']]) {
        await api('/bids', {
          method: 'POST', token: supplier,
          body: {
            projectId: FLOW.projectId, packageId: FLOW.packageId, supplierId: sid,
            content: `confidential ${sid}`, priceDetail: '1000000 THB', idempotencyKey: key,
            now: '2026-12-15T10:00:00Z',
          },
        });
      }
      const late = await api('/bids', {
        method: 'POST', token: supplier,
        body: {
          projectId: FLOW.projectId, packageId: FLOW.packageId,
          content: 'late probe', now: '2026-12-21T10:00:00Z',
        },
      }).catch((error) => ({ error }));
      detail = { submitted: 3, lateCode: late.error?.code || null };
    } else if (n === 6) {
      const buyer = await quickLogin('buyer@example.com');
      const result = await api(`/projects/${FLOW.projectId}/open`, {
        method: 'POST', token: buyer, body: { now: '2026-12-20T11:00:00Z' },
      });
      detail = { openedAtLocal: result.record.openedAtLocal, lines: result.record.lines.length };
    } else if (n === 7) {
      const buyer = await quickLogin('buyer@example.com');
      const expert = await quickLogin('expert@example.com');
      await api(`/projects/${FLOW.projectId}/evaluate`, { method: 'POST', token: buyer, body: {} });
      const extracted = await api(`/reviews/${FLOW.projectId}/extract`, {
        method: 'POST', token: buyer, body: { specialty: 'civil-works' },
      });
      const committee = await api(`/reviews/${FLOW.projectId}/committee`, {
        method: 'POST', token: buyer, body: { chairId: extracted.record.drawn[0] },
      });
      for (const member of committee.members) {
        await api(`/reviews/${FLOW.projectId}/check-in`, {
          method: 'POST', token: expert, body: { expertId: member, identityVerified: true },
        });
        await api(`/reviews/${FLOW.projectId}/scores`, {
          method: 'POST', token: expert,
          body: { expertId: member, scores: { technical: 80, commercial: 70, price: 90 }, comment: 'demo' },
        });
      }
      const aggregate = await api(`/reviews/${FLOW.projectId}/aggregate`, { method: 'POST', token: buyer, body: {} });
      const report = await api(`/reviews/${FLOW.projectId}/report`, { method: 'POST', token: buyer, body: {} });
      detail = {
        experts: committee.members.length, average: aggregate.average,
        trimmed: aggregate.trimmed.length, signed: report.signature.status,
      };
    } else if (n === 8) {
      const buyer = await quickLogin('buyer@example.com');
      const supervisor = await quickLogin('supervisor@example.com');
      const admin = await quickLogin('admin@example.com');
      const award = await api(`/projects/${FLOW.projectId}/award`, {
        method: 'POST', token: buyer, body: { winnerSupplierId: 'SUP_001' },
      });
      await api(`/approvals/${award.approvalId}/decide`, {
        method: 'POST', token: buyer, body: { decision: 'APPROVE' },
      });
      await api(`/projects/${FLOW.projectId}/publish`, { method: 'POST', token: buyer, body: {} });
      const notice = await api('/announcements', {
        method: 'POST', token: buyer,
        body: {
          projectId: FLOW.projectId, type: 'result',
          i18n: bilingual('portal.type.result', 'portal.result'),
          publishStart: '2026-12-21T00:00:00Z', publishEnd: '2026-12-25T00:00:00Z',
        },
      });
      const evidence = await api('/supervision/evidence', { token: supervisor });
      const request = await api('/audit/export-approvals', {
        method: 'POST', token: admin,
        body: { entityType: 'evidence', entityId: evidence[0].id, reason: 'Leadership demo' },
      });
      await api(`/audit/export-approvals/${request.id}/decide`, {
        method: 'POST', token: supervisor, body: { decision: 'APPROVE' },
      });
      detail = { noticeId: notice.announcement.id, evidencePackages: evidence.length };
    } else if (n === 9) {
      const buyer = await quickLogin('buyer@example.com');
      const blocked = await api('/exports/summary', {
        method: 'POST', token: buyer,
        body: { projectId: FLOW.projectId, fields: ['projectName', 'idNumber'] },
      }).catch((error) => ({ error }));
      const summary = await api('/exports/summary', {
        method: 'POST', token: buyer, body: { projectId: FLOW.projectId },
      });
      const project = await api(`/projects/${FLOW.projectId}`, { token: buyer });
      detail = {
        blockedCode: blocked.error?.code || null,
        publicFieldCount: Object.keys(summary.payload || {}).length,
        zone: project.timeZone, deadlineLocal: project.deadline.local, deadlineUtc: project.deadline.utc,
      };
    }
    logStep(n, true, detail);
    session.lastResult = { step: n, ok: true, detail };
    notify(`${tr('demo.step' + n)}: ${t('common.success')}`, 'ok');
    return { ok: true, detail };
  } catch (error) {
    const message = failText(error);
    logStep(n, false, message);
    session.lastResult = { step: n, ok: false, detail: message };
    notify(message, 'bad');
    return { ok: false, detail: message };
  }
}

export async function runAll(resetFirst = true) {
  if (resetFirst) await api('/demo/reset', { method: 'POST', token: null, body: {} });
  FLOW.projectId = null;
  FLOW.packageId = null;
  FLOW.announcementId = null;
  session.logs = [];
  session.stepStatus = {};
  for (let n = 1; n <= 9; n += 1) {
    const result = await runStep(n);
    if (!result.ok) break;
  }
}
