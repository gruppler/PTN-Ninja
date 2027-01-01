<template>
  <q-card-actions class="settings-backup" align="right">
    <q-btn
      @click="exportSettings"
      :label="$t('Export')"
      data-action="export-settings"
      flat
    >
      <hint>{{ $t("hint.exportSettings") }}</hint>
    </q-btn>
    <q-btn
      @click="chooseFile"
      :label="$t('Import')"
      data-action="import-settings"
      flat
    >
      <hint>{{ $t("hint.importSettings") }}</hint>
    </q-btn>
    <div class="col-grow" />
    <q-btn :label="$t('Close')" color="primary" flat v-close-popup />
    <input
      ref="file"
      type="file"
      accept=".json,application/json"
      hidden
      @change="readFile"
    />
  </q-card-actions>
</template>

<script>
import { exportFile, LocalStorage } from "quasar";
import {
  exportSettings,
  importSettings,
  parseSettings,
} from "../../settings/backup";
import { getShownVersion } from "../../utils/changelog";

export default {
  name: "SettingsBackup",
  methods: {
    exportSettings() {
      const data = exportSettings(LocalStorage, {
        appVersion: getShownVersion(),
      });
      const date = data.exportedAt.slice(0, 10);
      const ok = exportFile(
        `ptn-ninja-settings-${date}.json`,
        JSON.stringify(data, null, 2),
        "application/json"
      );
      if (ok !== true) {
        this.$store.dispatch("ui/NOTIFY_ERROR", "Unable to download");
      }
    },
    chooseFile() {
      this.$refs.file.value = "";
      this.$refs.file.click();
    },
    async readFile(event) {
      const file = event.target.files && event.target.files[0];
      if (!file) {
        return;
      }
      let text;
      try {
        text = await file.text();
        parseSettings(text);
      } catch (error) {
        this.$store.dispatch("ui/NOTIFY_ERROR", "Invalid settings file");
        return;
      }
      this.prompt({
        title: this.$t("Import Settings"),
        message: this.$t("confirm.importSettings"),
        ok: this.$t("Import"),
        success: () => this.importSettings(text),
      });
    },
    importSettings(text) {
      try {
        importSettings(LocalStorage, text);
      } catch (error) {
        this.$store.dispatch(
          "ui/NOTIFY_ERROR",
          error.code === 22 ? "localstorageFull" : "Invalid settings file"
        );
        return;
      }
      // The store loads the imported settings as it loads any stored ones
      window.location.reload();
    },
  },
};
</script>
