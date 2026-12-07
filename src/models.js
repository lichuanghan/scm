import { registerModel, DataClass, LEVEL } from './common/dataclass.js';

const P = () => DataClass(LEVEL.PUBLIC);
const R = () => DataClass(LEVEL.RESTRICTED);
const F = () => DataClass(LEVEL.FORBIDDEN);

/** Model-layer classification. Unannotated fields default to RESTRICTED in the guard. */
registerModel('supplier', {
  id: P(), name: P(), nameEn: P(), entityType: P(), country: P(), categories: P(),
  admissionStatus: P(), admissionLevel: P(), screeningStatus: P(), status: P(),
  contactName: R(), contactEmail: R(), contactPhone: R(),
  idNumber: F(), bankAccount: F(), qualificationDocs: F(),
});

registerModel('user', {
  id: P(), roles: P(), status: P(), mfaEnabled: P(),
  email: R(), displayName: R(), passwordHash: F(), mfaSecret: F(),
});

registerModel('project', {
  id: P(), code: P(), name: P(), nameEn: P(), countryCode: P(), currency: P(),
  timeZone: P(), method: P(), sourceMode: P(), status: P(), budgetRef: P(),
  amount: P(), savingsRate: P(), category: P(),
  expertNames: R(), scoreSummary: R(),
  bidDetails: F(), bidPlainContent: F(),
});

registerModel('bid', {
  id: P(), projectId: P(), packageId: P(), supplierId: P(), status: P(),
  submittedAt: P(), sha256: P(), size: P(),
  cipherObjectKey: F(), cipherBase64: F(), iv: F(), authTag: F(),
  plainContent: F(), priceDetail: F(),
});

registerModel('announcement', {
  id: P(), type: P(), projectId: P(), i18n: P(), publishStart: P(), publishEnd: P(),
  status: P(), workingDays: P(), reason: P(),
  contactEmail: R(), internalAttachment: F(),
});

registerModel('expert', {
  id: P(), specialty: P(), status: P(),
  name: R(), email: R(), conflicts: R(), idNumber: F(),
});

registerModel('scoreSheet', {
  id: P(), packageId: P(),
  expertId: R(), scores: R(), total: R(), comment: R(),
});

registerModel('resultSummary', {
  projectName: P(), countryCode: P(), category: P(), amount: P(),
  savingsRate: P(), supplierName: P(), admissionStatus: P(),
  contactName: R(), contactEmail: R(),
  idNumber: F(), bankAccount: F(), priceDetail: F(),
});

export { LEVEL };
