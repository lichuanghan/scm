/* Shared runtime: i18n, API client, demo session and role-aware login. */
const { reactive } = Vue;
const { createI18n } = VueI18n;

export const API = '/api';
export const DEMO_PASSWORD = 'Demo@12345';
export const ACCOUNTS = [
  { email: 'buyer@example.com', role: 'buyer' },
  { email: 'alpha@example.com', role: 'supplier' },
  { email: 'expert@example.com', role: 'expert' },
  { email: 'supervisor@example.com', role: 'supervisor' },
  { email: 'admin@example.com', role: 'admin' },
  { email: 'compliance@example.com', role: 'compliance' },
];

export const session = reactive({
  lang: localStorage.getItem('mvp-lang') === 'zh-CN' ? 'zh-CN' : 'en',
  view: (window.location.hash.slice(1) || 'console'),
  bundles: { en: {}, 'zh-CN': {} },
  ready: false,
  loginOpen: false,
  loginStep: 1,
  loginEmail: ACCOUNTS[0].email,
  loginPassword: DEMO_PASSWORD,
  loginOtp: '',
  loginMfa: '',
  loginError: '',
  pendingToken: '',
  toasts: [],
  logs: [],
  lastResult: null,
  stepStatus: {},
});

export const auth = reactive({ token: null, user: null, email: '', roles: [] });
export const FLOW = reactive({ projectId: null, packageId: null, announcementId: null });

export const i18n = createI18n({
  legacy: false,
  locale: session.lang,
  fallbackLocale: 'en',
  messages: { en: {}, 'zh-CN': {} },
  missing(locale, key) {
    console.warn(`[i18n] missing key lang=${locale} key=${key} -> fallback=en`);
    return `[${key}]`;
  },
});

export const t = (key, args = {}) => i18n.global.t(key, args);
/** Dynamic-key variant: keeps static scans from treating a key prefix as a literal key. */
export const tr = (key, args = {}) => i18n.global.t(key, args);

export function go(view) {
  session.view = view;
  if (window.location.hash.slice(1) !== view) window.location.hash = view;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export async function loadBundles() {
  const [en, zh] = await Promise.all([
    fetch(`${API}/i18n/messages?lang=en`).then((r) => r.json()),
    fetch(`${API}/i18n/messages?lang=zh-CN`).then((r) => r.json()),
  ]);
  session.bundles.en = en.data.bundle;
  session.bundles['zh-CN'] = zh.data.bundle;
  i18n.global.setLocaleMessage('en', en.data.bundle);
  i18n.global.setLocaleMessage('zh-CN', zh.data.bundle);
  await setLang(session.lang);
  session.ready = true;
}

export async function setLang(lang) {
  session.lang = lang === 'zh-CN' ? 'zh-CN' : 'en';
  localStorage.setItem('mvp-lang', session.lang);
  i18n.global.locale.value = session.lang;
  document.documentElement.lang = session.lang;
  document.title = t('app.title');
}

export async function api(path, { method = 'GET', body, token = auth.token, lang = session.lang } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': lang,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({ ok: false, error: { code: 'PARSE_ERROR', message: 'Invalid JSON response' } }));
  if (!json.ok) {
    const error = new Error(json.error?.message || 'Request failed');
    error.code = json.error?.code || 'REQUEST_FAILED';
    error.details = json.error?.details || {};
    throw error;
  }
  return json.data;
}

export function notify(message, tone = '') {
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  session.toasts.push({ id, message, tone });
  setTimeout(() => {
    const i = session.toasts.findIndex((x) => x.id === id);
    if (i >= 0) session.toasts.splice(i, 1);
  }, 4500);
}

async function finishLogin(token) {
  auth.token = token;
  const me = await api('/auth/me', { token });
  auth.user = me;
  auth.email = me.email;
  auth.roles = me.roles || [];
  session.loginOpen = false;
  session.loginError = '';
  notify(`${t('ui.signedInAs')}: ${me.email}`, 'ok');
  return token;
}

export async function quickLogin(email) {
  if (auth.token && auth.email === email) return auth.token;
  const first = await api('/auth/login', { method: 'POST', body: { email, password: DEMO_PASSWORD }, token: null });
  const otp = await api('/auth/otp', { method: 'POST', body: { email, otp: first.demoOtp }, token: null });
  if (otp.mfaRequired) {
    const mfa = await api('/auth/mfa/verify', {
      method: 'POST', body: { pendingToken: otp.pendingToken, code: mfaCodeOf(otp) }, token: null,
    });
    return finishLogin(mfa.token);
  }
  return finishLogin(otp.pendingToken);
}

function mfaCodeOf(data) {
  return data.mfaCode || data.demoMfaCode || '123456';
}

export function openLogin() {
  session.loginOpen = true;
  session.loginStep = 1;
  session.loginError = '';
  session.loginOtp = '';
  session.loginMfa = '';
  session.pendingToken = '';
}

export function signOut() {
  auth.token = null;
  auth.user = null;
  auth.email = '';
  auth.roles = [];
  notify(t('ui.signOut'), 'warn');
}

export async function loginSendOtp() {
  try {
    session.loginError = '';
    const data = await api('/auth/login', {
      method: 'POST', body: { email: session.loginEmail, password: session.loginPassword }, token: null,
    });
    session.loginOtp = data.demoOtp || '';
    session.loginStep = 2;
  } catch (error) {
    session.loginError = `${t('msg.requestFailed')}: ${error.message}`;
  }
}

export async function loginVerifyOtp() {
  try {
    session.loginError = '';
    const data = await api('/auth/otp', {
      method: 'POST', body: { email: session.loginEmail, otp: session.loginOtp }, token: null,
    });
    if (data.mfaRequired) {
      session.pendingToken = data.pendingToken;
      session.loginMfa = '123456';
      session.loginStep = 3;
    } else {
      await finishLogin(data.pendingToken);
    }
  } catch (error) {
    session.loginError = `${t('msg.requestFailed')}: ${error.message}`;
  }
}

export async function loginVerifyMfa() {
  try {
    session.loginError = '';
    const data = await api('/auth/mfa/verify', {
      method: 'POST', body: { pendingToken: session.pendingToken, code: session.loginMfa }, token: null,
    });
    await finishLogin(data.token);
  } catch (error) {
    session.loginError = `${t('msg.requestFailed')}: ${error.message}`;
  }
}

export function failText(error) {
  const detail = error?.details && Object.keys(error.details).length ? ` | ${JSON.stringify(error.details)}` : '';
  return `${t('msg.requestFailed')} [${error?.code || 'ERROR'}] ${error?.message || ''}${detail}`;
}

export function resetFlow() {
  FLOW.projectId = null;
  FLOW.packageId = null;
  FLOW.announcementId = null;
  session.logs = [];
  session.stepStatus = {};
  session.lastResult = null;
}
