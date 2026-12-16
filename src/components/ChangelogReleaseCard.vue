<template>
  <q-list
    class="changelog-release"
    :class="{ 'changelog-release--highlight': highlight }"
    dense
  >
    <q-item>
      <q-item-section>
        <q-item-label class="text-bold">
          {{ $t("Version {version}", { version: release.version }) }}
          <q-badge
            v-if="release.unreleased"
            color="primary"
            outline
            :label="$t('Unreleased')"
          />
          <q-badge v-else-if="isLatest" color="primary" :label="$t('Latest')" />
        </q-item-label>
      </q-item-section>
      <q-item-section v-if="formattedDate" side>
        <q-item-label class="text-bold">
          {{ formattedDate }}
        </q-item-label>
      </q-item-section>
    </q-item>

    <q-item
      v-for="(change, index) in release.changes"
      :key="index"
      class="changelog-change"
    >
      <q-item-section avatar style="min-width: 36px">
        <q-icon :name="typeMeta(change).icon" size="20px">
          <tooltip>{{ $t(typeMeta(change).label) }}</tooltip>
        </q-icon>
      </q-item-section>
      <q-item-section>
        <q-item-label class="changelog-change-text" v-html="describe(change)" />
      </q-item-section>
    </q-item>
  </q-list>
</template>

<script>
import { CHANGE_TYPES } from "../utils/changelog";
import { format } from "date-fns";
import inlineMarkdown from "../utils/inlineMarkdown";

const FALLBACK_TYPE = { label: "Changed", icon: "edit", color: "grey" };

export default {
  name: "ChangelogReleaseCard",
  props: {
    release: { type: Object, required: true },
    isLatest: Boolean,
    highlight: Boolean,
  },
  computed: {
    formattedDate() {
      if (!this.release.date) return "";
      const parsed = new Date(this.release.date + "T00:00:00");
      return isNaN(parsed.getTime())
        ? this.release.date
        : format(parsed, "MMMM d, yyyy");
    },
  },
  methods: {
    // Its description, with inline Markdown: code, bold, italic and the
    // like, but no links
    describe(change) {
      return inlineMarkdown(change.description, { links: false });
    },
    typeMeta(change) {
      return CHANGE_TYPES[change.type] || FALLBACK_TYPE;
    },
  },
};
</script>

<style lang="scss" scoped>
.changelog-release {
  padding-left: 11px;
  &--highlight {
    padding-left: 8px;
    border-left: 3px solid var(--q-color-primary);
  }
}
.changelog-change-text {
  user-select: text;
  // (its HTML is v-html's, which scoped styles reach only through v-deep)
  ::v-deep code {
    background: rgba(127, 127, 127, 0.2);
    border-radius: 3px;
    padding: 0.1em 0.3em;
    font-size: 0.9em;
    overflow-wrap: anywhere;
  }
}
// A change that wraps stands apart from the next
.changelog-change {
  padding-top: 4px;
  padding-bottom: 4px;
}
</style>
