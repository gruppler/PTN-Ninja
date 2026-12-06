<template>
  <!-- Shows and hides a dialog's ContentsDrawer, from its header -->
  <q-btn
    class="contents-btn"
    :class="{ 'contents-btn--open': open }"
    icon="toc"
    :aria-label="$t('Contents')"
    :aria-expanded="open ? 'true' : 'false'"
    :aria-controls="controls"
    v-on="$listeners"
    dense
    flat
  >
    <hint>{{ $t("Contents") }}</hint>
  </q-btn>
</template>

<script>
export default {
  name: "contents-button",
  props: {
    // Whether the contents are showing
    open: Boolean,
    // The drawer's id
    controls: String,
  },
};
</script>

<style lang="scss">
.contents-btn--open {
  background-color: rgba(0, 0, 0, 0.15);
  body.accentDark & {
    background-color: rgba(255, 255, 255, 0.15);
  }
}
</style>
