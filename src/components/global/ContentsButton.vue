<template>
  <!-- Shows and hides a dialog's ContentsDrawer, from the left of the row above
  it (a .row, beside the row's own control) -->
  <q-btn
    class="contents-btn"
    :class="{ 'contents-btn--open': open }"
    icon="toc"
    :aria-label="$t('Contents')"
    :aria-expanded="open ? 'true' : 'false'"
    :aria-controls="controls"
    v-on="$listeners"
    stretch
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
.contents-btn {
  flex: none;
  width: 56px;
}
.contents-btn--open {
  background-color: rgba(128, 128, 128, 0.25);
}
</style>
