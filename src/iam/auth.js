import crypto from 'node:crypto';
import { collection, persist } from '../common/store.js';
import { AppError, Codes } from '../common/response.js';
import { hashPassword, ROLES, getParam } from '../config/config.js';
import { utcNow } from '../common/time.js';

const DEMO_SECRET = process.env.MVP_TOKEN_SECRET || 'overseas-mvp-demo-secret';
const DEMO_MFA_CODE = '123456'; // documented demo TOTP stand-in

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function sign(payload) {
  const body = b64url(payload);
  const sig = crypto.createHmac('sha256', DEMO_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', DEMO_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && Date.parse(payload.exp) < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function authenticate(email, password) {
  const user = collection('users').find((u) => u.email.toLowerCase() === String(email || '').toLowerCase());
  if (!user || user.status !== 'ACTIVE' || user.passwordHash !== hashPassword(password || '')) {
    throw new AppError(Codes.UNAUTHORIZED, 'Invalid credentials', 401);
  }
  return user;
}

export function issueOtp(user) {
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const ttl = Number(getParam('otp.ttlSeconds', 300));
  const record = {
    id: `OTP_${crypto.randomUUID()}`, email: user.email, otp,
    issuedAt: utcNow(), expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
    consumed: false, attempts: 0,
  };
  collection('otpStore').push(record);
  collection('notifications').push({
    id: `NOT_${crypto.randomUUID()}`, channel: 'EMAIL', to: user.email,
    templateKey: 'supplier.login.otp', at: utcNow(), status: 'SENT',
  });
  persist();
  // Demo-only: exposed so the single-node demo can complete without a real mailbox.
  return { demoOtp: otp, expiresAt: record.expiresAt };
}

export function verifyOtp(email, otp) {
  const recs = collection('otpStore')
    .filter((r) => r.email.toLowerCase() === String(email || '').toLowerCase() && !r.consumed)
    .sort((a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt));
  const rec = recs[0];
  if (!rec || Date.parse(rec.expiresAt) < Date.now() || rec.otp !== String(otp || '')) {
    if (rec) { rec.attempts += 1; persist(); }
    throw new AppError(Codes.UNAUTHORIZED, 'Invalid or expired OTP', 401);
  }
  rec.consumed = true;
  const user = collection('users').find((u) => u.email.toLowerCase() === rec.email.toLowerCase());
  const timeout = Number(getParam('session.timeoutMinutes', 60));
  const payload = {
    sub: user.id, email: user.email, roles: user.roles,
    mfa: false, exp: new Date(Date.now() + timeout * 60000).toISOString(),
  };
  persist();
  return { mfaRequired: Boolean(user.mfaEnabled), pendingToken: sign(payload) };
}

export function verifyMfa(pendingToken, code) {
  const payload = verifyToken(pendingToken);
  if (!payload) throw new AppError(Codes.UNAUTHORIZED, 'Invalid pending token', 401);
  if (String(code) !== DEMO_MFA_CODE) throw new AppError(Codes.UNAUTHORIZED, 'Invalid MFA code', 401);
  const timeout = Number(getParam('session.timeoutMinutes', 60));
  return {
    token: sign({ ...payload, mfa: true, exp: new Date(Date.now() + timeout * 60000).toISOString() }),
  };
}

export function currentUser(token) {
  const payload = verifyToken(token);
  if (!payload) return null;
  const user = collection('users').find((u) => u.id === payload.sub);
  if (!user || user.status !== 'ACTIVE') return null;
  return { ...user, _mfa: payload.mfa };
}

export function authMiddleware(req, _res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.get('x-auth-token');
  req.user = currentUser(token);
  req.token = token || null;
  next();
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new AppError(Codes.UNAUTHORIZED, 'Authentication required', 401));
  next();
}

export function hasPermission(user, permission) {
  if (!user) return false;
  return user.roles.some((r) => (ROLES[r]?.permissions || []).includes(permission));
}

export function requirePermission(permission) {
  return (req, _res, next) => {
    if (!req.user) return next(new AppError(Codes.UNAUTHORIZED, 'Authentication required', 401));
    if (!hasPermission(req.user, permission)) {
      return next(new AppError(Codes.FORBIDDEN, `Permission denied: ${permission}`, 403, { permission }));
    }
    next();
  };
}

/** Supervision role is read-only by construction: no write endpoint is ever mapped to it. */
export function requireSupervisor(req, _res, next) {
  if (!req.user?.roles.includes('supervisor')) {
    return next(new AppError(Codes.FORBIDDEN, 'Supervisor role required', 403));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return next(new AppError(Codes.FORBIDDEN, 'Supervision view is read-only', 403));
  }
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.user?.roles.includes('admin')) {
    return next(new AppError(Codes.FORBIDDEN, 'Admin role required', 403));
  }
  next();
}

export function demoMfaCode() {
  return DEMO_MFA_CODE;
}
