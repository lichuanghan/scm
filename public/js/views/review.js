/* Review room: expert extraction, committee, check-in, scores, aggregation and report. */
import { api, session, t, notify, quickLogin, failText, FLOW } from '../core.js';

// Vue is loaded as a classic global build by index.html; bare specifiers such as
// `from 'Vue'` cannot be resolved by browsers without an import map.
const { ref, reactive, computed, watch, onMounted } = Vue;

export default {
  setup() {
    const projects = ref([]);
    const selectedId = ref(FLOW.projectId || '');
    const experts = ref([]);
    const state = ref({ extractionRecords: [], committees: [], checkIns: [], scoreSheets: [], aggregations: [], reviewReports: [] });
    const feedback = reactive({ tone: 'info', text: '' });
    const extractForm = reactive({ specialty: 'civil-works', count: 5 });
    const chairId = ref('');
    const scoreForm = reactive({ expertId: '', technical: 80, commercial: 70, price: 90, comment: 'demo score' });

    const extraction = computed(() => state.value.extractionRecords.slice(-1)[0] || null);
    const committee = computed(() => state.value.committees.slice(-1)[0] || null);
    const aggregation = computed(() => state.value.aggregations.slice(-1)[0] || null);
    const report = computed(() => state.value.reviewReports.slice(-1)[0] || null);
    const drawnExperts = computed(() => (extraction.value?.drawn || []).map((id) =>
      experts.value.find((e) => e.id === id) || { id, name: id, specialty: '-' }));
    const checkedIn = (id) => state.value.checkIns.some((c) => c.expertId === id);

    function reportError(error) {
      feedback.tone = 'error';
      feedback.text = failText(error);
      notify(feedback.text, 'bad');
    }
    function reportDone(message) {
      feedback.tone = 'success';
      feedback.text = message;
      notify(message, 'ok');
    }

    async function loadProjects() {
      const token = await quickLogin('buyer@example.com');
      projects.value = await api('/projects', { token }).catch(() => []);
      experts.value = await api('/experts', { token }).catch(() => []);
      if (!selectedId.value && projects.value.length) selectedId.value = projects.value[0].id;
    }
    async function loadState() {
      if (!selectedId.value) return;
      const token = await quickLogin('buyer@example.com');
      state.value = await api(`/reviews/${selectedId.value}/state`, { token }).catch(() => state.value);
      if (!chairId.value && extraction.value?.drawn?.length) chairId.value = extraction.value.drawn[0];
      if (!scoreForm.expertId && extraction.value?.drawn?.length) scoreForm.expertId = extraction.value.drawn[0];
    }
    onMounted(loadProjects);
    watch(selectedId, loadState);

    async function extract() {
      try {
        const token = await quickLogin('buyer@example.com');
        const result = await api(`/reviews/${selectedId.value}/extract`, {
          method: 'POST', token, body: { specialty: extractForm.specialty, count: extractForm.count },
        });
        await loadState();
        reportDone(`${result.record.id}: ${result.record.drawn.join(', ')}`);
      } catch (error) { reportError(error); }
    }

    async function formCommittee() {
      try {
        const token = await quickLogin('buyer@example.com');
        const result = await api(`/reviews/${selectedId.value}/committee`, {
          method: 'POST', token, body: { chairId: chairId.value },
        });
        await loadState();
        reportDone(`${result.id}: ${result.members.length}`);
      } catch (error) { reportError(error); }
    }

    async function checkIn(expertId) {
      try {
        const token = await quickLogin('expert@example.com');
        await api(`/reviews/${selectedId.value}/check-in`, {
          method: 'POST', token, body: { expertId, identityVerified: true },
        });
        await loadState();
        reportDone(t('review.checkIn'));
      } catch (error) { reportError(error); }
    }

    async function submitScore() {
      try {
        const token = await quickLogin('expert@example.com');
        const result = await api(`/reviews/${selectedId.value}/scores`, {
          method: 'POST', token,
          body: {
            expertId: scoreForm.expertId,
            scores: { technical: Number(scoreForm.technical), commercial: Number(scoreForm.commercial), price: Number(scoreForm.price) },
            comment: scoreForm.comment,
          },
        });
        await loadState();
        reportDone(`${t('review.submitScore')}: ${result.total}`);
      } catch (error) { reportError(error); }
    }

    async function aggregate() {
      try {
        const token = await quickLogin('buyer@example.com');
        const result = await api(`/reviews/${selectedId.value}/aggregate`, { method: 'POST', token, body: {} });
        await loadState();
        reportDone(`${t('review.average')}: ${result.average}`);
      } catch (error) { reportError(error); }
    }

    async function generateReport() {
      try {
        const token = await quickLogin('buyer@example.com');
        const result = await api(`/reviews/${selectedId.value}/report`, { method: 'POST', token, body: {} });
        await loadState();
        reportDone(`${t('review.report')}: ${result.signature.status}`);
      } catch (error) { reportError(error); }
    }

    return {
      projects, selectedId, experts, state, feedback, extractForm, chairId, scoreForm, session, t,
      extraction, committee, aggregation, report, drawnExperts, checkedIn,
      loadProjects, loadState, extract, formCommittee, checkIn, submitScore, aggregate, generateReport,
    };
  },
  template: `
    <div class="col">
      <PanelCard :title="t('nav.review')" :subtitle="t('review.stepFlow')">
        <template #actions>
          <button class="btn small" type="button" @click="loadState">{{ t('ui.refresh') }}</button>
        </template>
        <div class="grid-form">
          <FieldRow :label="t('review.selectProject')">
            <select v-model="selectedId"><option value="">{{ t('ui.none') }}</option><option v-for="item in projects" :key="item.id" :value="item.id">{{ item.name }} ({{ item.id }})</option></select>
          </FieldRow>
          <FieldRow :label="t('review.specialty')">
            <select v-model="extractForm.specialty"><option value="civil-works">{{ t('supplier.category.civil') }}</option><option value="equipment">{{ t('supplier.category.equipment') }}</option></select>
          </FieldRow>
        </div>
        <div class="divider"></div>
        <InfoBanner :tone="feedback.tone" :text="feedback.text" />
        <div class="row">
          <button class="btn primary" type="button" :disabled="!selectedId" @click="extract">{{ t('review.runExtract') }}</button>
          <button class="btn" type="button" :disabled="!extraction" @click="formCommittee">{{ t('review.formCommittee') }}</button>
          <button class="btn" type="button" :disabled="!aggregation" @click="aggregate">{{ t('review.aggregate') }}</button>
          <button class="btn" type="button" :disabled="!aggregation" @click="generateReport">{{ t('review.report') }}</button>
        </div>
      </PanelCard>

      <div class="view-grid two">
        <PanelCard :title="t('review.pool')">
          <DataTable :rows="experts" :empty-text="t('ui.noData')" :columns="[
            { key: 'id', label: 'ID' }, { key: 'name', label: t('supplier.name') },
            { key: 'specialty', label: t('review.specialty') }, { key: 'status', label: t('ui.status') }
          ]" />
        </PanelCard>

        <PanelCard :title="t('review.drawn')">
          <div v-if="!extraction" class="banner">{{ t('review.noCommittee') }}</div>
          <template v-else>
            <KeyValue :pairs="{
              id: extraction.id, specialty: extraction.specialty, count: extraction.drawn.length,
              matched: extraction.matchedSpecialtyCount, basis: extraction.basis, at: extraction.at, actor: extraction.actor
            }" />
            <div class="divider"></div>
            <div class="pills"><span v-for="item in drawnExperts" :key="item.id" class="pill">{{ item.id }} - {{ item.name }}</span></div>
          </template>
        </PanelCard>
      </div>

      <PanelCard :title="t('review.formCommittee')">
        <div v-if="!committee" class="banner">{{ t('review.noCommittee') }}</div>
        <template v-else>
          <div class="grid-form">
            <FieldRow :label="t('review.chair')">
              <select v-model="chairId"><option v-for="item in committee.members" :key="item" :value="item">{{ item }}</option></select>
            </FieldRow>
            <FieldRow :label="t('review.discipline')"><StatusBadge value="CONFIRMED" /></FieldRow>
          </div>
          <div class="divider"></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>{{ t('review.checkIn') }}</th><th>{{ t('common.action') }}</th></tr></thead>
              <tbody>
                <tr v-for="item in committee.members" :key="item">
                  <td>{{ item }}</td>
                  <td><StatusBadge :value="checkedIn(item) ? 'CHECKED_IN' : 'PENDING'" /></td>
                  <td><button class="btn small" type="button" :disabled="checkedIn(item)" @click="checkIn(item)">{{ t('ui.confirm') }}</button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </PanelCard>

      <PanelCard :title="t('review.scoreFor')">
        <InfoBanner tone="info" :text="t('review.scoreHint')" />
        <div class="grid-form">
          <FieldRow :label="t('review.scoreFor')">
            <select v-model="scoreForm.expertId"><option v-for="item in experts" :key="item.id" :value="item.id">{{ item.id }} - {{ item.name }}</option></select>
          </FieldRow>
          <FieldRow :label="t('review.technical')"><input v-model.number="scoreForm.technical" type="number" /></FieldRow>
          <FieldRow :label="t('review.commercial')"><input v-model.number="scoreForm.commercial" type="number" /></FieldRow>
          <FieldRow :label="t('review.price')"><input v-model.number="scoreForm.price" type="number" /></FieldRow>
          <FieldRow :label="t('review.comment')"><input v-model="scoreForm.comment" type="text" /></FieldRow>
        </div>
        <div class="row" style="margin-top:12px"><button class="btn primary" type="button" :disabled="!committee" @click="submitScore">{{ t('review.submitScore') }}</button></div>
        <div class="divider"></div>
        <h4 class="section-title">{{ t('review.sheets') }}</h4>
        <DataTable :rows="state.scoreSheets" :empty-text="t('ui.noData')" :columns="[
          { key: 'id', label: 'ID' }, { key: 'expertId', label: 'Expert' },
          { key: 'scores', label: t('review.scores') }, { key: 'total', label: t('ui.summary') },
          { key: 'comment', label: t('review.comment') }
        ]" />
      </PanelCard>

      <div class="view-grid two">
        <PanelCard :title="t('review.aggregate')">
          <div v-if="!aggregation" class="banner">{{ t('ui.noData') }}</div>
          <template v-else>
            <KeyValue :pairs="{
              id: aggregation.id, average: aggregation.average, sheetCount: aggregation.sheetCount,
              validBids: aggregation.validBids, trimmed: aggregation.trimmed.join(', ') || t('ui.none')
            }" />
            <div class="divider"></div>
            <DataTable :rows="aggregation.ranking || []" :columns="[
              { key: 'bidId', label: 'Bid' }, { key: 'supplierId', label: t('supplier.name') }, { key: 'score', label: t('review.average') }
            ]" />
          </template>
        </PanelCard>
        <PanelCard :title="t('review.report')">
          <div v-if="!report" class="banner">{{ t('ui.noData') }}</div>
          <template v-else>
            <KeyValue :pairs="{
              id: report.id, aggregationId: report.aggregationId,
              status: report.signature.status, fileHash: report.signature.fileHash || t('ui.none'),
              at: report.at
            }" />
            <InfoBanner tone="success" :text="t('review.signature')" />
          </template>
        </PanelCard>
      </div>
    </div>
  `,
};
