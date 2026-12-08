/* Platform admin: configuration only, no business data operations. */
import { api, t, notify, quickLogin, failText } from '../core.js';

// Vue is loaded as a classic global build by index.html; bare specifiers such as
// `from 'Vue'` cannot be resolved by browsers without an import map.
const { ref, reactive, onMounted } = Vue;

const TABS = [
  { key: 'template', label: 'admin.tab.template' },
  { key: 'params', label: 'admin.tab.params' },
  { key: 'classification', label: 'admin.tab.classification' },
  { key: 'i18n', label: 'admin.tab.i18n' },
  { key: 'integration', label: 'admin.tab.integration' },
];

export default {
  setup() {
    const tab = ref('template');
    const template = ref(null);
    const classification = ref([]);
    const missing = ref([]);
    const integration = reactive({ org: [], blacklist: [], categories: [], rates: null });
    const params = reactive({ key: 'evaluation.minValidBids', value: '3' });
    const feedback = reactive({ tone: 'info', text: '' });

    async function load() {
      const admin = await quickLogin('admin@example.com');
      template.value = await api('/config/template', { token: null }).catch(() => null);
      classification.value = await api('/config/classification', { token: admin }).catch(() => []);
      missing.value = await api('/i18n/missing-keys', { token: admin }).then((r) => r.keys || []).catch(() => []);
      const supervisor = await quickLogin('supervisor@example.com');
      integration.org = await api('/integration/org', { token: supervisor }).catch(() => []);
      integration.blacklist = await api('/integration/blacklist', { token: supervisor }).catch(() => []);
      integration.categories = await api('/integration/categories', { token: supervisor }).catch(() => []);
      integration.rates = await api('/integration/rates', { token: supervisor }).catch(() => null);
    }
    onMounted(load);

    async function saveParam() {
      try {
        const admin = await quickLogin('admin@example.com');
        let value = params.value;
        try { value = JSON.parse(params.value); } catch { /* keep as string */ }
        await api('/config/params', { method: 'POST', token: admin, body: { key: params.key, value } });
        feedback.tone = 'success';
        feedback.text = `${t('admin.param.saved')}: ${params.key}`;
        notify(feedback.text, 'ok');
      } catch (error) {
        feedback.tone = 'error';
        feedback.text = failText(error);
      }
    }

    function classificationRows() {
      if (Array.isArray(classification.value)) return classification.value;
      return Object.entries(classification.value || {}).map(([field, meta]) => ({ field, ...(meta || {}) }));
    }

    return { tab, tabs: TABS, template, classification, missing, integration, params, feedback, t, load, saveParam, classificationRows };
  },
  template: `
    <div class="col">
      <InfoBanner tone="warn" :text="t('admin.configBanner')" />
      <PanelCard :title="t('nav.admin')">
        <template #actions><button class="btn small" type="button" @click="load">{{ t('ui.refresh') }}</button></template>
        <TabsBar :tabs="tabs.map(item => ({ key: item.key, label: t(item.label) }))" v-model="tab" />
        <div class="divider"></div>
        <InfoBanner v-if="feedback.text" :tone="feedback.tone" :text="feedback.text" />

        <div v-if="tab === 'template'">
          <KeyValue v-if="template" :pairs="{
            id: template.id, country: template.countryCode, currency: template.currency,
            zone: template.timeZone, minDays: template.publicationMinDays,
            langs: template.langs, approvalFlowId: template.approvalFlowId, workweek: template.workweek
          }" />
          <div v-if="template" class="divider" />
          <h4 class="section-title">{{ t('admin.tpl.qualifications') }}</h4>
          <CodeBox :value="template?.qualificationRequired || {}" />
        </div>

        <div v-else-if="tab === 'params'">
          <div class="grid-form">
            <FieldRow :label="t('admin.param.key')"><input v-model="params.key" type="text" /></FieldRow>
            <FieldRow :label="t('admin.param.value')" :hint="t('admin.param.saved')"><input v-model="params.value" type="text" /></FieldRow>
          </div>
          <div class="row" style="margin-top:12px"><button class="btn primary" type="button" @click="saveParam">{{ t('admin.param.save') }}</button></div>
        </div>

        <div v-else-if="tab === 'classification'">
          <DataTable :rows="classificationRows()" :empty-text="t('ui.noData')" :columns="[
            { key: 'field', label: t('admin.class.field') },
            { key: 'level', label: t('admin.class.level') }
          ]">
            <template #cell-level="{ value }"><StatusBadge :value="value" /></template>
          </DataTable>
        </div>

        <div v-else-if="tab === 'i18n'">
          <InfoBanner v-if="!missing.length" tone="success" :text="t('admin.noMissing')" />
          <DataTable v-else :rows="missing.map(key => ({ key }))" :columns="[
            { key: 'key', label: t('admin.missingKeys') }
          ]" />
        </div>

        <div v-else>
          <div class="view-grid two">
            <PanelCard :title="t('admin.integration.org')" tight><CodeBox :value="integration.org" /></PanelCard>
            <PanelCard :title="t('admin.integration.blacklist')" tight><CodeBox :value="integration.blacklist" /></PanelCard>
            <PanelCard :title="t('admin.integration.categories')" tight><CodeBox :value="integration.categories" /></PanelCard>
            <PanelCard :title="t('admin.integration.rates')" tight><CodeBox :value="integration.rates" /></PanelCard>
          </div>
        </div>
      </PanelCard>
    </div>
  `,
};
