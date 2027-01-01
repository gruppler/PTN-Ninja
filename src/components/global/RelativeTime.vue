<template>
  <span v-if="textOnly">
    {{ invert ? tooltip : label }}
  </span>
  <span
    v-else-if="date && short"
    v-bind="$attrs"
    v-on="$listeners"
    class="relative-time text-no-wrap"
    :title="tooltip"
    >{{ label }}</span
  >
  <span
    v-else-if="date"
    v-bind="$attrs"
    v-on="$listeners"
    class="relative-time hover-info non-selectable text-no-wrap"
    :class="{ 'q-dark': dark }"
  >
    {{ invert ? tooltip : label }}
    <tooltip>{{ invert ? label : tooltip }}</tooltip>
  </span>
</template>

<script>
import { format, formatDistanceToNow } from "date-fns";
import { timestampToDate } from "../../utilities";
import { shortTimeSince } from "../../utils/shortTime";

export default {
  name: "relative-time",
  props: {
    value: [Date, Number, String],
    textOnly: Boolean,
    invert: Boolean,
    // "now", "5m", "3h" or "2d", for where there's little room
    short: Boolean,
    dark: Boolean,
  },
  data() {
    return {
      label: "",
      timer: null,
    };
  },
  computed: {
    date() {
      return timestampToDate(this.value);
    },
    tooltip() {
      return format(this.date, this.$t("format.date-time-full"));
    },
  },
  methods: {
    updateLabel() {
      if (this.short) {
        const since = shortTimeSince(this.date);
        this.label = since ? this.$t("gameRow." + since.unit, since) : "";
        return;
      }
      this.label = formatDistanceToNow(this.date, { addSuffix: true });
    },
  },
  watch: {
    value() {
      this.updateLabel();
    },
  },
  created() {
    this.updateLabel();
    this.timer = setInterval(this.updateLabel, 15e3);
  },
  destroyed() {
    clearInterval(this.timer);
  },
};
</script>
