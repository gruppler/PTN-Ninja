import { i18n } from "../src/boot/i18n";
import { Platform } from "quasar";
import { register } from "register-service-worker";
import router from "../src/router";
import store from "../src/store";
import { notify } from "../src/utilities";

// The ready(), registered(), cached(), updatefound() and updated()
// events passes a ServiceWorkerRegistration instance in their arguments.
// ServiceWorkerRegistration: https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerRegistration

const registerServiceWorker = () =>
  register(process.env.SERVICE_WORKER_FILE, {
    // The registrationOptions object will be passed as the second argument
    // to ServiceWorkerContainer.register()
    // https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/register#Parameter

    // registrationOptions: { scope: './' },

    ready() {
      if (process.env.DEV) {
        console.log("App is being served from cache by a service worker.");
      }
    },

    registered(/* registration */) {
      if (process.env.DEV) {
        console.log("Service worker has been registered.");
      }
    },

    cached(/* registration */) {
      if (process.env.DEV) {
        console.log("Content has been cached for offline use.");
      }
    },

    updatefound(/* registration */) {
      if (process.env.DEV) {
        console.log("New content is downloading.");
      }
    },

    updated(/* registration */) {
      if (!process.env.DEV && !Platform.within.iframe) {
        notify({
          message: i18n.t("success.updateAvailable"),
          icon: "update",
          timeout: 0,
          actions: [
            {
              label: i18n.t("Update"),
              color: "primary",
              handler: () => {
                window.location.reload();
              },
            },
            {
              label: i18n.t("Changelog"),
              color: "primary",
              handler: () => {
                router.push({ name: "changelog" });
              },
            },
          ],
        });
      }
    },

    offline() {
      if (process.env.DEV) {
        console.log(
          "No internet connection found. App is running in offline mode."
        );
      }
    },

    error(err) {
      if (process.env.DEV) {
        console.error("Error during service worker registration:", err);
      }
    },
  });

if (window === window.parent) {
  registerServiceWorker();
} else {
  // An embed's host page would otherwise cache the whole app on its visitors'
  // behalf, so only if it asks to, in the embed's URL or with SET_UI
  const unwatch = store.watch(
    ({ ui }) => ui.offlineCache,
    (isOn) => {
      if (isOn) {
        unwatch();
        registerServiceWorker();
      }
    }
  );
}
