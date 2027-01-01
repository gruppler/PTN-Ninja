<template>
  <!-- One colour harmony, or none: each option with the colours it brings -->
  <q-select
    :value="value"
    @input="$emit('input', $event || null)"
    :options="options"
    :label="label"
    :hint="hint"
    :display-value="value ? undefined : emptyLabel"
    style="padding-bottom: 2.5em"
    behavior="menu"
    transition-show="none"
    transition-hide="none"
    stack-label
    emit-value
    map-options
    clearable
    item-aligned
    filled
    v-bind="$attrs"
  >
    <template v-slot:prepend>
      <q-icon name="color" />
    </template>
    <!-- The chosen harmony's colours, beside its name -->
    <template v-if="selected" v-slot:selected>
      <div class="row items-center no-wrap ellipsis">
        <span class="ellipsis">{{ selected.label }}</span>
        <div class="harmony-preview row no-wrap q-ml-xs">
          <span
            v-for="(hex, i) in selected.preview"
            :key="i"
            :style="{ background: hex }"
          />
        </div>
      </div>
    </template>
    <template v-slot:option="scope">
      <q-item
        v-bind="scope.itemProps"
        v-on="scope.itemEvents"
        role="option"
        :aria-selected="scope.selected ? 'true' : 'false'"
      >
        <q-item-section>
          <q-item-label>{{ scope.opt.label }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <div class="harmony-preview row no-wrap">
            <span
              v-for="(hex, i) in scope.opt.preview"
              :key="i"
              :style="{ background: hex }"
            />
          </div>
        </q-item-section>
      </q-item>
    </template>
  </q-select>
</template>

<script>
export default {
  name: "HarmonySelect",
  // (data attributes go where QSelect puts them: inside the field)
  inheritAttrs: false,
  props: {
    // The harmony's id, or null for none
    value: String,
    // Each harmony: { value, label, preview: [hex] }
    options: Array,
    label: String,
    hint: String,
    // Shown in place of a harmony while there's none
    emptyLabel: String,
  },
  computed: {
    selected() {
      return this.options.find((option) => option.value === this.value);
    },
  },
};
</script>

<style lang="scss">
// The colours an option brings, in the field and in its menu (which is
// outside the dialog)
.harmony-preview span {
  width: 1.25em;
  height: 1.25em;
  border-radius: 50%;
  margin-left: 0.25em;
  box-shadow: 0 0 0 1px rgba(128, 128, 128, 0.5);
}
</style>
