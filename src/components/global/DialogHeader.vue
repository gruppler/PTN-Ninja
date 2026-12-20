<template>
  <q-item class="q-pa-md bg-accent">
    <q-item-section v-if="icon || $slots.icon" class="items-center" avatar>
      <slot name="icon">
        <q-icon :name="icon" size="md" />
      </slot>
    </q-item-section>
    <q-item-section>
      <q-item-label class="text-h6">
        <slot>
          {{ title }}
        </slot>
      </q-item-label>
      <q-item-label
        v-if="subtitle || $slots.subtitle"
        class="text-subtitle1"
        subtitle
      >
        <slot name="subtitle">
          {{ subtitle }}
        </slot>
      </q-item-label>
    </q-item-section>
    <q-item-section class="fg-inherit" side top>
      <!-- Reversed: the dialog's own buttons, then Maximize, then Close -->
      <div class="row reverse items-center q-gutter-sm">
        <!-- (a `close` listener closes the dialog in its place: to ask
             first) -->
        <q-btn
          v-close-popup="!$listeners.close"
          v-if="!noCloseBtn"
          @click="$emit('close')"
          icon="close"
          dense
          flat
        >
          <hint>{{ $t("Close") }}</hint>
        </q-btn>
        <q-btn
          v-if="toggleMaximized"
          class="dialog-maximize"
          :icon="isMaximized ? 'fullscreen_exit' : 'fullscreen'"
          @click="toggleMaximized"
          dense
          flat
        >
          <hint>{{ $t(isMaximized ? "Un-Maximize" : "Maximize") }}</hint>
        </q-btn>
        <slot name="buttons" />
      </div>
    </q-item-section>
  </q-item>
</template>

<script>
export default {
  name: "dialog-header",
  // From SmallDialog or LargeDialog (maximizableDialog.js)
  inject: {
    dialogMaximized: { default: null },
    toggleMaximized: { default: null },
  },
  props: {
    icon: String,
    title: String,
    subtitle: String,
    noCloseBtn: Boolean,
  },
  computed: {
    isMaximized() {
      return this.dialogMaximized ? this.dialogMaximized() : false;
    },
  },
};
</script>
