/* Supervision: read-only oversight and the two-person export approval workflow. */
import { api, t, notify, quickLogin, failText } from '../core.js';

// Vue is loaded as a classic global build by index.html; bare specifiers such as
// `from 'Vue'` cannot be resolved by browsers without an import map.
const { ref, reactive, onMounted } = Vue;

const TABS = [
  { key: 'audit', label: 'supervision.tab.audit' },
  { key: 'screening', label: 'supervision.tab.screening' },
  { key: 'opening', label: 'supervision.tab.opening' },
  { key: 'publication', label: 'supervision.tab.publication' },
  { key: 'evidence', label: 'supervision.tab.evidence' },
];

export default {
  setup() {
    const overview = ref(null);
    const rows = ref([]);
    const tab = ref('audit');
    const filter = reactive({ entity: '', action: '' });
    const feedback = reactive({ tone: 'info', text: '' });
    const approvals = reactive({});

    async function loadOverview() {
      const token = await quickLogin('supervisor@example.com');
      overview.value = await api('/supervision/overview', { token }).catch(() => null);
    }
    async function loadRows() {
      const token = await quickLogin('supervisor@example.com');
      const path = {
        audit: `/supervision/audit?entity=${filter.entity}&action=${filter.action}`,
        screening: '/supervision/screening',
        opening: '/supervision/openings',
        publication: '/supervision/publications',
        evidence: '/supervision/evidence',
      }[tab.value];
      rows.value = await api(path, { token }).catch(() => []);
    }
    async function switchTab(key) {
      tab.value = key;
      await loadRows();
    }
    onMounted(async () => { await loadOverview(); await loadRows(); });

    async function requestExport(item) {
      try {
        const token = await quickLogin('admin@example.com');
        const result = await api('/audit/export-approvals', {
          method: 'POST', token,
          body: { entityType: 'evidence', entityId: item.id, reason: 'Leadership demo' },
        });
        approvals[item.id] = result.id;
        feedback.tone = 'info';
        feedback.text = `${t('supervision.export.request')}: ${result.id}`;
        notify(feedback.text, 'ok');
      } catch (error) {
        feedback.tone = 'error';
        feedback.text = failText(error);
      }
    }
    async function approveExport(item) {
      try {
        const token = await quickLogin('supervisor@example.com');
        await api(`/audit/export-approvals/${approvals[item.id]}/decide`, {
          method: 'POST', token, body: { decision: 'APPROVE' },
        });
        await api('/audit/exports', {
          method: 'POST', token, body: { packageId: item.id, approvalId: approvals[item.id] },
        });
        feedback.tone = 'success';
        feedback.text = t('supervision.export.done');
        notify(feedback.text, 'ok');
      } catch (error) {
        feedback.tone = 'error';
        feedback.text = failText(error);
      }
    }

    const columns = () => ({
      audit: [
        { key: 'id', label: 'ID' }, { key: 'at', label: t('ui.time') },
        { key: 'actor', label: t('supplier.screening.actor') }, { key: 'action', label: t('supervision.filterAction') },
        { key: 'entity', label: t('supervision.filterEntity') }, { key: 'dataClass', label: t('supplier.classification') },
      ],
      screening: [
        { key: 'id', label: 'ID' }, { key: 'node', label: t('supplier.screening.node') },
        { key: 'entityId', label: t('supervision.filterEntity') }, { key: 'matches', label: t('supplier.screening.rule') },
        { key: 'at', label: t('ui.time') }, { key: 'disposition', label: t('supplier.screening.disposition') },
      ],
      opening: [
        { key: 'id', label: 'ID' }, { key: 'openedAtLocal', label: t('common.time.local') },
        { key: 'openedAtUtc', label: t('common.time.utc') }, { key: 'zone', label: t('ui.zone') },
        { key: 'lines', label: t('sourcing.bids') }, { key: 'operator', label: t('supplier.screening.actor') },
      ],
      publication: [
        { key: 'id', label: 'ID' }, { key: 'projectId', label: t('sourcing.selectProject') },
        { key: 'type', label: t('portal.form.type') }, { key: 'workingDays', label: t('portal.workingDays') },
        { key: 'minimum', label: t('portal.minDays') }, { key: 'outcome', label: t('ui.status') },
      ],
      evidence: [
        { key: 'id', label: 'ID' }, { key: 'name', label: t('supervision.evidence.name') },
        { key: 'entityId', label: t('supervision.filterEntity') }, { key: 'fileHashes', label: t('supervision.evidence.files') },
      ],
    })[tab.value] || [];

    return { overview, rows, tab, tabs: TABS, filter, feedback, approvals, t, loadRows, switchTab, requestExport, approveExport, columns };
  },
  template: `
    <div class="col">
      <InfoBanner tone="warn" :text="t('supervision.readonlyBanner')" />
      <PanelCard :title="t('supervision.metrics')">
        <div class="grid-form">
          <div class="metric"><strong>{{ overview?.projects?.length ?? '-' }}</strong><span>{{ t('supervision.projects') }}</span></div>
          <div class="metric"><strong>{{ overview?.announcements ?? '-' }}</strong><span>{{ t('supervision.announcements') }}</span></div>
          <div class="metric"><strong>{{ overview?.screeningRecords ?? '-' }}</strong><span>{{ t('supervision.tab.screening') }}</span></div>
          <div class="metric"><strong>{{ overview?.blockedScreenings ?? '-' }}</strong><span>{{ t('supervision.blocked') }}</span></div>
          <div class="metric"><strong>{{ overview?.openingRecords ?? '-' }}</strong><span>{{ t('supervision.tab.opening') }}</span></div>
          <div class="metric"><strong>{{ overview?.objections ?? '-' }}</strong><span>{{ t('supervision.objections') }}</span></div>
        </div>
      </PanelCard>

      <PanelCard :title="t('supervision.tab.audit')">
        <template #actions><button class="btn small" type="button" @click="loadRows">{{ t('ui.refresh') }}</button></template>
        <TabsBar :tabs="tabs.map(item => ({ key: item.key, label: t(item.label) }))" :model-value="tab" @update:model-value="switchTab" />
        <div v-if="tab === 'audit'" class="divider" />
        <div v-if="tab === 'audit'" class="grid-form">
          <FieldRow :label="t('supervision.filterEntity')"><input v-model="filter.entity" type="text" /></FieldRow>
          <FieldRow :label="t('supervision.filterAction')"><input v-model="filter.action" type="text" /></FieldRow>
        </div>
        <div class="divider"></div>
        <InfoBanner v-if="feedback.text" :tone="feedback.tone" :text="feedback.text" />
        <DataTable :rows="rows" :columns="columns()" :empty-text="t('supervision.noRecords')">
          <template #cell-matches="{ value }">{{ (value || []).map(v => v.rule).join('; ') || t('ui.none') }}</template>
          <template #cell-lines="{ value }">{{ (value || []).length }}</template>
          <template #cell-fileHashes="{ value }">{{ (value || []).length }}</template>
          <template #cell-dataClass="{ value }"><StatusBadge :value="value || 'PUBLIC'" /></template>
          <template #actions="{ row }">
            <template v-if="tab === 'evidence'">
              <button class="btn small" type="button" :disabled="!!approvals[row.id]" @click="requestExport(row)">{{ t('supervision.export.request') }}</button>
              <button class="btn small" type="button" :disabled="!approvals[row.id]" @click="approveExport(row)">{{ t('supervision.export.approve') }}</button>
            </template>
            <span v-else class="muted small">{{ t('supervision.readonlyBanner') }}</span>
          </template>
        </DataTable>
      </PanelCard>
    </div>
  `,
};
