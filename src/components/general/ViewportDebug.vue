<template>
  <div class="viewport-debug" data-test="vvdebug">
    <div v-for="row in rows" :key="row[0]">{{ row[0] }}: {{ row[1] }}</div>
    <div class="probe probe-dvh" ref="dvh" />
    <div class="probe probe-svh" ref="svh" />
    <div class="probe probe-lvh" ref="lvh" />
    <div class="probe probe-safe" ref="safe" />
  </div>
</template>

<script>
// A readout of the measures that size the page against the on-screen
// keyboard, shown only with ?vvdebug (App.vue): what innerHeight, the
// visual viewport, --vvh, the dynamic, small and large viewport units and
// the safe areas are, whether the page is fullscreen, the virtual keyboard
// API, and where the open dialog lies. Updated on the visual viewport's
// resize and scroll, the window's resize and a change of fullscreen.
const px = (value) =>
  typeof value === "number" ? `${Math.round(value * 10) / 10}px` : value;

export default {
  name: "ViewportDebug",
  data() {
    return { rows: [] };
  },
  mounted() {
    // ?vvdebug=resize tries the other way of meeting the keyboard: the
    // browser resizes the page itself, rather than reporting what it covers
    this.mode = new URLSearchParams(window.location.search).get("vvdebug");
    if (this.mode === "resize") {
      const meta = document.querySelector('meta[name="viewport"]');
      if (meta && !meta.content.includes("interactive-widget")) {
        meta.content += ", interactive-widget=resizes-content";
      }
    }
    this.update = this.update.bind(this);
    this.targets = [
      [window.visualViewport, "resize"],
      [window.visualViewport, "scroll"],
      [window, "resize"],
      [document, "fullscreenchange"],
      [document, "webkitfullscreenchange"],
    ].filter(([target]) => target);
    this.targets.forEach(([target, type]) =>
      target.addEventListener(type, this.update)
    );
    this.update();
  },
  beforeDestroy() {
    this.targets.forEach(([target, type]) =>
      target.removeEventListener(type, this.update)
    );
  },
  methods: {
    update() {
      const vv = window.visualViewport;
      const height = (ref) => this.$refs[ref].getBoundingClientRect().height;
      const safe = getComputedStyle(this.$refs.safe);
      const keyboard = navigator.virtualKeyboard;
      const inners = document.querySelectorAll(".q-dialog__inner");
      const inner = inners.length ? inners[inners.length - 1] : null;
      const box = (el) => {
        if (!el) {
          return "none";
        }
        const rect = el.getBoundingClientRect();
        return `${px(rect.top)} / ${px(rect.bottom)}`;
      };
      this.rows = [
        ["keyboard", this.mode === "resize" ? "resizes page" : "default"],
        ["screen.height", px(window.screen.height)],
        ["outerHeight", px(window.outerHeight)],
        ["innerHeight", px(window.innerHeight)],
        ["clientHeight", px(document.documentElement.clientHeight)],
        ["vv.height", vv ? px(vv.height) : "none"],
        ["vv.offsetTop", vv ? px(vv.offsetTop) : "none"],
        ["vv.pageTop", vv ? px(vv.pageTop) : "none"],
        [
          "--vvh",
          getComputedStyle(document.body).getPropertyValue("--vvh").trim() ||
            "unset",
        ],
        ["100dvh", px(height("dvh"))],
        ["100svh", px(height("svh"))],
        ["100lvh", px(height("lvh"))],
        ["safe top", safe.paddingTop],
        ["safe bottom", safe.paddingBottom],
        [
          "fullscreen",
          String(
            Boolean(
              document.fullscreenElement || document.webkitFullscreenElement
            )
          ),
        ],
        [
          "virtualKeyboard",
          keyboard
            ? `yes, overlaysContent ${keyboard.overlaysContent}`
            : "none",
        ],
        ["dialog inner", box(inner)],
        ["dialog child", box(inner && inner.firstElementChild)],
      ];
    },
  },
};
</script>

<style lang="scss">
.viewport-debug {
  position: fixed;
  top: 0;
  right: 0;
  z-index: 10000;
  pointer-events: none;
  padding: 4px 6px;
  font: 11px/1.3 monospace;
  color: #fff;
  background: rgba(0, 0, 0, 0.7);
  white-space: nowrap;
  .probe {
    position: fixed;
    top: 0;
    left: 0;
    width: 0;
    visibility: hidden;
  }
  .probe-dvh {
    height: 100dvh;
  }
  .probe-svh {
    height: 100svh;
  }
  .probe-lvh {
    height: 100lvh;
  }
  .probe-safe {
    height: 0;
    padding-top: env(safe-area-inset-top);
    padding-bottom: env(safe-area-inset-bottom);
  }
}
</style>
