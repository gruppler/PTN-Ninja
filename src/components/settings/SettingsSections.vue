<template>
  <div class="settings-sections">
    <settings-section
      v-for="s in sections"
      :key="s.category.id + '/' + s.section.id"
      :category="s.category.id"
      :section="s.section.id"
      :title="$t(s.category.label) + ' › ' + $t(s.section.label)"
    />
  </div>
</template>

<script>
import { CATEGORIES } from "../../settings/registry";

/**
 * Every section that has rows in the provided settings scope, in the
 * Settings dialog's order, each titled with its category and section as
 * Settings' search results are, since sections of different categories
 * can share a name.
 */
export default {
  name: "SettingsSections",
  inject: { settingsScope: { default: null } },
  computed: {
    sections() {
      const scope = this.settingsScope;
      return CATEGORIES.flatMap((category) =>
        category.sections
          .filter(
            (section) =>
              !scope || scope.entriesIn(category.id, section.id).length
          )
          .map((section) => ({ category, section }))
      );
    },
  },
};
</script>

<style lang="scss">
// The dialog's own rows come before these, so the first one is divided too
.settings-sections
  > .settings-section:first-child
  > .settings-section-separator {
  display: block;
}
</style>
