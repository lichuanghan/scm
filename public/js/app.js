/* Vue 3 SPA bootstrap: shell, language switch, role login and view router. */
import {
  session, auth, ACCOUNTS, t, tr, go, loadBundles, setLang, openLogin, signOut,
  loginSendOtp, loginVerifyOtp, loginVerifyMfa,
} from './core.js';
import { registerUi } from './ui.js';
import WorkspaceView from './views/workspace.js';
import PortalView from './views/portal.js';
import SupplierView from './views/supplier.js';
import SourcingView from './views/sourcing.js';
import ReviewView from './views/review.js';
import SupervisionView from './views/supervision.js';
import AdminView from './views/admin.js';

const { createApp, computed, onMounted } = Vue;

const VIEWS = {
  console: WorkspaceView,
  portal: PortalView,
  supplier: SupplierView,
  sourcing: SourcingView,
  review: ReviewView,
  supervision: SupervisionView,
  admin: AdminView,
};

const App = {
  setup() {
    const navKeys = Object.keys(VIEWS);
    const currentView = computed(() => VIEWS[session.view] || WorkspaceView);
    const roleLabel = (role) => t(`role.${role}`);

    onMounted(() => {
      window.addEventListener('hashchange', () => {
        const next = window.location.hash.slice(1);
        if (VIEWS[next]) session.view = next;
      });
    });

    return {
      session, auth, navKeys, accounts: ACCOUNTS, currentView,
      t, tr, go, setLang, openLogin, signOut, roleLabel,
      loginSendOtp, loginVerifyOtp, loginVerifyMfa,
    };
  },
  template: `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark">SC</div>
          <div>
            <h1>{{ t('app.title') }}</h1>
            <p>{{ t('app.subtitle') }}</p>
          </div>
        </div>
        <div class="top-actions">
          <div class="segmented">
            <button type="button" class="btn small" :class="{ active: session.lang === 'zh-CN' }" @click="setLang('zh-CN')">{{ t('lang.zh') }}</button>
            <button type="button" class="btn small" :class="{ active: session.lang === 'en' }" @click="setLang('en')">{{ t('lang.en') }}</button>
          </div>
          <select v-model="session.loginEmail" aria-label="account">
            <option v-for="item in accounts" :key="item.email" :value="item.email">{{ roleLabel(item.role) }} - {{ item.email }}</option>
          </select>
          <button v-if="!auth.token" class="btn primary" type="button" @click="openLogin">{{ t('ui.signIn') }}</button>
          <span v-else class="who">
            {{ t('ui.signedInAs') }}: {{ auth.email }}
            <span class="role-chip">{{ auth.roles.map(roleLabel).join(', ') }}</span>
          </span>
          <button v-if="auth.token" class="btn small" type="button" @click="signOut">{{ t('ui.signOut') }}</button>
        </div>
      </header>

      <div class="notice">{{ t('ui.demoOnly') }} | {{ t('msg.demoAssumption') }}</div>

      <nav class="nav">
        <button v-for="key in navKeys" :key="key" type="button" class="btn small"
          :class="{ active: session.view === key }" @click="go(key)">
          {{ tr('nav.' + key) }}
        </button>
      </nav>

      <div v-if="!session.ready" class="banner info">{{ t('ui.loading') }}</div>
      <component v-else :is="currentView" />

      <ModalDialog :open="session.loginOpen" :title="t('auth.title')" @close="session.loginOpen = false">
        <InfoBanner tone="info" :text="t('auth.hint')" />
        <InfoBanner v-if="session.loginError" tone="error" :text="session.loginError" />
        <div class="col">
          <template v-if="session.loginStep === 1">
            <FieldRow :label="t('auth.email')">
              <select v-model="session.loginEmail">
                <option v-for="item in accounts" :key="item.email" :value="item.email">{{ roleLabel(item.role) }} - {{ item.email }}</option>
              </select>
            </FieldRow>
            <FieldRow :label="t('ui.password')">
              <input v-model="session.loginPassword" type="password" />
            </FieldRow>
            <button class="btn primary" type="button" @click="loginSendOtp">{{ t('auth.sendOtp') }}</button>
          </template>
          <template v-else-if="session.loginStep === 2">
            <FieldRow :label="t('auth.otpCode')" :hint="t('auth.demoOtp') + ': ' + session.loginOtp">
              <input v-model="session.loginOtp" inputmode="numeric" />
            </FieldRow>
            <button class="btn primary" type="button" @click="loginVerifyOtp">{{ t('auth.verifyOtp') }}</button>
          </template>
          <template v-else>
            <FieldRow :label="t('auth.mfaCode')" :hint="t('auth.demoMfa') + ': ' + session.loginMfa">
              <input v-model="session.loginMfa" inputmode="numeric" />
            </FieldRow>
            <button class="btn primary" type="button" @click="loginVerifyMfa">{{ t('auth.verifyMfa') }}</button>
          </template>
        </div>
      </ModalDialog>

      <div class="toasts">
        <div v-for="toast in session.toasts" :key="toast.id" class="toast" :class="toast.tone">{{ toast.message }}</div>
      </div>
    </div>
  `,
};

const app = createApp(App);
app.config.globalProperties.t = t;
registerUi(app);
await loadBundles();
app.mount('#app');
