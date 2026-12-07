import { collection, nextId, persist } from '../common/store.js';
import { audit, evidencePackage } from '../common/audit.js';
import { AppError, Codes, assert } from '../common/response.js';
import { utcNow, workingDaysBetween, displayMoment } from '../common/time.js';
import { t } from '../common/i18n.js';
import { guardObject } from '../common/dataGuard.js';
import { getTemplate } from '../config/config.js';
import { getProject } from '../sourcing/sourcingService.js';

export const ANNOUNCEMENT_TYPES = ['procurement', 'prequalification', 'clarification', 'result', 'singleSource'];

/**
 * PORT-01/02/04 + AC-4: bilingual versions must be complete, and the publication period
 * is computed in the project time zone against the country-template minimum.
 */
export function publishAnnouncement({
  projectId, type, i18n, publishStart, publishEnd, actor = 'buyer', locale = 'en',
}) {
  assert(ANNOUNCEMENT_TYPES.includes(type), Codes.VALIDATION, 'Unsupported announcement type', 400);
  for (const lang of ['zh-CN', 'en']) {
    assert(i18n?.[lang]?.title && i18n?.[lang]?.body, Codes.VALIDATION,
      `Missing ${lang} announcement version`, 400, { lang });
  }
  const project = getProject(projectId);
  const template = project.templateSnapshot || getTemplate(project.countryCode);
  const workingDays = workingDaysBetween(
    publishStart, publishEnd, project.timeZone, template.holidays || [],
  );
  const validation = {
    workingDays, minimum: template.publicationMinDays, timeZone: project.timeZone,
    passed: workingDays >= template.publicationMinDays,
  };
  const record = {
    id: nextId('pubrec', 'PUB'), at: utcNow(), actor, projectId, type,
    publishStart, publishEnd, workingDays, minimum: template.publicationMinDays,
    outcome: validation.passed ? 'PASSED' : 'BLOCKED',
  };
  collection('publicationRecords').push(record);

  if (!validation.passed) {
    const reason = t('msg.publication.below.min', { min: template.publicationMinDays }, locale);
    audit({ actor, action: 'PUBLICATION_BLOCKED', entity: 'project', entityId: projectId,
      details: { type, validation, reason } });
    persist();
    throw new AppError(Codes.PUBLICATION_TOO_SHORT, reason, 400, { validation, reason });
  }

  const announcement = {
    id: nextId('ann', 'ANN'), projectId, type, i18n,
    publishStart, publishEnd, workingDays, status: 'PUBLISHED',
    publishedAt: utcNow(), publicationRecordId: record.id,
    contactEmail: 'procurement@example.com', internalAttachment: 'internal://only',
  };
  collection('announcements').push(announcement);
  audit({ actor, action: 'ANNOUNCEMENT_PUBLISHED', entity: 'announcement', entityId: announcement.id,
    details: { type, validation } });
  evidencePackage({ name: 'Announcement publication evidence', entity: 'announcement',
    entityId: announcement.id, auditIds: [collection('auditLogs').slice(-1)[0]?.id].filter(Boolean), actor });
  persist();
  return { announcement: guardObject(announcement, 'announcement', { actor, purpose: 'public' }), validation };
}

export function listAnnouncements({ type, locale = 'en', actor = 'anonymous' } = {}) {
  let list = collection('announcements').filter((a) => a.status === 'PUBLISHED');
  if (type) list = list.filter((a) => a.type === type);
  return list.map((a) => guardObject(a, 'announcement', { actor, purpose: 'public', locale }));
}

export function getAnnouncement(id, locale = 'en', actor = 'anonymous') {
  const a = collection('announcements').find((x) => x.id === id);
  assert(a && a.status === 'PUBLISHED', Codes.NOT_FOUND, 'Announcement not found', 404);
  return guardObject(a, 'announcement', { actor, purpose: 'public', locale });
}

/** PORT-05: anonymous access is limited to published content; downloads are watermarked and logged. */
export function downloadAttachment(announcementId, { actor = 'anonymous', purpose = 'public' } = {}) {
  const a = collection('announcements').find((x) => x.id === announcementId);
  assert(a && a.status === 'PUBLISHED', Codes.NOT_FOUND, 'Announcement not found', 404);
  const log = {
    id: nextId('dl', 'DL'), announcementId, actor, at: utcNow(),
    watermark: `${actor}|${utcNow()}`, purpose,
  };
  collection('downloadLogs').push(log);
  audit({ actor, action: 'ATTACHMENT_DOWNLOADED', entity: 'announcement', entityId: announcementId,
    details: { downloadId: log.id, watermark: log.watermark } });
  persist();
  return log;
}

export function publicationView(id) {
  const rec = collection('publicationRecords').find((r) => r.id === id)
    || collection('publicationRecords').filter((r) => r.projectId === id).slice(-1)[0];
  assert(rec, Codes.NOT_FOUND, 'Publication record not found', 404);
  return {
    ...rec,
    startLocal: displayMoment(rec.publishStart).local,
    endLocal: displayMoment(rec.publishEnd).local,
  };
}
