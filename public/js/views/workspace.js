/* Control-room style console for the nine-step demo script. */
import { api, session, t, tr, notify, resetFlow } from '../core.js';
import { runStep, runAll } from '../demoFlow.js';

const { ref, onMounted } = Vue;

export default {
  setup() {
    const state = ref(null);
    const busy = ref(false);
    const showRaw = ref(false);

    async function loadState() {
      state.value = await api('/demo/state', { token: null }).catch(() => null);
    }
    onMounted(loadState);

    async function run(n) {
      busy.value = true;
      try {
        await runStep(n);
      } finally {
        busy.value = false;
        await loadState();
      }
    }
    async function runEverything() {
      busy.value = true;
      try {
        await runAll(true);
        notify(`${t('demo.runAll')}: ${t('common.success')}`, 'ok');
      } finally {
        busy.value = false;
        await loadState();
      }
    }
    async function reset() {
      busy.value = true;
      try {
        await api('/demo/reset', { method: 'POST', body: {}, token: null });
        resetFlow();
        await loadState();
        notify(t('ui.reset'), 'warn');
      } finally {
        busy.value = false;
      }
    }
    return { session, state, busy, showRaw, t, tr, run, runEverything, reset, loadState };
  },
  template: `
    <div class="view-grid two">
      <PanelCard :title="t('console.pipeline')" :subtitle="t('console.subtitle')">
        <template #actions>
          <button class="btn primary small" type="button" :disabled="busy" @click="runEverything">{{ t('demo.runAll') }}</button>
          <button class="btn small" type="button" :disabled="busy" @click="reset">{{ t('ui.reset') }}</button>
        </template>
        <InfoBanner tone="info" :text="t('console.runAllHint')" />
        <div class="steps">
          <div v-for="n in 9" :key="n" class="step" :class="{
            done: session.stepStatus[n] === 'done', failed: session.stepStatus[n] === 'failed'
          }">
            <div class="step-head">
              <span class="step-num">{{ t('ui.step') }} {{ n }}</span>
              <StatusBadge :value="session.stepStatus[n] === 'done' ? 'DONE'
                : session.stepStatus[n] === 'failed' ? 'FAILED' : 'PENDING'" />
            </div>
            <div class="step-title">{{ tr('demo.step' + n) }}</div>
            <button class="btn small" type="button" :disabled="busy" @click="run(n)">{{ t('ui.run') }}</button>
          </div>
        </div>
      </PanelCard>

      <div class="col">
        <PanelCard :title="t('console.state')">
          <div class="grid-form">
            <div class="metric"><strong>{{ state ? state.projects : '-' }}</strong><span>{{ t('console.projects') }}</span></div>
            <div class="metric"><strong>{{ state ? state.suppliers : '-' }}</strong><span>{{ t('console.suppliers') }}</span></div>
            <div class="metric"><strong>{{ state ? state.announcements : '-' }}</strong><span>{{ t('console.announcements') }}</span></div>
          </div>
          <div class="divider"></div>
          <InfoBanner tone="warn" :text="t('console.resetHint')" />
        </PanelCard>

        <PanelCard :title="t('console.lastResult')">
          <div v-if="!session.lastResult" class="banner">{{ t('ui.noData') }}</div>
          <template v-else>
            <div class="row between">
              <strong class="small">{{ session.lastResult.step ? tr('demo.step' + session.lastResult.step) : '' }}</strong>
              <StatusBadge :value="session.lastResult.ok ? 'SUCCESS' : 'FAILED'" />
            </div>
            <div class="divider"></div>
            <KeyValue :pairs="session.lastResult.detail || {}" />
            <button class="btn small" type="button" @click="showRaw = !showRaw">{{ t('ui.rawJson') }}</button>
            <CodeBox v-if="showRaw" :value="session.lastResult" />
          </template>
        </PanelCard>
      </div>

      <PanelCard :title="t('console.activity')" class="wide">
        <template #actions>
          <button class="btn small" type="button" @click="session.logs = []">{{ t('console.clearLog') }}</button>
        </template>
        <div v-if="!session.logs.length" class="banner">{{ t('ui.noData') }}</div>
        <div v-else class="log">
          <div v-for="item in session.logs" :key="item.id" class="log-row" :class="item.ok ? 'ok' : 'bad'">
            <strong>{{ item.step }}</strong> - {{ item.ok ? t('common.success') : t('common.failed') }}
            <span class="muted"> | {{ item.at }}</span>
            <div class="small">{{ JSON.stringify(item.detail) }}</div>
          </div>
        </div>
      </PanelCard>
    </div>
  `,
};
