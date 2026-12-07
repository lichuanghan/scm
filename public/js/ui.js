/* Shared presentational components for the Vue demo workspace. */
const { computed } = Vue;

export const PanelCard = {
  props: {
    title: { type: String, default: '' },
    subtitle: { type: String, default: '' },
    tight: { type: Boolean, default: false },
  },
  template: `
    <section class="card">
      <header v-if="title || $slots.actions" class="card-head">
        <div>
          <h3 v-if="title">{{ title }}</h3>
          <p v-if="subtitle">{{ subtitle }}</p>
        </div>
        <div class="card-actions"><slot name="actions" /></div>
      </header>
      <div class="card-body" :class="{ tight }"><slot /></div>
    </section>
  `,
};

export const StatusBadge = {
  props: { value: { type: [String, Number], default: '' } },
  setup(props) {
    const tone = computed(() => {
      const v = String(props.value || '').toUpperCase();
      if (/BLOCK|HIT|FAIL|REJECT|EXPIRED|ERROR|FORBIDDEN|LATE/.test(v)) return 'bad';
      if (/APPROVED|PASS|PUBLISHED|DONE|SIGNED|DECRYPTED|ENCRYPTED_SUBMITTED|ACTIVE|SUCCESS|OK/.test(v)) return 'ok';
      if (/DRAFT|SUBMITTED|SCREENING|PENDING|REVIEW|AWAIT|OPEN/.test(v)) return 'warn';
      return 'info';
    });
    return { tone };
  },
  template: `<span class="badge" :class="tone">{{ value }}</span>`,
};

export const InfoBanner = {
  props: {
    tone: { type: String, default: 'info' },
    text: { type: String, default: '' },
  },
  template: `<div v-if="text || $slots.default" class="banner" :class="tone"><slot>{{ text }}</slot></div>`,
};

export const FieldRow = {
  props: { label: { type: String, required: true }, hint: { type: String, default: '' } },
  template: `
    <label class="field">
      <span>{{ label }}</span>
      <slot />
      <span v-if="hint" class="hint">{{ hint }}</span>
    </label>
  `,
};

export const DataTable = {
  props: {
    columns: { type: Array, required: true },
    rows: { type: Array, default: () => [] },
    emptyText: { type: String, default: '' },
  },
  setup() {
    function value(row, col) {
      const raw = col.key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), row);
      if (raw === null || raw === undefined) return '';
      if (Array.isArray(raw)) return raw.map((x) => (typeof x === 'object' ? JSON.stringify(x) : x)).join(', ');
      if (typeof raw === 'object') return JSON.stringify(raw);
      return raw;
    }
    return { value };
  },
  template: `
    <div>
      <div v-if="!rows.length" class="banner">{{ emptyText }}</div>
      <div v-else class="table-wrap">
        <table>
          <thead><tr><th v-for="col in columns" :key="col.key">{{ col.label }}</th><th v-if="$slots.actions">{{ t('ui.details') }}</th></tr></thead>
          <tbody>
            <tr v-for="(row, i) in rows" :key="row.id || i">
              <td v-for="col in columns" :key="col.key">
                <slot :name="'cell-' + col.key" :row="row" :value="value(row, col)">{{ value(row, col) }}</slot>
              </td>
              <td v-if="$slots.actions"><slot name="actions" :row="row" /></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `,
};
export const ModalDialog = {
  props: { open: { type: Boolean, default: false }, title: { type: String, default: '' } },
  emits: ['close'],
  template: `
    <div v-if="open" class="modal-mask" @click.self="$emit('close')">
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h3>{{ title }}</h3>
          <button class="btn small" type="button" @click="$emit('close')">X</button>
        </div>
        <div class="modal-body"><slot /></div>
        <div v-if="$slots.footer" class="modal-foot"><slot name="footer" /></div>
      </div>
    </div>
  `,
};

export const KeyValue = {
  props: { pairs: { type: Object, default: () => ({}) } },
  template: `
    <dl class="kv">
      <template v-for="(value, key) in pairs" :key="key">
        <dt>{{ key }}</dt>
        <dd>{{ value === null || value === undefined ? '' : (typeof value === 'object' ? JSON.stringify(value) : value) }}</dd>
      </template>
    </dl>
  `,
};

export const CodeBox = {
  props: { value: { type: [String, Object, Array], default: null } },
  setup(props) {
    const text = computed(() => typeof props.value === 'string' ? props.value : JSON.stringify(props.value, null, 2));
    return { text };
  },
  template: `<pre class="code">{{ text }}</pre>`,
};

export const TabsBar = {
  props: {
    tabs: { type: Array, required: true },
    modelValue: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  template: `
    <div class="pills">
      <button v-for="tab in tabs" :key="tab.key" type="button" class="pill"
        :class="{ active: modelValue === tab.key }" @click="$emit('update:modelValue', tab.key)">
        {{ tab.label }}
      </button>
    </div>
  `,
};

export const registerUi = (app) => {
  for (const [name, component] of Object.entries({
    PanelCard, StatusBadge, InfoBanner, FieldRow, DataTable, ModalDialog, KeyValue, CodeBox, TabsBar,
  })) {
    app.component(name, component);
  }
};
