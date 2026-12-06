<template>
  <small-dialog
    ref="dialog"
    :value="true"
    @before-hide="beforeHide"
    @hide="$emit('hide')"
    :content-class="{
      seethrough,
      disablePointerEvents,
      'materials-config non-selectable': true,
    }"
    :position="bottom ? 'bottom' : 'standard'"
    :no-backdrop-dismiss="themeUnsaved || seethrough"
    seamless
    ease-maximized
    :hold-escape="contentsOpen"
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="materials" :title="page || $t('Materials')">
        <template v-slot:buttons>
          <!-- The theme editor: opened beside this one on a wide
               screen, in its place on a narrow one; open, brought to the
               front, or shown if a narrow screen hides it. Never closed
               (Editors.vue showOther) -->
          <q-btn
            data-editor-other
            icon="color"
            :aria-label="$t('Theme')"
            :color="otherOpen ? 'primary' : null"
            @click="$emit('other')"
            dense
            flat
          >
            <hint>{{ $t("Theme") }}</hint>
          </q-btn>
          <q-btn
            icon="visibility_off"
            @mousedown="hide"
            @mouseup="unhide"
            @touchstart="hide"
            @touchend="unhide"
            @click.right.prevent.stop
            v-touch-pan.mouse.preserveCursor.prevent="unhide"
            v-ripple="false"
            dense
            flat
          />
          <!-- In one column, the parts (the theme editor's place for its
               Contents button) -->
          <contents-button
            v-if="oneColumn"
            ref="contentsBtn"
            :open="contentsOpen"
            controls="materials-contents"
            @click="toggleContents"
          />
        </template>
      </dialog-header>
    </template>

    <q-list class="materials-config-list">
      <!-- Whose materials are edited: mine, or the theme's own -->
      <div class="materials-target q-pa-sm">
        <q-btn-toggle
          :value="target"
          @input="setTarget"
          :options="targets"
          class="full-width"
          toggle-color="primary"
          :toggle-text-color="theme.primaryDark ? 'textLight' : 'textDark'"
          spread
          no-caps
          unelevated
          dense
        />
      </div>
      <!-- The set edited is not the one that shows once this closes: why,
           and Show My Materials, which would change that -->
      <smooth-reflow height-only>
        <div v-if="shownHint" data-material-shown>
          <q-item dense>
            <q-item-section>
              <q-item-label caption>{{ shownHint }}</q-item-label>
            </q-item-section>
          </q-item>
          <setting-row v-if="offerSwitch" :entry="myMaterialsEntry" />
        </div>
      </smooth-reflow>
      <q-separator />
      <MaterialEditor
        ref="editor"
        :part="part"
        :last-part="lastPart"
        @open="openPart"
        @page="page = $event"
        @layout="oneColumn = !$event"
        :value="materials"
        @input="setMaterials"
        :colors="theme.colors"
        @colors="setColors"
        :checker="Boolean(theme.boardChecker)"
        :shaped="shaped"
        :low-quality="lowQuality"
      >
        <!-- Materials code pasted, under the parts: the set viewed
             replaced, an edit like any other -->
        <template v-slot:parts-foot>
          <q-separator />
          <ImportButton
            data-material-import
            :label="$t('Import')"
            :placeholder="$t('hint.pasteMaterialsCode')"
            :handler="importMaterials"
          />
        </template>
      </MaterialEditor>
    </q-list>

    <template v-slot:footer>
      <!-- In one column, the Contents: the list of parts, over everything
           between the header and this footer (the dialog's height not
           theirs: nothing moves as they open). Hung from the footer's top,
           which stays put as the dialog scrolls under them -->
      <div
        v-if="oneColumn"
        class="materials-contents"
        :style="{ height: contentsHeight + 'px' }"
      >
        <q-layout container view="hHh Lpr fFf">
          <contents-drawer
            id="materials-contents"
            ref="contents"
            v-model="contentsOpen"
            :width="contentsWidth"
            @restore-focus="focusContentsButton"
          >
            <MaterialEditor
              list
              :part="part"
              :last-part="lastPart"
              @open="choosePart"
              :value="materials"
              @input="setMaterials"
              :colors="theme.colors"
              @colors="setColors"
              :checker="Boolean(theme.boardChecker)"
              :shaped="shaped"
              :low-quality="lowQuality"
            >
              <template v-slot:parts-foot>
                <q-separator />
                <ImportButton
                  data-material-import
                  :label="$t('Import')"
                  :placeholder="$t('hint.pasteMaterialsCode')"
                  :handler="importMaterials"
                />
              </template>
            </MaterialEditor>
          </contents-drawer>
        </q-layout>
      </div>
      <!-- Glass on a built-in theme: its colours kept only as a theme of
           your own -->
      <smooth-reflow height-only>
        <div v-if="unsaved" data-material-save class="materials-save">
          <q-separator />
          <q-item dense>
            <q-item-section>
              <q-item-label caption>{{
                $t(
                  target === "theme"
                    ? "hint.builtInMaterials"
                    : "hint.builtInColors"
                )
              }}</q-item-label>
            </q-item-section>
          </q-item>
          <div class="row no-wrap items-center q-px-sm q-pb-sm">
            <q-input
              class="col"
              :label="$t('Name')"
              v-model.trim="name"
              :maxlength="maxNameLength"
              :error="Boolean(name) && !isValid"
              hide-bottom-space
              dense
              filled
            />
            <q-btn
              class="q-ml-sm"
              @click="save"
              :label="$t('Save')"
              :disable="!isValid"
              color="primary"
              :text-color="theme.primaryDark ? 'textLight' : 'textDark'"
            />
          </div>
        </div>
      </smooth-reflow>
      <q-separator />
      <q-card-actions align="right">
        <!-- Mine: back to none of my own; or, when the theme has some, to
             a copy of the theme's, to start from. The theme's: back to them
             as they were, to a copy of mine, or to none -->
        <q-btn
          v-if="resets.length < 2"
          @click="reset(resets[0].to)"
          :label="$t('Reset')"
          flat
        />
        <q-btn v-else :label="$t('Reset')" icon-right="arrow_drop_down" flat>
          <q-menu auto-close>
            <q-list>
              <q-item
                v-for="item in resets"
                :key="item.to"
                @click="reset(item.to)"
                :disable="item.disable"
                clickable
              >
                <q-item-section>{{ $t(item.label) }}</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>
        <!-- The set viewed, as shown, as code -->
        <q-btn
          data-materials-code
          @click="share"
          :label="$t(canShare ? 'Share' : 'Copy')"
          flat
        />
        <div class="col-grow" />
        <!-- Editing the theme (its materials, or Glass's colours): any close
             but Save takes this editor's changes back, as the theme
             editor's Cancel does; Save keeps them in a theme of your own
             (a built-in theme's: the name bar). My Materials alone: kept
             as they change, Close -->
        <template v-if="editsTheme">
          <q-btn :label="$t('Cancel')" color="primary" flat v-close-popup />
          <q-btn
            v-if="!theme.isBuiltIn"
            data-material-save-theme
            @click="saveTheme"
            :label="$t('Save')"
            color="primary"
            :text-color="
              !themeUnsaved
                ? 'primary'
                : theme.primaryDark
                ? 'textLight'
                : 'textDark'
            "
            :disable="!themeUnsaved"
            :flat="!themeUnsaved"
          />
        </template>
        <q-btn v-else :label="$t('Close')" color="primary" flat v-close-popup />
      </q-card-actions>
    </template>
  </small-dialog>
</template>

<script>
import ImportButton from "../components/controls/ImportButton";
import MaterialEditor from "../components/settings/MaterialEditor";

import { cloneDeep, isEqual, isPlainObject, throttle } from "lodash";
import { BOARD_STYLES, MAX_THEME_NAME_LENGTH, computeFrom } from "../themes";
import {
  alphaChanges,
  emptyMaterialSet,
  hasMaterials,
  normalMaterialTarget,
  minimizeMaterialSet,
  normalizeMaterialSet,
} from "../utils/materials";
import { COLOR_FALLBACKS } from "../utils/pieceColors";
import { byId } from "../settings/registry";
import { qualityTier } from "../utils/quality";
import { isUniqueThemeName, isValidThemeName } from "../utils/themeNames";

// How often a change reaches the store, and with it the board behind
const THROTTLE = 50;

export default {
  name: "MaterialsConfig",
  components: { ImportButton, MaterialEditor },
  props: {
    // Whether the theme editor is open too
    otherOpen: Boolean,
  },
  data() {
    const { ui, themeEditor } = this.$store.state;
    const theme = cloneDeep(ui.theme);
    // Shown again after a narrow screen hid it, or closed it in the theme
    // editor's place: the set it was editing. Else, opened from the theme
    // editor, or with the theme's materials the ones that show: the
    // theme's; else mine (with Show My Materials at Never on a theme
    // without materials of its own, where none show, mine too, with the
    // line that none show once this closes)
    const target =
      themeEditor.materialsChoice ||
      (themeEditor.editors.includes("theme") ||
      normalMaterialTarget(ui) === "theme"
        ? "theme"
        : "mine");
    return {
      maxNameLength: MAX_THEME_NAME_LENGTH,
      // Whose materials are edited: "mine" (ui.board3DMaterials) or
      // "theme" (the theme's own, ui.theme.materials)
      target,
      // The working copies: what the editor shows, ahead of the store
      materials: normalizeMaterialSet(
        target === "theme" ? theme.materials : ui.board3DMaterials
      ),
      theme,
      name: "",
      // In one column, the part whose controls are shown, by name; or null
      page: null,
      // One column (the editor's own width): the parts in the Contents,
      // whether they are open, and their size
      oneColumn: false,
      contentsOpen: false,
      contentsHeight: 0,
      contentsWidth: 300,
      seethrough: false,
      disablePointerEvents: false,
    };
  },
  computed: {
    // The theme as closing puts it back: one for both editors (store/
    // themeEditor.js)
    initialTheme() {
      return this.$store.state.themeEditor.initialTheme || this.theme;
    },
    // Whether the board style lays a shape on each square (every style but
    // blank, as the scene draws them: scene3d/theme.js SQUARE_SHAPES), its
    // ground in the dark squares' colour
    shaped() {
      const style = this.theme.boardStyle;
      return style !== "blank" && BOARD_STYLES.includes(style);
    },
    // On a phone held upright, the editor at the foot of the screen, the
    // board above it
    bottom() {
      return this.$q.screen.width < this.$q.screen.sizes.sm;
    },
    // The tier the board is drawn at (Auto's may be ahead of the one
    // stored); without a scene, the one stored
    lowQuality() {
      const { ui } = this.$store.state;
      return (ui.tierDrawn || qualityTier(ui)) === "low";
    },
    // This editor's session (store/themeEditor.js): the theme as saved
    // (`snapshot`), and as it opened (`start`), whether this dialog is
    // mounted again (a narrow screen) or not
    session() {
      return this.$store.state.themeEditor.sessions.materials || null;
    },
    // The theme as saved (stored, or built): what Save leaves, and Reset to
    // the Saved Materials puts back
    savedTheme() {
      return (this.session && this.session.snapshot) || this.initialTheme;
    },
    savedMaterials() {
      return this.savedTheme.materials;
    },
    // This editor's changes to the theme (the theme's materials, and Glass's
    // colours) drawn and not yet saved. As with any dialog, a click on the
    // backdrop doesn't close it while there are any; seamless, it has no
    // backdrop, and a click beside it is the page's
    themeUnsaved() {
      return this.$store.getters["themeEditor/unsaved"]("materials");
    },
    // Whether it edits the theme now: the footer's Cancel (and Save)
    editsTheme() {
      return this.target === "theme" || this.themeUnsaved;
    },
    // A built-in theme's changes not yet saved: the name bar
    unsaved() {
      return Boolean(this.theme.isBuiltIn) && this.themeUnsaved;
    },
    canShare() {
      return this.$store.state.ui.nativeSharing;
    },
    isValid() {
      return (
        isValidThemeName(this.name) &&
        isUniqueThemeName(
          this.name,
          this.theme,
          this.$store.getters["ui/themes"],
          !this.unsaved
        )
      );
    },
    stored() {
      return this.$store.state.ui.board3DMaterials;
    },
    // The part open, from the route ("flat", "flat:2", …), or null
    part() {
      return this.$route.params.part || null;
    },
    // The part last chosen: in one column, shown while none is open
    lastPart() {
      return this.$store.state.themeEditor.materialsPart;
    },
    themeHasMaterials() {
      return hasMaterials(this.theme.materials);
    },
    targets() {
      return [
        {
          label: this.$t("My Materials"),
          value: "mine",
          attrs: { "data-material-target": "mine" },
        },
        {
          label: this.$t("This Theme's"),
          value: "theme",
          attrs: { "data-material-target": "theme" },
        },
      ];
    },
    // Whose materials show once this closes: "theme", "mine" or "none"
    normalTarget() {
      return normalMaterialTarget(this.$store.state.ui);
    },
    // Why the set edited is not the one that shows once this closes. (The
    // theme's, edited while none show, are what shows: they are none till
    // it has some, and then they show)
    shownHint() {
      const normal = this.normalTarget;
      if (
        this.target === normal ||
        (this.target === "theme" && normal === "none")
      ) {
        return "";
      }
      if (this.target === "mine") {
        return this.$t(
          normal === "none"
            ? "hint.materialsNoneShown"
            : "hint.materialsThemeShown"
        );
      }
      return this.$t(
        this.themeHasMaterials ||
          this.$store.state.ui.board3DMyMaterials === "always"
          ? "hint.materialsMineShown"
          : "hint.materialsNone"
      );
    },
    // Show My Materials, where it would show the set edited
    offerSwitch() {
      return this.target === "mine" || this.themeHasMaterials;
    },
    myMaterialsEntry() {
      return byId("ui:board3DMyMaterials");
    },
    // Reset's choices for the set edited
    resets() {
      if (this.target === "theme") {
        return [
          hasMaterials(this.savedMaterials) && {
            to: "saved",
            label: "Reset to the Saved Materials",
            // (off while it would change nothing)
            disable:
              isEqual(
                normalizeMaterialSet(this.theme.materials),
                normalizeMaterialSet(this.savedMaterials)
              ) && !Object.keys(this.colorsBack()).length,
          },
          hasMaterials(this.stored) && {
            to: "mine",
            label: "Reset to My Materials",
          },
          { to: "none", label: "Reset to No Materials" },
        ].filter(Boolean);
      }
      return [
        this.themeHasMaterials && {
          to: "theme",
          label: "Reset to the Theme's Materials",
        },
        { to: "none", label: "Reset to Defaults" },
      ].filter(Boolean);
    },
  },
  watch: {
    part: {
      handler(part) {
        this.$store.dispatch("themeEditor/PART", part);
      },
      immediate: true,
    },
    // In one column, the Contents fit between the header and the footer,
    // as these change
    oneColumn(oneColumn) {
      this.unwatchSizes();
      if (oneColumn) {
        this.$nextTick(this.watchSizes);
      }
    },
    // The theme changed elsewhere (the theme editor, taken back, or saved):
    // this editor's copy follows
    "$store.state.ui.theme"(theme) {
      if (!isEqual(theme, this.sentTheme) && !isEqual(theme, this.theme)) {
        this.theme = cloneDeep(theme);
        // (the theme's materials, edited here: as the theme has them now)
        if (this.target === "theme") {
          const materials = normalizeMaterialSet(theme.materials);
          if (!isEqual(materials, this.materials)) {
            this.materials = materials;
          }
        }
      }
    },
    // A slider let go: its last step drawn at once
    "$store.state.ui.sliding"(sliding) {
      if (!sliding) {
        this.sendTheme.flush();
      }
    },
    // A change from elsewhere (not one this dialog sent)
    stored(stored) {
      if (
        this.target === "mine" &&
        !isEqual(stored, this.sent) &&
        !isEqual(stored, this.materials)
      ) {
        this.materials = normalizeMaterialSet(stored);
      }
    },
  },
  created() {
    this.$store.dispatch("themeEditor/OPEN", "materials");
    this.$store.dispatch("themeEditor/TARGET", this.target);
    this.sent = this.stored;
    this.restored = false;
    this.sendMaterials = throttle(() => {
      this.sent = cloneDeep(this.materials);
      this.$store.dispatch("ui/SET_UI", ["board3DMaterials", this.sent]);
    }, THROTTLE);
    this.sendTheme = throttle(this.showTheme, THROTTLE);
  },
  beforeDestroy() {
    this.unwatchSizes();
    this.restore();
    this.$store.dispatch("themeEditor/TARGET", null);
    this.$store.dispatch("themeEditor/CLOSE", "materials");
  },
  methods: {
    // A part opened, in the place of the one shown (Back closes the
    // editor, whichever part it shows)
    openPart(part) {
      if (part === this.part) {
        return;
      }
      // (the route showing this editor, alone or with the theme editor)
      this.$router.replace({
        name: this.$route.name,
        params: { part: part || undefined },
      });
    },
    // From the Contents, which close: the part's controls from their top
    // (the one shown, too)
    choosePart(part) {
      this.openPart(part);
      this.$refs.contents.close();
      const card = this.card();
      if (card) {
        card.scrollTo({ top: 0 });
      }
    },
    toggleContents() {
      this.sizeContents();
      this.$refs.contents.toggle();
    },
    // The Contents closed, focus goes back to their button, if it's still
    // there
    focusContentsButton() {
      const button = this.$refs.contentsBtn;
      if (button) {
        button.$el.focus();
      }
    },
    // The Contents as tall as the space between the header and the footer,
    // and most of the dialog's width, never all of it, so the scrim shows
    // beside them (as the theme editor's)
    sizeContents() {
      const card = this.card();
      const header = card && card.querySelector(":scope > header");
      const footer = card && card.querySelector(":scope > footer");
      // (not drawn yet)
      if (!header || !footer || !card.offsetHeight) {
        return;
      }
      // (and the half pixel the footer sits low by while the dialog
      // scrolls, SmallDialog.vue: else they would start that far under the
      // header)
      this.contentsHeight = Math.max(
        0,
        card.clientHeight - header.offsetHeight - footer.offsetHeight + 0.5
      );
      this.contentsWidth = Math.round(Math.min(320, card.clientWidth * 0.85));
    },
    watchSizes() {
      const card = this.card();
      if (!this.oneColumn || !card || this.sized) {
        return;
      }
      this.sized = card;
      this.sizes = new ResizeObserver(this.sizeContents);
      [
        card,
        ...card.querySelectorAll(":scope > header, :scope > footer"),
      ].forEach((element) => this.sizes.observe(element));
      this.sizeContents();
    },
    unwatchSizes() {
      if (this.sized) {
        this.sizes.disconnect();
        this.sized = null;
      }
    },
    hide(disablePointerEvents) {
      this.seethrough = true;
      if (disablePointerEvents === true) {
        this.disablePointerEvents = disablePointerEvents;
      }
    },
    unhide(event) {
      if (!event || event.isFinal || !("isFinal" in event)) {
        this.seethrough = false;
        this.disablePointerEvents = false;
      }
    },
    // The other set edited: what is on its way sent first; the board shows
    // the set edited
    setTarget(target) {
      if (target === this.target) {
        return;
      }
      this.sendMaterials.flush();
      this.sendTheme.flush();
      this.target = target;
      this.materials = normalizeMaterialSet(
        target === "theme" ? this.theme.materials : this.stored
      );
      this.$store.dispatch("themeEditor/TARGET", target);
    },
    // Mine, to the store; the theme's, into the theme (none left: none at
    // all), drawn and kept as its colours are
    setMaterials(materials) {
      this.materials = materials;
      if (this.target === "theme") {
        if (hasMaterials(materials)) {
          this.$set(this.theme, "materials", cloneDeep(materials));
        } else {
          this.$delete(this.theme, "materials");
        }
        this.queueTheme();
      } else {
        this.sendMaterials();
      }
    },
    // Colour writes (Glass and Opacity), as Manual Mode makes them; null
    // takes a Wall or Capstone Border's own colour away, to follow its
    // fallback again
    setColors(changes) {
      Object.entries(changes).forEach(([key, value]) => {
        if (value === null) {
          this.$delete(this.theme.colors, key);
          computeFrom(this.theme, COLOR_FALLBACKS[key], false, true);
        } else {
          this.$set(this.theme.colors, key, value);
          computeFrom(this.theme, key, false, true);
        }
      });
      this.queueTheme();
    },
    // An edit of the theme, on its way (throttled), with the set edited as
    // it was made (setTarget sends what waits before the set changes)
    queueTheme() {
      this.sendTheme();
    },
    // Everything on its way sent now (the theme editor saving)
    flush() {
      this.sendMaterials.flush();
      this.sendTheme.flush();
    },
    // The working theme drawn, as this editor's change, to wait for its
    // Save (themeEditor/PREVIEW), whichever set is viewed: Glass's colours
    // are the theme's
    showTheme() {
      this.$store.dispatch("themeEditor/PREVIEW", {
        editor: "materials",
        theme: this.theme,
      });
      this.sentTheme = cloneDeep(this.$store.state.ui.theme);
    },
    // A theme of your own's changes kept, and the editor closed (its
    // Save): the theme editor's own changes, if it is open, left to it.
    // (Closed here, not by v-close-popup: with My Materials viewed, the
    // save leaves nothing unsaved, and the footer's Close takes the
    // button's place before the click is done)
    saveTheme() {
      if (!this.themeUnsaved) {
        return;
      }
      this.flush();
      this.saving = true;
      this.$store
        .dispatch("themeEditor/SAVE_OWN", "materials")
        // (closing: nothing of its own left to take back)
        .then(() => this.$store.dispatch("themeEditor/LEAVE", "materials"));
      this.close();
    },
    // The built-in theme's changes saved as a theme of your own, and chosen
    save() {
      if (!this.isValid) {
        return;
      }
      this.flush();
      this.$store.dispatch("themeEditor/SAVE", {
        editor: "materials",
        theme: { ...this.theme, name: this.name },
      });
    },
    // The set edited reset `to`: "none"; "theme", a copy of the theme's;
    // "mine", a copy of mine; "saved", the theme's as saved. And the
    // see-through Glass and Opacity gave the colours put back (a built-in
    // theme's as it is built, else as they were when the editor opened, or
    // was last saved), both drawn in one frame
    reset(to) {
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.resetMaterials"),
        success: () => {
          const from = {
            theme: this.theme.materials,
            mine: this.stored,
            saved: this.savedMaterials,
          }[to];
          this.setMaterials(
            from ? normalizeMaterialSet(cloneDeep(from)) : emptyMaterialSet()
          );
          const colors = this.colorsBack();
          if (Object.keys(colors).length) {
            this.setColors(colors);
          }
          this.sendMaterials.flush();
          this.sendTheme.flush();
        },
      });
    },
    // The colours Reset puts back (Glass's and Opacity's changes): a
    // built-in theme's as it is built, else as they were when the editor
    // opened, or was last saved (its session's start, which a narrow
    // screen's unmounting leaves as it was)
    colorsBack() {
      const builtIn =
        this.theme.isBuiltIn && this.$store.getters["ui/theme"](this.theme.id);
      const start = (this.session && this.session.start) || this.initialTheme;
      return alphaChanges(
        this.theme.colors,
        builtIn ? builtIn.colors : start.colors
      );
    },
    // The set viewed, as shown (unsaved edits too), as code: the set alone,
    // as a theme's materials export
    share() {
      this.flush();
      this.$store.dispatch("ui/SHARE", {
        title:
          this.$t("Materials") +
          (this.target === "theme" ? " – " + this.theme.name : ""),
        text: JSON.stringify(minimizeMaterialSet(this.materials)),
      });
    },
    // Materials code (a set, or a whole theme with materials: those alone)
    // in the set viewed's place, repaired as any import is, and drawn as
    // any edit is; anything else changes nothing
    importMaterials(json) {
      let code;
      try {
        code = JSON.parse(json);
      } catch (error) {
        throw new Error("Invalid materials");
      }
      const slots = Object.keys(emptyMaterialSet());
      if (isPlainObject(code) && "colors" in code) {
        // (a theme without materials, or with none among them: no code)
        code = hasMaterials(code.materials) ? code.materials : null;
      } else if (
        !isPlainObject(code) ||
        !Object.keys(code).some((key) => slots.includes(key))
      ) {
        code = null;
      }
      if (!isPlainObject(code)) {
        throw new Error("Invalid materials");
      }
      this.setMaterials(normalizeMaterialSet(code));
      this.flush();
    },
    // Closing: every change sent, then (`closing`) this editor's own
    // changes taken back, unless saved (themeEditor/LEAVE)
    beforeHide() {
      this.restore();
      if (!this.saving) {
        this.$emit("closing");
      }
    },
    // On the way out: every change sent. What is put back (a built-in
    // theme's unsaved colours) is decided as the editor goes
    // (themeEditor/LEAVE and CLOSE), with the theme editor's changes in
    // mind.
    restore() {
      if (this.restored) {
        return;
      }
      this.restored = true;
      this.sendMaterials.flush();
      this.sendTheme.flush();
    },
    // Closed as its Close closes it
    close() {
      this.$refs.dialog.$refs.dialog.hide();
    },
    card() {
      return this.$refs.dialog && this.$refs.dialog.$refs.content;
    },
  },
};
</script>

<style lang="scss">
.materials-config-list {
  // (a column: the editor, beside the list of parts, fills what is left,
  // MaterialEditor)
  display: flex;
  flex-direction: column;
  width: 360px;
  max-width: 100%;
  // (room for the parts beside the editor: MaterialEditor's two columns)
  @media (min-width: 1400px) {
    width: 660px;
  }
  .q-dialog__inner--maximized & {
    width: 100%;
    flex: 1 1 auto;
  }
  // (a sheet across the foot of a phone's screen: its whole width)
  .q-dialog__inner--bottom & {
    width: 100%;
  }
}
// In one column, the Contents: over the space above the footer, up to the
// header. Only the drawer and its scrim take pointers
.materials-contents {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 100%;
  pointer-events: none;
  .q-drawer,
  .q-drawer__backdrop {
    pointer-events: auto;
  }
}
// The save row is as wide as the card, and never widens it: its hint wraps
.materials-save {
  width: 0;
  min-width: 100%;
}
// (over the cap on a dialog not maximized, app.scss: both columns fit)
@media (min-width: 1400px) {
  body
    .q-dialog.materials-config
    .q-dialog__inner--minimized
    > .dialog-content {
    max-width: 700px;
  }
}
// At the foot of a phone's screen: the board shows above it, and takes
// its taps (the dialog is seamless); maximized, the whole screen. Over
// Quasar's own cap for a phone's browser
// (body.platform-android .q-dialog__inner--minimized > div)
body
  .q-dialog.materials-config
  .q-dialog__inner--minimized.q-dialog__inner--bottom
  > .dialog-content {
  max-height: 60vh;
}
.q-dialog.materials-config {
  &.seethrough {
    .dialog-content,
    .q-dialog__backdrop {
      opacity: 0;
    }
  }
  &.seethrough.disablePointerEvents {
    .dialog-content {
      pointer-events: none;
    }
  }
}
</style>
