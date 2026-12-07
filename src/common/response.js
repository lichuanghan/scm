export const Codes = Object.freeze({
  I18N_MISSING: 'I18N_MISSING',
  SCREENING_HIT: 'SCREENING_HIT',
  PUBLICATION_TOO_SHORT: 'PUBLICATION_TOO_SHORT',
  BID_DEADLINE_PASSED: 'BID_DEADLINE_PASSED',
  QUALIFICATION_INCOMPLETE: 'QUALIFICATION_INCOMPLETE',
  EXPORT_BLOCKED: 'EXPORT_BLOCKED',
  SCORE_OUT_OF_RANGE: 'SCORE_OUT_OF_RANGE',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  FORBIDDEN: 'FORBIDDEN',
  UNAUTHORIZED: 'UNAUTHORIZED',
  NOT_FOUND: 'NOT_FOUND',
  VALIDATION: 'VALIDATION',
  CONFLICT: 'CONFLICT',
});

export class AppError extends Error {
  constructor(code, message, status = 400, details = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const ok = (data, extra = {}) => ({ ok: true, data, ...extra });

export function errorBody(err) {
  if (err instanceof AppError) {
    return { ok: false, error: { code: err.code, message: err.message, details: err.details } };
  }
  return { ok: false, error: { code: 'INTERNAL', message: String(err?.message || err) } };
}

export function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export function assert(condition, code, message, status = 400, details = {}) {
  if (!condition) throw new AppError(code, message, status, details);
}
