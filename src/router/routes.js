import { decompressFromEncodedURIComponent } from "lz-string";
import { Platform } from "quasar";
import { isString } from "lodash";
import store from "../store";

export function parseURLparams(route) {
  let state = route.params.state || {};
  let name = "";
  let ptn = route.params.ptn;

  // When state comes in as a URL query string, its values are still
  // LZ-compressed/URI-encoded. When state comes in as an object (e.g. from
  // an unshortened /s/:id link, where values were stored plaintext in
  // Firestore), the values are already decoded and must NOT be decompressed
  // again — lz-string would silently turn plain ASCII into garbage chars.
  const isCompressed = isString(route.params.state);

  if (route.params.state && isCompressed) {
    let stateRaw = route.params.state
      ? route.params.state.substring(1).split("&")
      : [];
    state = {};

    for (let i = 0; i < stateRaw.length; i++) {
      let item = stateRaw[i].split("=");
      if (/^(true|false)$/.test(item[1])) {
        item[1] = JSON.parse(item[1]);
      }
      state[item[0]] = item[1];
    }
  }

  if (state.name) {
    name = isCompressed
      ? decompressFromEncodedURIComponent(state.name) || state.name
      : state.name;
    delete state.name;
  }

  if (state.ply) {
    state.plyIsDone = state.ply.endsWith("!");
    state.plyIndex = parseInt(state.ply, 10);
    delete state.ply;
  }

  if (state.targetBranch && isCompressed) {
    state.targetBranch =
      decompressFromEncodedURIComponent(state.targetBranch) ||
      state.targetBranch;
  }

  if (state.theme && !(state.theme in store.getters["ui/themes"])) {
    try {
      if (isCompressed) {
        state.theme =
          decompressFromEncodedURIComponent(state.theme) || state.theme;
      }
      if (isString(state.theme) && state.theme.startsWith("{")) {
        state.theme = JSON.parse(state.theme);
      }
    } catch (error) {
      console.error("Failed to read theme", state.theme, error);
    }
  }

  if (/^[A-Za-z0-9$+-]+$/.test(ptn)) {
    ptn = decompressFromEncodedURIComponent(ptn);
  }

  return { ptn, name, state };
}

const routes = [
  {
    name: "publicGame",
    path: "/g/:gameID/:branchID?/:plyIndex?",
    component: () => import("layouts/Main"),
    props: true,
  },
  {
    name: "auth",
    path: "/auth",
    component: () => import("pages/Auth"),
  },
  {
    name: "discordAuth",
    path: "/auth/discord",
    component: () => import("pages/DiscordAuth"),
  },
  {
    name: "shortened",
    path: "/s/:id",
    redirect: (to) => ({ name: "localGame", params: to.params }),
  },
  {
    name: "localGame",
    path: "/:ptn([^&]+)?:state(.*)?",
    component: () => {
      return Platform.within.iframe
        ? import("layouts/Embed")
        : import("layouts/Main");
    },
    beforeEnter: async (to, from, next) => {
      if (to.params.id) {
        const data = await store.getters["ui/urlUnshort"](to.params.id);
        next({
          name: "localGame",
          params: data
            ? {
                ptn: data.ptn,
                state: data.params,
              }
            : {},
        });
      } else {
        next();
      }
    },
    props: parseURLparams,
    children: [
      {
        name: "account",
        path: "/account",
        component: () => import("../dialogs/Account"),
      },
      {
        name: "choose-name",
        path: "/choose-name",
        component: () => import("../dialogs/ChooseName"),
      },
      {
        name: "play-online",
        path: "/online/new/play",
        redirect: {
          name: "add",
          params: { tab: "online", type: "discord", filter: "new" },
        },
      },
      {
        name: "load-online",
        path: "/online/:filter?/:view?",
        redirect: ({ params: { filter, view } }) => {
          // The view is a preference now, not part of the address
          if (view === "table") {
            store.dispatch("ui/SET_UI", ["onlineTableView", true]);
          }
          return {
            name: "add",
            params: { tab: "online", type: "discord", filter },
          };
        },
      },
      {
        name: "add",
        path: "/add/:tab?/:type?/:filter?",
        component: () => import("../dialogs/AddGame"),
      },
      {
        name: "bot",
        path: "/engine/:botID?",
        component: () => import("../dialogs/EditBot"),
      },
      {
        name: "bot-new",
        path: "/engine/new",
        component: () => import("../dialogs/EditBot"),
        props: { isNewBot: true },
      },
      {
        name: "close",
        path: "/close",
        component: () => import("../dialogs/CloseGames"),
      },
      {
        name: "download",
        path: "/download",
        component: () => import("../dialogs/DownloadGames"),
      },
      {
        name: "edit",
        path: "/edit",
        component: () => import("../dialogs/EditPTN"),
      },
      {
        name: "embed",
        path: "/embed",
        component: () => import("../dialogs/EmbedConfig"),
      },
      {
        name: "help",
        path: "/help/:section?",
        component: () => import("../dialogs/Help"),
      },
      {
        name: "changelog",
        path: "/changelog",
        component: () => import("../dialogs/Changelog"),
      },
      {
        name: "info-view",
        path: "/info",
        component: () => import("../dialogs/GameInfo"),
      },
      {
        name: "info-edit",
        path: "/info/edit",
        component: () => import("../dialogs/EditGame"),
      },
      {
        name: "login",
        path: "/login/:tab?",
        component: () => import("../dialogs/LogIn"),
      },
      {
        name: "eval-graph",
        path: "/eval-graph",
        component: () => import("../dialogs/EvalGraph"),
      },
      {
        name: "gif",
        path: "/gif",
        component: () => import("../dialogs/GIFConfig"),
      },
      {
        name: "image",
        path: "/image",
        component: () => import("../dialogs/PNGConfig"),
      },
      // The theme and materials editors, alone or both at once, the one
      // opened last last: one component for them all (dialogs/Editors.vue)
      {
        name: "materials-theme",
        path: "/materials/:part?/theme",
        component: () => import("../dialogs/Editors"),
      },
      {
        name: "materials",
        path: "/materials/:part?",
        component: () => import("../dialogs/Editors"),
      },
      {
        name: "preferences",
        path: "/preferences",
        redirect: { name: "settings" },
      },
      {
        name: "qr",
        path: "/qr",
        component: () => import("../dialogs/QRCode"),
      },
      {
        name: "rename-branch",
        path: "/rename/:branch",
        props: true,
        component: () => import("../dialogs/RenameBranch"),
      },
      {
        name: "settings",
        path: "/settings/:category?/:section?",
        component: () => import("../dialogs/Settings"),
      },
      {
        name: "theme-materials",
        path: "/theme/materials/:part?",
        component: () => import("../dialogs/Editors"),
      },
      {
        name: "theme",
        path: "/theme",
        component: () => import("../dialogs/Editors"),
      },
    ],
  },
];

// Always leave this as last one
routes.push({
  path: "*",
  component: () => import("pages/Error404"),
});

export default routes;
