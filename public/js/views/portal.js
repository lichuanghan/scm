/* Portal: announcement browsing, bilingual notice detail and publish form. */
import { api, session, t, notify, go, quickLogin, failText } from '../core.js';

// Vue is loaded as a classic global build by index.html; bare specifiers such as
// `from 'Vue'` cannot be resolved by browsers without an import map.
const { ref, reactive, onMounted } = Vue;

const TYPES = ['procurement', 'prequalification', 'clarification', 'result', 'singleSource'];
const TYPE_KEYS = {
  procurement: 'portal.type.procurement',
  prequalification: 'portal.type.prequalification',
  clarification: 'portal.type.clarification',
  result: 'portal.type.result',
  singleSource: 'portal.type.singleSource',
};

export default {
  setup() {
    const announcements = ref([]);
    const projects = ref([]);
    const filter = ref('');
    const noticeOpen = ref(false);
    const current = ref(null);
    const detailLang = ref(session.lang);
    const publishOpen = ref(false);
    const feedback = reactive({ tone: 'info', text: '' });
    const form = reactive({
      projectId: '', type: 'procurement', publishStart: '2026-12-08T00:00',
      publishEnd: '2026-12-12T00:00', zhTitle: '', zhBody: '', enTitle: '', enBody: '',
    });

    const typeLabel = (type) => t(TYPE_KEYS[type] || 'portal.allTypes');
    const pick = (a, field) => a?.i18n?.[session.lang]?.[field] || a?.i18n?.en?.[field] || '';

    async function load() {
      announcements.value = await api('/announcements', { token: null }).catch(() => []);
    }
    onMounted(load);

    async function openPublish() {
      const token = await quickLogin('buyer@example.com');
      projects.value = await api('/projects', { token }).catch(() => []);
      form.projectId = projects.value[0]?.id || '';
      applyTemplateText();
      feedback.tone = 'info';
      feedback.text = `${t('portal.bilingualRequired')} ${t('portal.validationZone')}`;
      publishOpen.value = true;
    }

    function applyTemplateText() {
      const titleKey = form.type === 'result' ? 'portal.type.result' : 'portal.type.procurement';
      const bodyKey = form.type === 'result' ? 'portal.result' : 'portal.announcements';
      form.zhTitle = session.bundles['zh-CN']?.[titleKey] || '';
      form.zhBody = session.bundles['zh-CN']?.[bodyKey] || '';
      form.enTitle = session.bundles.en?.[titleKey] || '';
      form.enBody = session.bundles.en?.[bodyKey] || '';
    }

    const toUtc = (value) => (value && value.length === 16 ? `${value}:00Z` : value);

    async function publish() {
      try {
        const token = await quickLogin('buyer@example.com');
        await api('/announcements', {
          method: 'POST', token,
          body: {
            projectId: form.projectId, type: form.type,
            publishStart: toUtc(form.publishStart), publishEnd: toUtc(form.publishEnd),
            i18n: {
              'zh-CN': { title: form.zhTitle, body: form.zhBody },
              en: { title: form.enTitle, body: form.enBody },
            },
          },
        });
        publishOpen.value = false;
        feedback.tone = 'success';
        feedback.text = t('portal.validationPassed');
        notify(t('portal.validationPassed'), 'ok');
        await load();
      } catch (error) {
        feedback.tone = 'error';
        feedback.text = failText(error);
      }
    }

    function openNotice(item) {
      current.value = item;
      detailLang.value = session.lang;
      noticeOpen.value = true;
    }

    async function download(item) {
      try {
        const log = await api(`/download/${item.id}`, { token: null });
        notify(`${t('portal.downloadLog')}: ${log.watermark}`, 'ok');
      } catch (error) {
        notify(failText(error), 'bad');
      }
    }

    return {
      session, t, types: TYPES, announcements, projects, filter, noticeOpen, current, detailLang,
      publishOpen, form, feedback, typeLabel, pick, load, openPublish, applyTemplateText,
      publish, openNotice, download, go,
    };
  },
  template: `
    <div class="col">
      <PanelCard :title="t('nav.portal')" :subtitle="t('portal.anonymousHint')">
        <template #actions>
          <button class="btn primary small" type="button" @click="openPublish">{{ t('portal.publishNew') }}</button>
          <button class="btn small" type="button" @click="go('supplier')">{{ t('portal.registerSupplier') }}</button>
        </template>
        <div class="row">
          <strong class="small">{{ t('portal.filters') }}</strong>
          <div class="pills">
            <button type="button" class="pill" :class="{ active: !filter }" @click="filter = ''">{{ t('ui.all') }}</button>
            <button v-for="type in types" :key="type" type="button" class="pill"
              :class="{ active: filter === type }" @click="filter = type">{{ typeLabel(type) }}</button>
          </div>
        </div>
        <div class="divider"></div>
        <div v-if="!announcements.length" class="banner">{{ t('ui.noData') }}</div>
        <div v-else class="grid-form">
          <article v-for="item in announcements.filter(a => !filter || a.type === filter)" :key="item.id" class="metric">
            <div class="row between">
              <StatusBadge :value="item.type" />
              <span class="small muted">{{ item.id }}</span>
            </div>
            <strong style="font-size:14px; margin-top:8px">{{ pick(item, 'title') }}</strong>
            <p class="small muted" style="margin:6px 0">{{ pick(item, 'body') }}</p>
            <div class="small muted">{{ t('portal.workingDays') }}: {{ item.workingDays }}</div>
            <div class="row" style="margin-top:10px">
              <button class="btn small" type="button" @click="openNotice(item)">{{ t('portal.viewNotice') }}</button>
              <button class="btn small" type="button" @click="download(item)">{{ t('portal.downloadAction') }}</button>
            </div>
          </article>
        </div>
      </PanelCard>
    </div>

    <ModalDialog :open="noticeOpen" :title="t('portal.viewNotice')" @close="noticeOpen = false">
      <template v-if="current">
        <div class="row between">
          <StatusBadge :value="current.type" />
          <div class="segmented">
            <button class="btn small" type="button" :class="{ active: detailLang === 'en' }" @click="detailLang = 'en'">{{ t('lang.en') }}</button>
            <button class="btn small" type="button" :class="{ active: detailLang === 'zh-CN' }" @click="detailLang = 'zh-CN'">{{ t('lang.zh') }}</button>
          </div>
        </div>
        <h3 style="margin:14px 0 6px">{{ current.i18n[detailLang]?.title }}</h3>
        <p>{{ current.i18n[detailLang]?.body }}</p>
        <div class="divider"></div>
        <KeyValue :pairs="{
          id: current.id, projectId: current.projectId, type: typeLabel(current.type),
          workingDays: current.workingDays, publishStart: current.publishStart, publishEnd: current.publishEnd,
          zone: t('portal.validationZone')
        }" />
        <InfoBanner tone="info" :text="t('portal.downloadNotice')" />
      </template>
      <template #footer>
        <button class="btn" type="button" :disabled="!current" @click="download(current)">{{ t('portal.downloadAction') }}</button>
        <button class="btn primary" type="button" @click="noticeOpen = false">{{ t('ui.close') }}</button>
      </template>
    </ModalDialog>

    <ModalDialog :open="publishOpen" :title="t('portal.publishNew')" @close="publishOpen = false">
      <InfoBanner :tone="feedback.tone" :text="feedback.text" />
      <div class="grid-form">
        <FieldRow :label="t('portal.form.project')">
          <select v-model="form.projectId">
            <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.name }} ({{ project.id }})</option>
          </select>
        </FieldRow>
        <FieldRow :label="t('portal.form.type')">
          <select v-model="form.type" @change="applyTemplateText">
            <option v-for="type in types" :key="type" :value="type">{{ typeLabel(type) }}</option>
          </select>
        </FieldRow>
        <FieldRow :label="t('portal.form.start')"><input v-model="form.publishStart" type="datetime-local" /></FieldRow>
        <FieldRow :label="t('portal.form.end')"><input v-model="form.publishEnd" type="datetime-local" /></FieldRow>
      </div>
      <div class="divider"></div>
      <div class="grid-form">
        <FieldRow :label="t('portal.zhVersion') + ' - ' + t('portal.form.title')"><input v-model="form.zhTitle" type="text" /></FieldRow>
        <FieldRow :label="t('portal.enVersion') + ' - ' + t('portal.form.title')"><input v-model="form.enTitle" type="text" /></FieldRow>
        <FieldRow :label="t('portal.zhVersion') + ' - ' + t('portal.form.body')"><textarea v-model="form.zhBody"></textarea></FieldRow>
        <FieldRow :label="t('portal.enVersion') + ' - ' + t('portal.form.body')"><textarea v-model="form.enBody"></textarea></FieldRow>
      </div>
      <template #footer>
        <button class="btn" type="button" @click="publishOpen = false">{{ t('ui.cancel') }}</button>
        <button class="btn primary" type="button" @click="publish">{{ t('portal.form.submit') }}</button>
      </template>
    </ModalDialog>
  `,
};
