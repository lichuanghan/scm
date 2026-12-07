const API = '/api';
const accounts = [
  'buyer@example.com',
  'alpha@example.com',
  'expert@example.com',
  'supervisor@example.com',
  'admin@example.com',
  'compliance@example.com',
];

const state = { lang: 'en', bundle: {}, en: {}, zh: {}, tokens: {}, current: null, step: {} };

function t(key, args = {}) {
  let text = state.bundle[key];
  if (text === undefined) {
    console.warn(`[i18n] missing key lang=${state.lang} key=${key} -> fallback=en`);
    text = state.en[key];
  }
  if (text === undefined) {
    console.warn(`[i18n] missing key in fallback en key=${key}`);
    text = `[${key}]`;
  }
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (args[k] !== undefined ? String(args[k]) : m));
}

function applyI18n(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.getAttribute('data-i18n'));
  });
}

async function api(path, method = 'GET', body, token) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': state.lang,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json();
}

function ensure(condition, payload) {
  if (!condition) throw new Error(JSON.stringify(payload?.error || payload));
  return payload?.data;
}

async function loginAs(email) {
  if (state.tokens[email]) return state.tokens[email];
  const loginRes = await api('/auth/login', 'POST', { email, password: 'Demo@12345' });
  ensure(loginRes.ok, loginRes);
  const otp = await api('/auth/otp', 'POST', { email, otp: loginRes.data.demoOtp });
  ensure(otp.ok, otp);
  if (otp.data.mfaRequired) {
    const mfa = await api('/auth/mfa/verify', 'POST', { pendingToken: otp.data.pendingToken, code: '123456' });
    ensure(mfa.ok, mfa);
    state.tokens[email] = mfa.data.token;
  } else {
    state.tokens[email] = otp.data.pendingToken;
  }
  return state.tokens[email];
}

function log(stepKey, okFlag, detail) {
  const row = document.createElement('div');
  row.className = `log-row ${okFlag ? 'ok' : 'bad'}`;
  row.textContent = `${t(stepKey)} — ${t(okFlag ? 'common.success' : 'common.failed')} ${JSON.stringify(detail)}`;
  document.getElementById('log').prepend(row);
}

function i18n() {
  return {
    'zh-CN': { title: state.zh['portal.type.procurement'], body: state.zh['portal.announcements'] },
    en: { title: state.en['portal.type.procurement'], body: state.en['portal.announcements'] },
  };
}

async function runStep(n) {
  const key = `demo.step${n}`;
  try {
    let detail;
    if (n === 1) {
      const email = `new-${Date.now()}@example.com`;
      const reg = await api('/suppliers', 'POST', {
        name: 'New Demo Supplier', nameEn: 'New Demo Supplier', entityType: 'company',
        country: 'TH', categories: ['civil-works'], email, privacyConsent: true,
      });
      ensure(reg.ok, reg);
      const buyer = await loginAs('buyer@example.com');
      const gap = await api(`/suppliers/${reg.data.id}/qualifications`, 'POST',
        { documents: [{ type: 'business-registration', value: 'x' }] }, buyer);
      detail = { supplierId: reg.data.id, gapCode: gap.error?.code };
    } else if (n === 2) {
      const buyer = await loginAs('buyer@example.com');
      const res = await api('/suppliers/SUP_003/submit', 'POST', {}, buyer);
      ensure(res.ok, res);
      detail = { hit: res.data.screening.hit, status: res.data.supplier.admissionStatus };
    } else if (n === 3) {
      const buyer = await loginAs('buyer@example.com');
      const pr = ensure((await api('/purchase-requests', 'POST', {
        title: 'Bangkok plant civil works', category: 'civil-works', budgetRef: 'BA-2026-TH-001',
        method: 'open', sourceMode: 'local', amount: 9000000,
      }, buyer)).ok, { error: 'PR failed' });
      const project = ensure((await api('/projects', 'POST', {
        name: 'Bangkok Plant Civil Works', nameEn: 'Bangkok Plant Civil Works',
        purchaseRequestId: pr.id, category: 'civil-works',
      }, buyer)).ok, { error: 'project failed' });
      state.step.id = project.id;
      ensure((await api(`/projects/${project.id}/packages`, 'POST',
        { name: 'Lot 1', category: 'civil-works', estimatedAmount: 9000000 }, buyer)).ok, { error: 'package failed' });
      ensure((await api(`/projects/${project.id}/approve`, 'POST', {}, buyer)).ok, { error: 'approve failed' });
      const p = ensure((await api(`/projects/${project.id}`, 'GET', undefined, buyer)).ok, { error: 'get failed' });
      state.step.packageId = p.packages[0].id;
      const schedule = ensure((await api(`/projects/${project.id}/schedule`, 'POST', {
        deadlineLocal: '2026-12-20T10:00:00', openingLocal: '2026-12-20T11:00:00',
      }, buyer)).ok, { error: 'schedule failed' });
      ensure((await api(`/projects/${project.id}/documents`, 'POST', { documents: [{ i18n: i18n() }] }, buyer)).ok,
        { error: 'documents failed' });
      detail = { projectId: project.id, deadline: schedule.deadline.local, utc: schedule.deadline.utc };
    } else if (n === 4) {
      const buyer = await loginAs('buyer@example.com');
      const short = await api('/announcements', 'POST', {
        projectId: state.step.id, type: 'procurement', i18n: i18n(),
        publishStart: '2026-12-08T00:00:00Z', publishEnd: '2026-12-09T00:00:00Z',
      }, buyer);
      const okRes = await api('/announcements', 'POST', {
        projectId: state.step.id, type: 'procurement', i18n: i18n(),
        publishStart: '2026-12-08T00:00:00Z', publishEnd: '2026-12-12T00:00:00Z',
      }, buyer);
      ensure(okRes.ok, okRes);
      state.step.announcementId = okRes.data.announcement.id;
      detail = { blockedCode: short.error?.code, publishedDays: okRes.data.validation.workingDays };
    } else if (n === 5) {
      const buyer = await loginAs('buyer@example.com');
      const supplier = await loginAs('alpha@example.com');
      await api(`/projects/${state.step.id}/open-bidding`, 'POST', {}, buyer);
      for (const [sid, key] of [['SUP_001', 'a1'], ['SUP_002', 'a2'], ['SUP_004', 'a4']]) {
        const r = await api('/bids', 'POST', {
          projectId: state.step.id, packageId: state.step.packageId, supplierId: sid,
          content: `confidential ${sid}`, priceDetail: '1000000 THB', idempotencyKey: key,
          now: '2026-12-15T10:00:00Z',
        }, supplier);
        ensure(r.ok, r);
      }
      const late = await api('/bids', 'POST', {
        projectId: state.step.id, packageId: state.step.packageId, supplierId: 'SUP_005',
        content: 'late', now: '2026-12-21T10:00:00Z',
      }, supplier);
      detail = { submitted: 3, lateCode: late.error?.code };
    } else if (n === 6) {
      const buyer = await loginAs('buyer@example.com');
      const res = await api(`/projects/${state.step.id}/open`, 'POST', { now: '2026-12-20T11:00:00Z' }, buyer);
      ensure(res.ok, res);
      detail = { openedAtLocal: res.data.record.openedAtLocal, lines: res.data.record.lines.length };
    } else if (n === 7) {
      const buyer = await loginAs('buyer@example.com');
      const expert = await loginAs('expert@example.com');
      await api(`/projects/${state.step.id}/evaluate`, 'POST', {}, buyer);
      const ext = await api(`/reviews/${state.step.id}/extract`, 'POST', { specialty: 'civil-works' }, buyer);
      ensure(ext.ok, ext);
      const com = await api(`/reviews/${state.step.id}/committee`, 'POST', { chairId: ext.data.record.drawn[0] }, buyer);
      ensure(com.ok, com);
      for (const e of com.data.members) {
        await api(`/reviews/${state.step.id}/check-in`, 'POST', { expertId: e }, expert);
        await api(`/reviews/${state.step.id}/scores`, 'POST', {
          expertId: e, scores: { technical: 80, commercial: 70, price: 90 }, comment: 'ok',
        }, expert);
      }
      const agg = await api(`/reviews/${state.step.id}/aggregate`, 'POST', {}, buyer);
      ensure(agg.ok, agg);
      const report = await api(`/reviews/${state.step.id}/report`, 'POST', {}, buyer);
      ensure(report.ok, report);
      detail = { experts: com.data.members.length, average: agg.data.average, signed: report.data.signature.status };
    } else if (n === 8) {
      const buyer = await loginAs('buyer@example.com');
      const supervisor = await loginAs('supervisor@example.com');
      const admin = await loginAs('admin@example.com');
      const aw = await api(`/projects/${state.step.id}/award`, 'POST', { winnerSupplierId: 'SUP_001' }, buyer);
      ensure(aw.ok, aw);
      await api(`/approvals/${aw.data.approvalId}/decide`, 'POST', { decision: 'APPROVE' }, buyer);
      await api(`/projects/${state.step.id}/publish`, 'POST', {}, buyer);
      const res = await api('/announcements', 'POST', {
        projectId: state.step.id, type: 'result', i18n: i18n(),
        publishStart: '2026-12-21T00:00:00Z', publishEnd: '2026-12-25T00:00:00Z',
      }, buyer);
      ensure(res.ok, res);
      const evid = await api('/supervision/evidence', 'GET', undefined, supervisor);
      const req = await api('/audit/export-approvals', 'POST', {
        entityType: 'evidence', entityId: evid.data[0].id, reason: 'Leadership demo',
      }, admin);
      ensure(req.ok, req);
      await api(`/audit/export-approvals/${req.data.id}/decide`, 'POST', { decision: 'APPROVE' }, supervisor);
      detail = { resultNoticeId: res.data.announcement.id, evidence: evid.data.length };
    } else if (n === 9) {
      const buyer = await loginAs('buyer@example.com');
      const blocked = await api('/exports/summary', 'POST', {
        projectId: state.step.id, fields: ['projectName', 'idNumber'],
      }, buyer);
      const summary = await api('/exports/summary', 'POST', { projectId: state.step.id }, buyer);
      const proj = await api(`/projects/${state.step.id}`, 'GET', undefined, buyer);
      detail = {
        exportBlockedCode: blocked.error?.code,
        publicFields: Object.keys(summary.data?.payload || {}).length,
        zone: proj.data.timeZone,
        local: proj.data.deadline.local,
        utc: proj.data.deadline.utc,
      };
    }
    log(key, true, detail);
    document.getElementById('detail').textContent = JSON.stringify(detail, null, 2);
    return { ok: true, detail };
  } catch (err) {
    log(key, false, String(err.message || err).slice(0, 400));
    return { ok: false, detail: String(err.message || err) };
  }
}

async function refreshViews() {
  const buyer = await loginAs('buyer@example.com').catch(() => null);
  const supervisor = await loginAs('supervisor@example.com').catch(() => null);
  const admin = await loginAs('admin@example.com').catch(() => null);
  const views = [
    ['portalData', (await api('/announcements')).data],
    ['supplierData', (await api('/suppliers')).data],
    ['sourcingData', (await api('/demo/state')).data],
    ['reviewData', state.step.id ? (await api(`/reviews/${state.step.id}/scores`, 'GET', undefined, buyer)).data : []],
    ['supervisionData', supervisor ? (await api('/supervision/overview', 'GET', undefined, supervisor)).data : null],
    ['adminData', admin ? (await api('/config/classification', 'GET', undefined, admin)).data : null],
  ];
  for (const [id, data] of views) {
    document.getElementById(id).textContent = JSON.stringify(data, null, 2);
  }
}

function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  document.getElementById(`view-${name}`)?.classList.remove('hidden');
}

async function setLang(lang) {
  state.lang = lang;
  localStorage.setItem('mvp-lang', lang);
  document.documentElement.lang = lang;
  const [en, cur, zhBundle] = await Promise.all([
    api('/i18n/messages?lang=en'),
    api(`/i18n/messages?lang=${lang}`),
    api('/i18n/messages?lang=zh-CN'),
  ]);
  state.en = en.data.bundle;
  state.zh = zhBundle.data.bundle;
  state.bundle = cur.data.bundle;
  applyI18n();
  await refreshViews();
}

function init() {
  const langSel = document.getElementById('lang');
  const accountSel = document.getElementById('account');
  for (const email of accounts) {
    const opt = document.createElement('option');
    opt.value = email;
    opt.textContent = email;
    accountSel.appendChild(opt);
  }
  const nav = document.getElementById('nav');
  for (const key of ['console', 'portal', 'supplier', 'sourcing', 'review', 'supervision', 'admin']) {
    const btn = document.createElement('button');
    btn.dataset.i18n = `nav.${key}`;
    btn.addEventListener('click', () => showView(key));
    nav.appendChild(btn);
  }
  const steps = document.getElementById('steps');
  for (let n = 1; n <= 9; n += 1) {
    const btn = document.createElement('button');
    btn.dataset.i18n = `demo.step${n}`;
    btn.addEventListener('click', () => runStep(n));
    steps.appendChild(btn);
  }

  langSel.addEventListener('change', () => setLang(langSel.value));
  document.getElementById('loginBtn').addEventListener('click', async () => {
    const email = accountSel.value;
    await loginAs(email);
    document.getElementById('who').textContent = `${t('demo.loggedIn')}: ${email}`;
  });
  document.getElementById('runAll').addEventListener('click', async () => {
    await api('/demo/reset', 'POST', {});
    state.step = {};
    document.getElementById('log').innerHTML = '';
    for (let n = 1; n <= 9; n += 1) {
      const r = await runStep(n);
      if (!r.ok) break;
    }
    await refreshViews();
  });
  document.getElementById('reset').addEventListener('click', async () => {
    await api('/demo/reset', 'POST', {});
    state.step = {};
    document.getElementById('log').innerHTML = '';
    await refreshViews();
  });

  langSel.value = localStorage.getItem('mvp-lang') === 'zh-CN' ? 'zh-CN' : 'en';
  setLang(langSel.value);
}

init();
