/* Sourcing workbench: guided stages from purchase request to bilingual award notice. */
import { api, session, t, tr, notify, go, quickLogin, failText, FLOW } from '../core.js';

// Vue is loaded as a classic global build by index.html; bare specifiers such as
// `from 'Vue'` cannot be resolved by browsers without an import map.
const { ref, reactive, computed, watch, onMounted } = Vue;

const STAGES = [
  { key: 'input', label: 'sourcing.stage.input', status: 'APPROVED' },
  { key: 'plan', label: 'sourcing.stage.plan', status: 'ANNOUNCED' },
  { key: 'bid', label: 'sourcing.stage.bid', status: 'BID_OPEN' },
  { key: 'open', label: 'sourcing.stage.open', status: 'OPENED' },
  { key: 'review', label: 'sourcing.stage.review', status: 'EVALUATING' },
  { key: 'award', label: 'sourcing.stage.award', status: 'PUBLISHED' },
];
const ORDER = ['DRAFT', 'APPROVED', 'ANNOUNCED', 'BID_OPEN', 'OPENED', 'EVALUATING', 'AWARD_PENDING', 'AWARDED', 'PUBLISHED', 'CLOSED'];

export default {
  setup() {
    const projects = ref([]);
    const selectedId = ref(FLOW.projectId || '');
    const project = ref(null);
    const bids = ref([]);
    const suppliers = ref([]);
    const template = ref(null);
    const opening = ref(null);
    const activeStage = ref('input');
    const approvalId = ref('');
    const feedback = reactive({ tone: 'info', text: '' });

    const request = reactive({
      title: '', category: 'civil-works', budgetRef: 'BA-2026-TH-001', method: 'open',
      sourceMode: 'local', amount: 9000000, name: 'Bangkok Plant Civil Works',
      nameEn: 'Bangkok Plant Civil Works', packageName: 'Lot 1', packageAmount: 9000000,
    });
    const schedule = reactive({ deadlineLocal: '2026-12-20T10:00', openingLocal: '2026-12-20T11:00' });
    const document = reactive({ zhTitle: '', zhBody: '', enTitle: '', enBody: '' });
    const change = reactive({ type: 'clarification', zh: '', en: '' });
    const invitedIds = ref([]);
    const bidForm = reactive({
      content: 'confidential technical and commercial proposal', price: '1000000 THB',
      idempotencyKey: '', now: '2026-12-15T10:00:00Z',
    });
    const winnerId = ref('');

    function localized(key, lang) { return session.bundles[lang]?.[key] || key; }
    function bilingual(titleKey, bodyKey) {
      return {
        'zh-CN': { title: localized(titleKey, 'zh-CN'), body: localized(bodyKey, 'zh-CN') },
        en: { title: localized(titleKey, 'en'), body: localized(bodyKey, 'en') },
      };
    }
    function report(error) {
      feedback.tone = 'error';
      feedback.text = failText(error);
      notify(feedback.text, 'bad');
    }
    function done(message) {
      feedback.tone = 'success';
      feedback.text = message;
      notify(message, 'ok');
    }

    async function loadProjects() {
      const token = await quickLogin('buyer@example.com');
      projects.value = await api('/projects', { token }).catch(() => []);
      template.value = await api('/config/template', { token: null }).catch(() => null);
      if (!selectedId.value && projects.value.length) selectedId.value = projects.value[0].id;
    }
    async function loadProject() {
      if (!selectedId.value) { project.value = null; return; }
      const token = await quickLogin('buyer@example.com');
      project.value = await api(`/projects/${selectedId.value}`, { token }).catch(() => null);
      if (!project.value) return;
      FLOW.projectId = selectedId.value;
      FLOW.packageId = project.value.packages?.[0]?.id || null;
      bids.value = await api(`/bids?projectId=${selectedId.value}`, { token }).catch(() => []);
      suppliers.value = await api('/suppliers?admissionStatus=APPROVED', { token }).catch(() => []);
      if (!winnerId.value && suppliers.value.length) winnerId.value = suppliers.value[0].id;
      document.zhTitle = localized('portal.type.procurement', 'zh-CN');
      document.zhBody = localized('portal.announcements', 'zh-CN');
      document.enTitle = localized('portal.type.procurement', 'en');
      document.enBody = localized('portal.announcements', 'en');
    }
    onMounted(loadProjects);
    watch(selectedId, loadProject);

    const currentIndex = computed(() => ORDER.indexOf(project.value?.status || 'DRAFT'));
    const stageState = (stage) => {
      const idx = ORDER.indexOf(stage.status);
      return currentIndex.value > idx ? 'past' : currentIndex.value === idx ? 'current' : '';
    };

    async function createProject() {
      try {
        const token = await quickLogin('buyer@example.com');
        const pr = await api('/purchase-requests', { method: 'POST', token, body: {
          title: request.title, category: request.category, budgetRef: request.budgetRef,
          method: request.method, sourceMode: request.sourceMode, amount: request.amount,
        } });
        const created = await api('/projects', { method: 'POST', token, body: {
          name: request.name, nameEn: request.nameEn, purchaseRequestId: pr.id, category: request.category,
        } });
        await api(`/projects/${created.id}/packages`, { method: 'POST', token, body: {
          name: request.packageName, category: request.category, estimatedAmount: request.packageAmount,
        } });
        await api(`/projects/${created.id}/approve`, { method: 'POST', token, body: {} });
        selectedId.value = created.id;
        activeStage.value = 'plan';
        await loadProjects();
        await loadProject();
        done(`${t('sourcing.project.create')}: ${created.id}`);
      } catch (error) { report(error); }
    }

    async function saveSchedule() {
      try {
        const token = await quickLogin('buyer@example.com');
        const result = await api(`/projects/${selectedId.value}/schedule`, {
          method: 'POST', token, body: { ...schedule },
        });
        await loadProject();
        done(`${t('sourcing.schedule.submit')}: ${result.deadline.local} (${result.deadline.offset}) / ${result.deadline.utc}`);
      } catch (error) { report(error); }
    }

    async function publishDocuments() {
      try {
        const token = await quickLogin('buyer@example.com');
        await api(`/projects/${selectedId.value}/documents`, {
          method: 'POST', token,
          body: { documents: [{ i18n: {
            'zh-CN': { title: document.zhTitle, body: document.zhBody },
            en: { title: document.enTitle, body: document.enBody },
          } }] },
        });
        await loadProject();
        done(t('sourcing.doc.publish'));
      } catch (error) { report(error); }
    }

    async function addChange() {
      try {
        const token = await quickLogin('buyer@example.com');
        const docId = project.value?.tenderDocuments?.[0]?.id;
        await api(`/projects/${selectedId.value}/changes`, {
          method: 'POST', token,
          body: {
            documentId: docId, type: change.type,
            i18n: { 'zh-CN': { title: change.zh, body: change.zh }, en: { title: change.en, body: change.en } },
          },
        });
        done(t('sourcing.doc.change'));
      } catch (error) { report(error); }
    }

    async function openBidding() {
      try {
        const token = await quickLogin('buyer@example.com');
        await api(`/projects/${selectedId.value}/open-bidding`, { method: 'POST', token, body: {} });
        await loadProject();
        done(t('sourcing.stage.bid'));
      } catch (error) { report(error); }
    }

    async function invite() {
      try {
        const token = await quickLogin('buyer@example.com');
        const result = await api(`/projects/${selectedId.value}/invite`, {
          method: 'POST', token, body: { supplierIds: invitedIds.value },
        });
        done(`${t('sourcing.invite.submit')}: ${result.length}`);
      } catch (error) { report(error); }
    }

    async function submitBid(late = false) {
      try {
        const token = await quickLogin('alpha@example.com');
        const key = bidForm.idempotencyKey || `bid-${Date.now()}`;
        const result = await api('/bids', {
          method: 'POST', token,
          body: {
            projectId: selectedId.value, packageId: FLOW.packageId,
            content: bidForm.content, priceDetail: bidForm.price,
            idempotencyKey: late ? `late-${Date.now()}` : key,
            now: late ? '2026-12-21T10:00:00Z' : bidForm.now,
          },
        });
        await loadProject();
        done(`${t('sourcing.bid.submit')}: ${result.id} | ${result.sha256.slice(0, 16)}...`);
      } catch (error) { report(error); }
    }

    async function withdraw(item) {
      try {
        const token = await quickLogin('alpha@example.com');
        await api(`/bids/${item.id}/withdraw`, { method: 'POST', token, body: {} });
        await loadProject();
        done(t('sourcing.bid.withdraw'));
      } catch (error) { report(error); }
    }

    async function openNow() {
      try {
        const token = await quickLogin('buyer@example.com');
        const result = await api(`/projects/${selectedId.value}/open`, {
          method: 'POST', token, body: { now: '2026-12-20T11:00:00Z' },
        });
        opening.value = result.record;
        await loadProject();
        done(`${t('sourcing.open.record')}: ${result.record.openedAtLocal} (${result.record.lines.length})`);
      } catch (error) { report(error); }
    }

    async function beginEvaluation() {
      try {
        const token = await quickLogin('buyer@example.com');
        await api(`/projects/${selectedId.value}/evaluate`, { method: 'POST', token, body: {} });
        await loadProject();
        activeStage.value = 'review';
        done(t('sourcing.eval.begin'));
      } catch (error) { report(error); }
    }

    async function proposeAward() {
      try {
        const token = await quickLogin('buyer@example.com');
        const result = await api(`/projects/${selectedId.value}/award`, {
          method: 'POST', token, body: { winnerSupplierId: winnerId.value },
        });
        approvalId.value = result.approvalId;
        await loadProject();
        done(`${t('sourcing.award.propose')}: ${approvalId.value}`);
      } catch (error) { report(error); }
    }

    async function approveAward() {
      try {
        const token = await quickLogin('buyer@example.com');
        await api(`/approvals/${approvalId.value}/decide`, { method: 'POST', token, body: { decision: 'APPROVE' } });
        await loadProject();
        done(t('sourcing.award.approve'));
      } catch (error) { report(error); }
    }

    async function publishAward() {
      try {
        const token = await quickLogin('buyer@example.com');
        await api(`/projects/${selectedId.value}/publish`, { method: 'POST', token, body: {} });
        await api('/announcements', {
          method: 'POST', token,
          body: {
            projectId: selectedId.value, type: 'result',
            i18n: bilingual('portal.type.result', 'portal.result'),
            publishStart: '2026-12-21T00:00:00Z', publishEnd: '2026-12-25T00:00:00Z',
          },
        });
        await loadProject();
        done(t('sourcing.award.resultNotice'));
      } catch (error) { report(error); }
    }

    return {
      projects, selectedId, project, bids, suppliers, template, opening, activeStage, approvalId,
      feedback, request, schedule, document, change, invitedIds, bidForm, winnerId, session, t,
      STAGES, tr, stageState, loadProjects, loadProject, createProject, saveSchedule, publishDocuments,
      addChange, openBidding, invite, submitBid, withdraw, openNow, beginEvaluation,
      proposeAward, approveAward, publishAward, go,
    };
  },
  template: `
    <div class="col">
      <PanelCard :title="t('nav.sourcing')" :subtitle="t('sourcing.timeline')">
        <template #actions>
          <button class="btn small" type="button" @click="loadProjects">{{ t('ui.refresh') }}</button>
        </template>
        <div class="grid-form">
          <FieldRow :label="t('sourcing.selectProject')">
            <select v-model="selectedId">
              <option value="">{{ t('ui.none') }}</option>
              <option v-for="item in projects" :key="item.id" :value="item.id">{{ item.name }} ({{ item.id }})</option>
            </select>
          </FieldRow>
          <FieldRow :label="t('sourcing.status')"><StatusBadge :value="project?.status || 'DRAFT'" /></FieldRow>
        </div>
        <div class="divider"></div>
        <div class="pills">
          <button v-for="stage in STAGES" :key="stage.key" type="button" class="pill"
            :class="{ active: activeStage === stage.key }" @click="activeStage = stage.key">
            {{ t(stage.label) }}
            <StatusBadge v-if="stageState(stage) === 'past'" value="DONE" />
          </button>
        </div>
        <div v-if="project" class="divider" />
        <div v-if="project" class="timeline">
          <div v-for="stage in STAGES" :key="stage.key" class="tl-item" :class="stageState(stage)">
            <div class="tl-dot">{{ stageState(stage) === 'past' ? 'OK' : stageState(stage) === 'current' ? 'NOW' : '-' }}</div>
            <div class="tl-body"><strong>{{ t(stage.label) }}</strong><span>{{ stage.status }}</span></div>
          </div>
        </div>
      </PanelCard>

      <PanelCard :title="tr('sourcing.stage.' + activeStage)">
        <InfoBanner :tone="feedback.tone" :text="feedback.text" />

        <div v-if="activeStage === 'input'" class="grid-form">
          <FieldRow :label="t('sourcing.pr.title')"><input v-model="request.title" type="text" /></FieldRow>
          <FieldRow :label="t('sourcing.pr.category')">
            <select v-model="request.category"><option value="civil-works">{{ t('supplier.category.civil') }}</option><option value="equipment">{{ t('supplier.category.equipment') }}</option></select>
          </FieldRow>
          <FieldRow :label="t('sourcing.budgetRef')"><input v-model="request.budgetRef" type="text" /></FieldRow>
          <FieldRow :label="t('sourcing.pr.amount')"><input v-model.number="request.amount" type="number" /></FieldRow>
          <FieldRow :label="t('sourcing.project.name')"><input v-model="request.name" type="text" /></FieldRow>
          <FieldRow :label="t('sourcing.project.nameEn')"><input v-model="request.nameEn" type="text" /></FieldRow>
          <FieldRow :label="t('sourcing.method')">
            <select v-model="request.method"><option value="open">{{ t('sourcing.method.open') }}</option><option value="invited">{{ t('sourcing.method.invited') }}</option><option value="inquiry">{{ t('sourcing.method.inquiry') }}</option></select>
          </FieldRow>
          <FieldRow :label="t('sourcing.sourceMode')">
            <select v-model="request.sourceMode"><option value="local">{{ t('sourcing.sourceMode.local') }}</option><option value="thirdCountry">{{ t('sourcing.sourceMode.thirdCountry') }}</option><option value="domesticExport">{{ t('sourcing.sourceMode.domesticExport') }}</option></select>
          </FieldRow>
          <FieldRow :label="t('sourcing.pkg.name')"><input v-model="request.packageName" type="text" /></FieldRow>
          <FieldRow :label="t('sourcing.pkg.amount')"><input v-model.number="request.packageAmount" type="number" /></FieldRow>
          <InfoBanner class="wide" tone="info" :text="t('sourcing.createHint')" />
          <div class="wide row"><button class="btn primary" type="button" @click="createProject">{{ t('sourcing.pr.submit') }}</button></div>
        </div>

        <div v-else-if="activeStage === 'plan'">
          <div v-if="!project"><div class="banner">{{ t('sourcing.noProject') }}</div></div>
          <template v-else>
            <KeyValue :pairs="{
              id: project.id, code: project.code, zone: project.timeZone, currency: project.currency,
              minDays: project.publicationMinDays, method: project.method, sourceMode: project.sourceMode,
              deadlineLocal: project.deadline?.local || t('ui.none'), deadlineUtc: project.deadline?.utc || t('ui.none')
            }" />
            <div class="divider"></div>
            <div class="grid-form">
              <FieldRow :label="t('sourcing.deadline')"><input v-model="schedule.deadlineLocal" type="datetime-local" /></FieldRow>
              <FieldRow :label="t('sourcing.opening')"><input v-model="schedule.openingLocal" type="datetime-local" /></FieldRow>
            </div>
            <div class="row" style="margin-top:12px"><button class="btn" type="button" @click="saveSchedule">{{ t('sourcing.schedule.submit') }}</button></div>
            <div class="divider"></div>
            <div class="grid-form">
              <FieldRow :label="t('sourcing.doc.zhTitle')"><input v-model="document.zhTitle" type="text" /></FieldRow>
              <FieldRow :label="t('sourcing.doc.enTitle')"><input v-model="document.enTitle" type="text" /></FieldRow>
              <FieldRow :label="t('sourcing.doc.zhBody')"><textarea v-model="document.zhBody"></textarea></FieldRow>
              <FieldRow :label="t('sourcing.doc.enBody')"><textarea v-model="document.enBody"></textarea></FieldRow>
            </div>
            <div class="row" style="margin-top:12px">
              <button class="btn primary" type="button" @click="publishDocuments">{{ t('sourcing.doc.publish') }}</button>
            </div>
            <div v-if="project.tenderDocuments?.length" class="divider" />
            <div v-if="project.tenderDocuments?.length">
              <h4 class="section-title">{{ t('sourcing.doc.version') }}</h4>
              <DataTable :rows="project.tenderDocuments" :columns="[
                { key: 'id', label: 'ID' }, { key: 'version', label: t('sourcing.doc.version') },
                { key: 'publishedAt', label: t('ui.time') }, { key: 'immutable', label: t('ui.zone') }
              ]" />
            </div>
            <div class="divider"></div>
            <div class="grid-form">
              <FieldRow :label="t('sourcing.doc.changeType')">
                <select v-model="change.type"><option value="clarification">clarification</option><option value="correction">correction</option></select>
              </FieldRow>
              <FieldRow :label="t('portal.zhVersion') + ' - ' + t('portal.form.body')"><input v-model="change.zh" type="text" /></FieldRow>
              <FieldRow :label="t('portal.enVersion') + ' - ' + t('portal.form.body')"><input v-model="change.en" type="text" /></FieldRow>
            </div>
            <div class="row" style="margin-top:10px"><button class="btn small" type="button" @click="addChange">{{ t('sourcing.doc.change') }}</button></div>
          </template>
        </div>

        <div v-else-if="activeStage === 'bid'">
          <div v-if="!project"><div class="banner">{{ t('sourcing.noProject') }}</div></div>
          <template v-else>
            <div class="row">
              <button class="btn" type="button" @click="openBidding">{{ t('sourcing.stage.bid') }}</button>
            </div>
            <div class="divider"></div>
            <h4 class="section-title">{{ t('sourcing.invite.select') }}</h4>
            <div class="row">
              <label v-for="item in suppliers" :key="item.id" class="check">
                <input type="checkbox" :value="item.id" v-model="invitedIds" /> {{ item.name }} ({{ item.id }})
              </label>
            </div>
            <div class="row" style="margin-top:10px"><button class="btn small" type="button" @click="invite">{{ t('sourcing.invite.submit') }}</button></div>
            <div class="divider"></div>
            <div class="grid-form">
              <FieldRow :label="t('sourcing.bid.content')"><textarea v-model="bidForm.content"></textarea></FieldRow>
              <FieldRow :label="t('sourcing.bid.price')"><input v-model="bidForm.price" type="text" /></FieldRow>
              <FieldRow :label="t('sourcing.bid.key')"><input v-model="bidForm.idempotencyKey" type="text" /></FieldRow>
              <FieldRow :label="t('sourcing.bid.now')"><input v-model="bidForm.now" type="text" /></FieldRow>
            </div>
            <div class="row" style="margin-top:12px">
              <button class="btn primary" type="button" @click="submitBid(false)">{{ t('sourcing.bid.submit') }}</button>
              <button class="btn danger" type="button" @click="submitBid(true)">{{ t('sourcing.bid.lateProbe') }}</button>
            </div>
            <div class="divider"></div>
            <h4 class="section-title">{{ t('sourcing.bids') }}</h4>
            <DataTable :rows="bids" :empty-text="t('ui.noData')" :columns="[
              { key: 'id', label: 'ID' }, { key: 'supplierId', label: t('supplier.name') },
              { key: 'status', label: t('ui.status') }, { key: 'cipherPreview', label: t('sourcing.bid.cipher') },
              { key: 'sha256', label: t('sourcing.bid.sha') }, { key: 'submittedAt', label: t('ui.time') }
            ]">
              <template #cell-status="{ value }"><StatusBadge :value="value" /></template>
              <template #actions="{ row }">
                <button class="btn small" type="button" :disabled="row.status !== 'ENCRYPTED_SUBMITTED'" @click="withdraw(row)">{{ t('sourcing.bid.withdraw') }}</button>
              </template>
            </DataTable>
          </template>
        </div>

        <div v-else-if="activeStage === 'open'">
          <div v-if="!project"><div class="banner">{{ t('sourcing.noProject') }}</div></div>
          <template v-else>
            <button class="btn primary" type="button" @click="openNow">{{ t('sourcing.open.run') }}</button>
            <div v-if="opening" class="divider" />
            <PanelCard v-if="opening" :title="t('sourcing.open.record')" tight>
              <KeyValue :pairs="{
                id: opening.id, utc: opening.openedAtUtc, local: opening.openedAtLocal,
                zone: opening.zone, lines: opening.lines?.length || 0, operator: opening.operator
              }" />
              <DataTable :rows="opening.lines || []" :columns="[
                { key: 'bidId', label: 'ID' }, { key: 'supplierId', label: t('supplier.name') },
                { key: 'decryptOk', label: t('sourcing.open.decrypted') }, { key: 'sha256', label: t('sourcing.bid.sha') }
              ]" />
            </PanelCard>
          </template>
        </div>

        <div v-else-if="activeStage === 'review'">
          <div v-if="!project"><div class="banner">{{ t('sourcing.noProject') }}</div></div>
          <template v-else>
            <InfoBanner tone="info" :text="t('review.stepFlow')" />
            <div class="row" style="margin-top:12px">
              <button class="btn" type="button" @click="beginEvaluation">{{ t('sourcing.eval.begin') }}</button>
              <button class="btn primary" type="button" @click="go('review')">{{ t('sourcing.eval.goReview') }}</button>
            </div>
          </template>
        </div>

        <div v-else>
          <div v-if="!project"><div class="banner">{{ t('sourcing.noProject') }}</div></div>
          <template v-else>
            <div class="grid-form">
              <FieldRow :label="t('sourcing.award.winner')">
                <select v-model="winnerId"><option v-for="item in suppliers" :key="item.id" :value="item.id">{{ item.name }} ({{ item.id }})</option></select>
              </FieldRow>
              <FieldRow :label="t('ui.status')"><StatusBadge :value="project.status" /></FieldRow>
            </div>
            <div class="row" style="margin-top:14px">
              <button class="btn" type="button" @click="proposeAward">{{ t('sourcing.award.propose') }}</button>
              <button class="btn" type="button" :disabled="!approvalId" @click="approveAward">{{ t('sourcing.award.approve') }}</button>
              <button class="btn primary" type="button" :disabled="project.status !== 'AWARDED'" @click="publishAward">{{ t('sourcing.award.publish') }}</button>
            </div>
            <div v-if="approvalId" class="divider" />
            <KeyValue v-if="approvalId" :pairs="{ approvalId, winnerSupplierId: project.winnerSupplierId || winnerId, notice: t('sourcing.award.resultNotice') }" />
          </template>
        </div>
      </PanelCard>
    </div>
  `,
};
