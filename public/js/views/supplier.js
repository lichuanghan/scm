/* Supplier system: registration, qualification, admission screening and resource library. */
import { api, session, t, tr, notify, quickLogin, failText } from '../core.js';

// Vue is loaded as a classic global build by index.html; bare specifiers such as
// `from 'Vue'` cannot be resolved by browsers without an import map.
const { ref, reactive, computed, onMounted } = Vue;

const ENTITIES = ['company', 'partnership', 'consortium', 'individual'];
const CATEGORIES = ['civil-works', 'equipment'];
const CATEGORY_KEYS = {
  'civil-works': 'supplier.category.civil',
  equipment: 'supplier.category.equipment',
};

export default {
  setup() {
    const tab = ref('register');
    const suppliers = ref([]);
    const template = ref(null);
    const selectedId = ref('');
    const docValues = reactive({});
    const feedback = reactive({ tone: 'info', text: '' });
    const screening = ref(null);
    const detail = ref(null);
    const detailOpen = ref(false);
    const reviewOpen = ref(false);
    const reviewReason = ref('');
    const reviewDecision = ref('MAINTAIN');
    const filters = reactive({ country: '', category: '', status: '' });

    const form = reactive({
      name: '', nameEn: '', entityType: 'company', country: 'TH',
      categories: ['civil-works'], email: '', idNumber: '', contactName: '',
      phone: '', privacyConsent: false,
    });

    const categoryLabel = (code) => t(CATEGORY_KEYS[code] || code);
    const docLabel = (code) => t(`supplier.doc.${code}`);
    const selected = computed(() => suppliers.value.find((s) => s.id === selectedId.value) || null);
    const requiredDocs = computed(() => {
      const rules = template.value?.qualificationRequired || {};
      const set = new Set();
      for (const cat of selected.value?.categories || []) for (const doc of rules[cat] || []) set.add(doc);
      return [...set];
    });
    const filtered = computed(() => suppliers.value.filter((s) =>
      (!filters.country || s.country === filters.country)
      && (!filters.category || s.categories.includes(filters.category))
      && (!filters.status || s.admissionStatus === filters.status)));

    async function load() {
      suppliers.value = await api('/suppliers', { token: null }).catch(() => []);
      template.value = await api('/config/template', { token: null }).catch(() => null);
      if (!selectedId.value && suppliers.value.length) selectedId.value = suppliers.value[0].id;
    }
    onMounted(load);

    async function register() {
      try {
        const created = await api('/suppliers', {
          method: 'POST', token: null,
          body: {
            name: form.name, nameEn: form.nameEn || form.name, entityType: form.entityType,
            country: form.country, categories: form.categories, email: form.email,
            idNumber: form.idNumber, contactName: form.contactName || form.name,
            phone: form.phone, privacyConsent: form.privacyConsent,
          },
        });
        feedback.tone = 'success';
        feedback.text = `${t('supplier.register.created')} ${created.id}`;
        notify(t('supplier.register.created'), 'ok');
        selectedId.value = created.id;
        await load();
        tab.value = 'admission';
      } catch (error) {
        feedback.tone = 'error';
        feedback.text = failText(error);
      }
    }

    async function submitQualifications() {
      try {
        const token = await quickLogin('alpha@example.com');
        const documents = requiredDocs.value.map((type) => ({ type, value: docValues[type] || 'demo-ref' }));
        const result = await api(`/suppliers/${selectedId.value}/qualifications`, {
          method: 'POST', token, body: { documents },
        });
        feedback.tone = 'success';
        feedback.text = `${t('supplier.qual.ok')}: ${result.id}`;
        notify(t('supplier.qual.ok'), 'ok');
        await load();
      } catch (error) {
        feedback.tone = 'error';
        feedback.text = `${failText(error)} ${error.details?.missing ? `${t('supplier.qual.missing')}: ${error.details.missing.join(', ')}` : ''}`;
      }
    }

    async function approveAdmission() {
      try {
        const token = await quickLogin('buyer@example.com');
        const result = await api(`/suppliers/${selectedId.value}/submit`, { method: 'POST', token, body: {} });
        screening.value = result.screening;
        feedback.tone = result.screening.hit ? 'error' : 'success';
        feedback.text = t(result.screening.hit ? 'supplier.admit.hit' : 'supplier.admit.pass');
        notify(feedback.text, result.screening.hit ? 'bad' : 'ok');
        if (result.screening.hit) {
          reviewDecision.value = 'MAINTAIN';
          reviewReason.value = '';
          reviewOpen.value = true;
        }
        await load();
      } catch (error) {
        feedback.tone = 'error';
        feedback.text = failText(error);
      }
    }

    async function manualReview() {
      try {
        const token = await quickLogin('compliance@example.com');
        const result = await api(`/screening/${screening.value.id}/review`, {
          method: 'POST', token,
          body: { decision: reviewDecision.value, reason: reviewReason.value },
        });
        screening.value = result;
        reviewOpen.value = false;
        notify(`${t('supplier.review.apply')}: ${result.disposition}`, 'ok');
      } catch (error) {
        notify(failText(error), 'bad');
      }
    }

    async function openDetail(item) {
      const token = await quickLogin('buyer@example.com').catch(() => null);
      detail.value = await api(`/suppliers/${item.id}`, { token }).catch(() => item);
      detailOpen.value = true;
    }

    return {
      tab, suppliers, template, selectedId, docValues, feedback, screening, detail, detailOpen,
      reviewOpen, reviewReason, reviewDecision, filters, form, ENTITIES, CATEGORIES, session, t,
      categoryLabel, docLabel, tr, selected, requiredDocs, filtered, load, register, submitQualifications,
      approveAdmission, manualReview, openDetail,
    };
  },
  template: `
    <div class="col">
      <PanelCard :title="t('nav.supplier')" :subtitle="t('supplier.screening.trace')">
        <template #actions>
          <button class="btn small" type="button" @click="load">{{ t('ui.refresh') }}</button>
        </template>
        <TabsBar :tabs="[
          { key: 'register', label: t('supplier.tab.register') },
          { key: 'admission', label: t('supplier.tab.admission') },
          { key: 'library', label: t('supplier.tab.library') }
        ]" v-model="tab" />

        <div v-if="tab === 'register'" style="margin-top:16px">
          <InfoBanner :tone="feedback.tone" :text="feedback.text" />
          <div class="grid-form">
            <FieldRow :label="t('supplier.name')"><input v-model="form.name" type="text" /></FieldRow>
            <FieldRow :label="t('supplier.nameEn')"><input v-model="form.nameEn" type="text" /></FieldRow>
            <FieldRow :label="t('supplier.entity')">
              <select v-model="form.entityType">
                <option v-for="type in ENTITIES" :key="type" :value="type">{{ tr('supplier.entityType.' + type) }}</option>
              </select>
            </FieldRow>
            <FieldRow :label="t('supplier.library.country')"><input v-model="form.country" type="text" /></FieldRow>
            <FieldRow :label="t('supplier.email')"><input v-model="form.email" type="email" /></FieldRow>
            <FieldRow :label="t('supplier.idNumber')"><input v-model="form.idNumber" type="text" /></FieldRow>
            <FieldRow :label="t('supplier.contactName')"><input v-model="form.contactName" type="text" /></FieldRow>
            <FieldRow :label="t('supplier.phone')"><input v-model="form.phone" type="text" /></FieldRow>
            <FieldRow :label="t('supplier.categories')" class="wide">
              <div class="row">
                <label v-for="cat in CATEGORIES" :key="cat" class="check">
                  <input type="checkbox" :value="cat" v-model="form.categories" /> {{ categoryLabel(cat) }}
                </label>
              </div>
            </FieldRow>
            <label class="check wide">
              <input type="checkbox" v-model="form.privacyConsent" /> {{ t('supplier.privacy') }}
            </label>
          </div>
          <div class="row" style="margin-top:14px">
            <button class="btn primary" type="button" @click="register">{{ t('supplier.register.submit') }}</button>
          </div>
        </div>

        <div v-else-if="tab === 'admission'" style="margin-top:16px">
          <InfoBanner :tone="feedback.tone" :text="feedback.text" />
          <div class="grid-form">
            <FieldRow :label="t('supplier.qual.selectSupplier')">
              <select v-model="selectedId">
                <option v-for="item in suppliers" :key="item.id" :value="item.id">{{ item.name }} ({{ item.id }})</option>
              </select>
            </FieldRow>
            <FieldRow :label="t('sourcing.status')">
              <StatusBadge :value="selected?.admissionStatus || 'NONE'" />
            </FieldRow>
          </div>
          <div class="divider"></div>
          <h4 class="section-title">{{ t('supplier.qual.required') }}</h4>
          <div v-if="!requiredDocs.length" class="banner">{{ t('ui.noData') }}</div>
          <div v-else class="grid-form">
            <FieldRow v-for="doc in requiredDocs" :key="doc" :label="docLabel(doc)">
              <input v-model="docValues[doc]" type="text" />
            </FieldRow>
          </div>
          <div class="row" style="margin-top:14px">
            <button class="btn primary" type="button" :disabled="!selectedId" @click="submitQualifications">{{ t('supplier.qual.submit') }}</button>
            <button class="btn" type="button" :disabled="!selectedId" @click="approveAdmission">{{ t('supplier.admit.approve') }}</button>
            <button class="btn small" type="button" :disabled="!selectedId" @click="openDetail(selected)">{{ t('ui.details') }}</button>
          </div>

          <div v-if="screening" class="divider" />
          <PanelCard v-if="screening" :title="t('supplier.screening.trace')" tight>
            <div class="row between">
              <StatusBadge :value="screening.hit ? 'BLOCKED_MANUAL_REVIEW' : 'PASS'" />
              <span class="small muted">{{ screening.id }}</span>
            </div>
            <KeyValue :pairs="{
              node: screening.node, rule: screening.matches?.map(m => m.rule).join('; ') || t('ui.none'),
              at: screening.at, actor: screening.actor, disposition: screening.disposition,
              reviewer: screening.reviewer || t('ui.none')
            }" />
          </PanelCard>
        </div>

        <div v-else style="margin-top:16px">
          <div class="grid-form">
            <FieldRow :label="t('supplier.library.country')"><input v-model="filters.country" type="text" /></FieldRow>
            <FieldRow :label="t('supplier.library.category')">
              <select v-model="filters.category"><option value="">{{ t('ui.all') }}</option><option v-for="cat in CATEGORIES" :key="cat" :value="cat">{{ categoryLabel(cat) }}</option></select>
            </FieldRow>
            <FieldRow :label="t('supplier.library.status')">
              <select v-model="filters.status"><option value="">{{ t('ui.all') }}</option><option value="APPROVED">APPROVED</option><option value="DRAFT">DRAFT</option><option value="BLOCKED_MANUAL_REVIEW">BLOCKED_MANUAL_REVIEW</option></select>
            </FieldRow>
          </div>
          <div class="divider"></div>
          <DataTable :rows="filtered" :empty-text="t('supplier.noSuppliers')" :columns="[
            { key: 'id', label: 'ID' },
            { key: 'name', label: t('supplier.name') },
            { key: 'country', label: t('supplier.library.country') },
            { key: 'categories', label: t('supplier.categories') },
            { key: 'admissionStatus', label: t('supplier.library.status') }
          ]">
            <template #cell-admissionStatus="{ value }"><StatusBadge :value="value" /></template>
            <template #actions="{ row }"><button class="btn small" type="button" @click="openDetail(row)">{{ t('ui.view') }}</button></template>
          </DataTable>
        </div>
      </PanelCard>
    </div>

    <ModalDialog :open="detailOpen" :title="t('supplier.library.detail')" @close="detailOpen = false">
      <template v-if="detail">
        <KeyValue :pairs="{
          id: detail.id, name: detail.name, nameEn: detail.nameEn,
          country: detail.country, categories: detail.categories,
          admissionStatus: detail.admissionStatus, screeningStatus: detail.screeningStatus,
          qualificationDocs: detail.qualificationDocs, contactName: detail.contactName || t('ui.none'),
          contactEmail: detail.contactEmail || t('ui.none')
        }" />
        <InfoBanner tone="warn" :text="t('supplier.library.masked')" />
      </template>
      <template #footer><button class="btn primary" type="button" @click="detailOpen = false">{{ t('ui.close') }}</button></template>
    </ModalDialog>

    <ModalDialog :open="reviewOpen" :title="t('supplier.review.decision')" @close="reviewOpen = false">
      <InfoBanner tone="error" :text="t('supplier.admit.blocked')" />
      <div class="col">
        <FieldRow :label="t('supplier.review.decision')">
          <select v-model="reviewDecision"><option value="MAINTAIN">{{ t('ui.reject') }}</option><option value="CLEAR">{{ t('ui.approve') }}</option></select>
        </FieldRow>
        <FieldRow :label="t('supplier.review.reason')"><input v-model="reviewReason" type="text" /></FieldRow>
      </div>
      <template #footer>
        <button class="btn" type="button" @click="reviewOpen = false">{{ t('ui.cancel') }}</button>
        <button class="btn primary" type="button" @click="manualReview">{{ t('supplier.review.apply') }}</button>
      </template>
    </ModalDialog>
  `,
};
