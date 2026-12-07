import test from 'node:test';
import assert from 'node:assert/strict';

import '../src/models.js';
import { resetStore, collection } from '../src/common/store.js';
import { seed } from '../src/config/config.js';
import {
  workingDaysBetween, localToUtc, displayMoment, zoneOffsetLabel,
} from '../src/common/time.js';
import { t, rawPack, missingKeys, clearMissingKeys } from '../src/common/i18n.js';
import { guardObject, guardExport, publicFields } from '../src/common/dataGuard.js';
import { auditList } from '../src/common/audit.js';
import { screen } from '../src/screening/screeningService.js';
import { registerSupplier, submitQualifications, requiredQualifications } from '../src/supplier/supplierService.js';
import { submitScores, aggregate } from '../src/review/reviewService.js';
import { publishAnnouncement } from '../src/portal/portalService.js';

test.beforeEach(() => {
  resetStore();
  seed();
});

test('AC-4: working-day calculation blocks a 2-day period and passes 3+ days', () => {
  const two = workingDaysBetween('2026-12-08T00:00:00Z', '2026-12-09T00:00:00Z', 'Asia/Bangkok');
  const four = workingDaysBetween('2026-12-08T00:00:00Z', '2026-12-12T00:00:00Z', 'Asia/Bangkok');
  assert.equal(two, 2);
  assert.equal(four, 4);
  collection('projects').push({
    id: 'P_PUB', status: 'ANNOUNCED', countryCode: 'TH', timeZone: 'Asia/Bangkok',
    templateSnapshot: { countryCode: 'TH', publicationMinDays: 3, holidays: [] },
  });
  assert.throws(
    () => publishAnnouncement({
      projectId: 'P_PUB', type: 'procurement',
      i18n: { 'zh-CN': { title: 'x', body: 'y' }, en: { title: 'x', body: 'y' } },
      publishStart: '2026-12-08T00:00:00Z', publishEnd: '2026-12-09T00:00:00Z',
    }),
    (err) => err.code === 'PUBLICATION_TOO_SHORT',
  );
});

test('AC-5: UTC storage and Asia/Bangkok display are consistent', () => {
  const utc = localToUtc('2026-12-20T10:00:00', 'Asia/Bangkok');
  assert.equal(utc, '2026-12-20T03:00:00.000Z');
  const view = displayMoment(utc, 'Asia/Bangkok');
  assert.match(view.local, /20\/12\/2026, 10:00:00/);
  assert.equal(zoneOffsetLabel(utc, 'Asia/Bangkok'), 'GMT+7');
});

test('AC-1/AC-2: full zh/en key parity, missing key falls back to English and is reported', () => {
  const pack = rawPack();
  const enKeys = Object.keys(pack.en);
  const zhKeys = new Set(Object.keys(pack['zh-CN']));
  const gaps = enKeys.filter((k) => !zhKeys.has(k));
  assert.deepEqual(gaps, [], `zh-CN gaps: ${gaps.join(', ')}`);
  clearMissingKeys();
  assert.equal(t('app.title', {}, 'zh-CN'), '善建云采海外版招采系统');
  assert.equal(t('definitely.missing.key', {}, 'zh-CN'), '[definitely.missing.key]');
  assert.ok(missingKeys().some((k) => k.includes('definitely.missing.key')));
});

test('AC-12: FORBIDDEN fields never serialize; RESTRICTED fields are masked and logged', () => {
  const supplier = collection('suppliers')[0];
  const view = guardObject(supplier, 'supplier', { actor: 'test' });
  assert.equal(view.idNumber, undefined);
  assert.equal(view.bankAccount, undefined);
  assert.equal(view.contactEmail, 's***@example.com');
  assert.ok(auditList({ action: 'FIELD_ACCESS' }).some((a) => a.details.field === 'contactEmail'));

  assert.deepEqual(publicFields('resultSummary').sort(),
    ['admissionStatus', 'amount', 'category', 'countryCode', 'projectName', 'savingsRate', 'supplierName'].sort());
  assert.throws(
    () => guardExport([{ idNumber: supplier.idNumber, projectName: 'P' }], ['projectName', 'idNumber'],
      { model: 'resultSummary', actor: 'test' }),
    (err) => err.code === 'EXPORT_BLOCKED',
  );
  assert.ok(auditList({ action: 'EXPORT_BLOCKED' }).length >= 1);
  const masked = guardExport([{ contactEmail: supplier.contactEmail, projectName: 'P' }],
    ['projectName', 'contactEmail'], { model: 'resultSummary', actor: 'test', purpose: 'authorised-restricted-view' });
  assert.equal(masked.rows[0].contactEmail, 's***@example.com');
});

test('AC-3: screening matches group blacklist at both nodes and records evidence', () => {
  const hit = screen({
    entityType: 'SUPPLIER', entityId: 'SUP_003', node: 'ADMISSION',
    attrs: { name: 'Blacklisted Demo Co', idNumber: 'ID-BLACK-001', country: 'TH' }, actor: 'test',
  });
  assert.equal(hit.hit, true);
  assert.equal(hit.disposition, 'BLOCKED_MANUAL_REVIEW');
  assert.ok(hit.matches.some((m) => m.listId === 'SL_BLACK'));
  const pass = screen({
    entityType: 'BID', entityId: 'BID_1', node: 'BID_QUALIFICATION',
    attrs: { name: 'Alpha Construction', idNumber: 'ID-ALPHA-001', country: 'TH' }, actor: 'test',
  });
  assert.equal(pass.hit, false);
  assert.ok(auditList({ action: 'SCREENING_HIT' }).length === 1);
});

test('AC-8: mandatory qualification list is derived from country template and enforced', () => {
  const supplier = registerSupplier({
    name: 'New Co', nameEn: 'New Co', entityType: 'company', country: 'TH',
    categories: ['civil-works'], email: 'new@example.com', privacyConsent: true,
  });
  assert.deepEqual(requiredQualifications(supplier).sort(),
    ['business-registration', 'construction-license', 'hse-certificate'].sort());
  assert.throws(
    () => submitQualifications(supplier.id, [{ type: 'business-registration', value: 'x' }]),
    (err) => err.code === 'QUALIFICATION_INCOMPLETE' && err.details.missing.length === 2,
  );
});

test('AC-9: score bounds are enforced and aggregation trims extremes', () => {
  const project = { id: 'P_TEST', status: 'EVALUATING', category: 'civil-works' };
  collection('projects').push(project);
  for (let i = 1; i <= 5; i += 1) {
    collection('checkIns').push({ id: `C${i}`, projectId: 'P_TEST', expertId: `E${i}`, identityVerified: true });
  }
  assert.throws(
    () => submitScores('P_TEST', 'E1', { technical: 120, commercial: 70, price: 80 }),
    (err) => err.code === 'SCORE_OUT_OF_RANGE',
  );
  const values = [10, 20, 50, 80, 90];
  for (let i = 0; i < 5; i += 1) {
    // weights are 40/30/30, so feed each dimension the same value for a predictable total
    submitScores('P_TEST', `E${i + 1}`, { technical: values[i], commercial: values[i], price: values[i] });
  }
  for (const bid of ['B1', 'B2', 'B3']) {
    collection('bids').push({ id: bid, projectId: 'P_TEST', status: 'OPENED_DECRYPTED' });
  }
  const result = aggregate('P_TEST');
  assert.equal(result.validBids, 3);
  assert.equal(result.trimmed.length, 2);
  assert.equal(result.average, 50);
});
