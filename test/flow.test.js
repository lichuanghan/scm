import test from 'node:test';
import assert from 'node:assert/strict';

import '../src/models.js';
import { createApp } from '../src/server.js';
import { resetStore } from '../src/common/store.js';
import { seed } from '../src/config/config.js';

test('end-to-end 9-step demo script and AC-1..AC-12 assertions', async () => {
  resetStore();
  seed();
  const app = createApp();
  const server = app.listen(0);
  const port = server.address().port;
  const base = `http://localhost:${port}/api`;

  async function call(path, method = 'GET', body, token, lang = 'en') {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': lang,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...(await res.json()) };
  }

  async function login(email) {
    const l = await call('/auth/login', 'POST', { email, password: 'Demo@12345' });
    assert.equal(l.ok, true);
    const o = await call('/auth/otp', 'POST', { email, otp: l.data.demoOtp });
    assert.equal(o.ok, true);
    if (o.data.mfaRequired) {
      const m = await call('/auth/mfa/verify', 'POST', { pendingToken: o.data.pendingToken, code: '123456' });
      assert.equal(m.ok, true);
      return m.data.token;
    }
    return o.data.pendingToken;
  }

  try {
    const buyer = await login('buyer@example.com');
    const supplier = await login('alpha@example.com');
    const expert = await login('expert@example.com');
    const supervisor = await login('supervisor@example.com');
    const admin = await login('admin@example.com');

    // AC-1 / AC-2: bundles are complete; fallback is tested in core.test.js
    const en = await call('/i18n/messages?lang=en');
    const zh = await call('/i18n/messages?lang=zh-CN');
    assert.deepEqual(Object.keys(en.data.bundle).sort(), Object.keys(zh.data.bundle).sort());

    // Step 1: register -> OTP login -> qualification gap
    const registered = await call('/suppliers', 'POST', {
      name: 'New Demo Supplier', nameEn: 'New Demo Supplier', entityType: 'company',
      country: 'TH', categories: ['civil-works'], email: 'new-demo@example.com',
      privacyConsent: true,
    });
    assert.equal(registered.ok, true);
    const newSupplierId = registered.data.id;
    const gap = await call(`/suppliers/${newSupplierId}/qualifications`, 'POST', {
      documents: [{ type: 'business-registration', value: 'x' }],
    }, supplier);
    assert.equal(gap.ok, false);
    assert.equal(gap.error.code, 'QUALIFICATION_INCOMPLETE');
    assert.equal(gap.error.details.missing.length, 2);

    // Step 2: admission screening hit is blocked and leaves a trace
    const screened = await call('/suppliers/SUP_003/submit', 'POST', {}, buyer);
    assert.equal(screened.ok, true);
    assert.equal(screened.data.screening.hit, true);
    assert.equal(screened.data.supplier.admissionStatus, 'BLOCKED_MANUAL_REVIEW');

    // Step 3: purchase request -> project snapshot -> package -> approval
    const pr = await call('/purchase-requests', 'POST', {
      title: 'Bangkok plant civil works', category: 'civil-works', budgetRef: 'BA-2026-TH-001',
      method: 'open', sourceMode: 'local', amount: 9000000,
    }, buyer);
    assert.equal(pr.ok, true);
    const project = await call('/projects', 'POST', {
      name: '曼谷电厂土建', nameEn: 'Bangkok Plant Civil Works',
      purchaseRequestId: pr.data.id, category: 'civil-works',
    }, buyer);
    assert.equal(project.data.timeZone, 'Asia/Bangkok');
    assert.equal(project.data.currency, 'THB');
    assert.equal(project.data.publicationMinDays, 3);
    const id = project.data.id;
    await call(`/projects/${id}/packages`, 'POST', { name: 'Lot 1', category: 'civil-works', estimatedAmount: 9000000 }, buyer);
    await call(`/projects/${id}/approve`, 'POST', {}, buyer);
    const schedule = await call(`/projects/${id}/schedule`, 'POST', {
      deadlineLocal: '2026-12-20T10:00:00', openingLocal: '2026-12-20T11:00:00',
    }, buyer);
    assert.equal(schedule.data.deadline.utc, '2026-12-20T03:00:00.000Z');
    assert.match(schedule.data.deadline.local, /10:00:00/);
    assert.equal(schedule.data.deadline.offset, 'GMT+7');
    await call(`/projects/${id}/documents`, 'POST', {
      documents: [{ i18n: { 'zh-CN': { title: '招标文件', body: '内容' }, en: { title: 'Tender document', body: 'Body' } } }],
    }, buyer);
    const pkg = (await call(`/projects/${id}`, 'GET', null, buyer)).data.packages[0];

    // Step 4: publication period guard, then successful bilingual publication
    const i18n = { 'zh-CN': { title: '采购公告', body: '内容' }, en: { title: 'Procurement notice', body: 'Body' } };
    const short = await call('/announcements', 'POST', {
      projectId: id, type: 'procurement', i18n,
      publishStart: '2026-12-08T00:00:00Z', publishEnd: '2026-12-09T00:00:00Z',
    }, buyer);
    assert.equal(short.ok, false);
    assert.equal(short.error.code, 'PUBLICATION_TOO_SHORT');
    assert.match(short.error.message, /3 working days/);
    const published = await call('/announcements', 'POST', {
      projectId: id, type: 'procurement', i18n,
      publishStart: '2026-12-08T00:00:00Z', publishEnd: '2026-12-12T00:00:00Z',
    }, buyer);
    assert.equal(published.ok, true);
    assert.equal(published.data.validation.workingDays, 4);
    const announcements = await call('/announcements');
    assert.equal(announcements.data.length, 1);

    // Step 5: encrypted bids, late rejection, withdraw + re-submit
    await call(`/projects/${id}/open-bidding`, 'POST', {}, buyer);
    async function bid(sid, key, now) {
      return call('/bids', 'POST', {
        projectId: id, packageId: pkg.id, supplierId: sid, content: `confidential bid ${sid}`,
        priceDetail: '1000000 THB incl. tax', idempotencyKey: key, now,
      }, supplier);
    }
    for (const [sid, key] of [['SUP_001', 'k1'], ['SUP_002', 'k2'], ['SUP_004', 'k4']]) {
      const b = await bid(sid, key, '2026-12-15T10:00:00Z');
      assert.equal(b.data.status, 'ENCRYPTED_SUBMITTED');
      assert.equal(b.data.cipherBase64.length > 0, true);
      assert.equal(b.data.sha256.length, 64);
      assert.equal(b.data.plainContent, null);
    }
    const early = await bid('SUP_005', 'k5', '2026-12-15T10:00:00Z');
    const withdrawn = await call(`/bids/${early.data.id}/withdraw`, 'POST', {}, supplier);
    assert.equal(withdrawn.data.status, 'WITHDRAWN');
    const late = await bid('SUP_005', 'k6', '2026-12-21T10:00:00Z');
    assert.equal(late.ok, false);
    assert.equal(late.error.code, 'BID_DEADLINE_PASSED');
    assert.match(late.error.message, /Asia\/Bangkok/);

    // Step 6: opening at project-local time, decrypted and recorded
    const opening = await call(`/projects/${id}/open`, 'POST', { now: '2026-12-20T11:00:00Z' }, buyer);
    assert.equal(opening.data.record.lines.length, 3);
    assert.ok(opening.data.record.openedAtLocal.includes('18:00:00'));
    assert.equal(opening.data.record.lines.every((l) => l.decryptOk), true);

    // Step 7: extraction, committee, check-in, score bounds, aggregation, report
    await call(`/projects/${id}/evaluate`, 'POST', {}, buyer);
    const extraction = await call(`/reviews/${id}/extract`, 'POST', { specialty: 'civil-works' }, buyer);
    assert.equal(extraction.data.record.drawn.length, 5);
    const committee = await call(`/reviews/${id}/committee`, 'POST', { chairId: extraction.data.record.drawn[0] }, buyer);
    for (const e of committee.data.members) {
      await call(`/reviews/${id}/check-in`, 'POST', { expertId: e }, expert);
      await call(`/reviews/${id}/scores`, 'POST', {
        expertId: e, scores: { technical: 80, commercial: 70, price: 90 }, comment: 'acceptable',
      }, expert);
    }
    const badScore = await call(`/reviews/${id}/scores`, 'POST', {
      expertId: committee.data.members[0], scores: { technical: 101, commercial: 70, price: 90 },
    }, expert);
    assert.equal(badScore.ok, false);
    assert.equal(badScore.error.code, 'SCORE_OUT_OF_RANGE');
    const aggregation = await call(`/reviews/${id}/aggregate`, 'POST', {}, buyer);
    assert.equal(aggregation.data.validBids, 3);
    assert.equal(aggregation.data.trimmed.length, 2);
    assert.equal(aggregation.data.average, 80); // 0.4*80+0.3*70+0.3*90
    const report = await call(`/reviews/${id}/report`, 'POST', {}, buyer);
    assert.equal(report.data.signature.status, 'SIGNED');

    // Step 8: award approval -> bilingual result publication -> evidence export with approval
    const award = await call(`/projects/${id}/award`, 'POST', { winnerSupplierId: 'SUP_001' }, buyer);
    assert.equal(award.ok, true);
    const approval = await call(`/approvals/${award.data.approvalId}/decide`, 'POST', { decision: 'APPROVE' }, buyer);
    assert.equal(approval.ok, true);
    await call(`/projects/${id}/publish`, 'POST', {}, buyer);
    const resultNotice = await call('/announcements', 'POST', {
      projectId: id, type: 'result', i18n,
      publishStart: '2026-12-21T00:00:00Z', publishEnd: '2026-12-25T00:00:00Z',
    }, buyer);
    assert.equal(resultNotice.ok, true);

    const download = await call(`/download/${published.data.announcement.id}`);
    assert.equal(download.data.watermark.includes('anonymous'), true);

    // AC-12: forbidden field export is blocked; public-only summary passes
    const blocked = await call('/exports/summary', 'POST', { projectId: id, fields: ['projectName', 'idNumber'] }, buyer);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error.code, 'EXPORT_BLOCKED');
    const summary = await call('/exports/summary', 'POST', { projectId: id }, buyer);
    assert.equal(summary.ok, true);
    assert.deepEqual(Object.keys(summary.data.payload).sort(),
      ['admissionStatus', 'amount', 'category', 'countryCode', 'projectName', 'savingsRate', 'supplierName'].sort());

    const evidence = (await call('/supervision/evidence', 'GET', null, supervisor)).data;
    assert.ok(evidence.length >= 2);
    const expReq = await call('/audit/export-approvals', 'POST', {
      entityType: 'evidence', entityId: evidence[0].id, reason: 'Leadership demo evidence',
    }, admin);
    assert.equal(expReq.ok, true);
    const expDec = await call(`/audit/export-approvals/${expReq.data.id}/decide`, 'POST', { decision: 'APPROVE' }, supervisor);
    assert.equal(expDec.ok, true);
    const exported = await call('/audit/exports', 'POST', {
      packageId: evidence[0].id, approvalId: expReq.data.id,
    }, supervisor);
    assert.equal(exported.ok, true);

    // AC-11: supervision is read-only; admin cannot operate business data
    const supWrite = await call('/suppliers', 'POST', {
      name: 'X', entityType: 'company', country: 'TH', categories: ['civil-works'], email: 'x@example.com',
    }, supervisor);
    assert.equal(supWrite.ok, false);
    assert.equal(supWrite.error.code, 'FORBIDDEN');
    const adminWrite = await call(`/projects/${id}/award`, 'POST', { winnerSupplierId: 'SUP_002' }, admin);
    assert.equal(adminWrite.ok, false);
    const supView = await call('/supervision/overview', 'GET', null, supervisor);
    assert.equal(supView.ok, true);
    const buyerSupView = await call('/supervision/overview', 'GET', null, buyer);
    assert.equal(buyerSupView.ok, false);

    // Anonymous portal sees only published, PUBLIC-classified content
    const anon = await call('/announcements');
    assert.equal(anon.data.length, 2);
    assert.equal(anon.data[0].internalAttachment, undefined);
    assert.equal(anon.data[0].contactEmail, 'p***@example.com');
  } finally {
    server.close();
  }
});
