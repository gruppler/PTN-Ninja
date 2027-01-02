// Configuration for your app

const fs = require("fs");
const path = require("path");

// The packages that belong to the PTN editor's own chunk: CodeMirror and what
// it needs. Both `vendor.remove` and the build check below read this list.
const CODEMIRROR_PACKAGES = [
  "@codemirror",
  "@lezer",
  "@marijn",
  "style-mod",
  "w3c-keyname",
  "crelt",
];
const inNodeModules = (packages) =>
  `[\\\\/]node_modules[\\\\/](${packages.join("|")})[\\\\/]`;

module.exports = function (ctx) {
  // Expose the app version (from package.json) so the client can drive the
  // in-app changelog / "What's New" dialog and version tracking.
  const appVersion = JSON.parse(
    fs.readFileSync(path.join(__dirname, "package.json"), "utf-8")
  ).version;

  // .env's values. dotenv also puts those that the shell doesn't set in
  // process.env, so there GAMES_PREFIX and DISCORD_CLIENT_ID are the shell's if
  // it has them.
  const dotenv = require("dotenv").config().parsed;
  const { GAMES_PREFIX, DISCORD_CLIENT_ID } = process.env;

  return {
    // app boot file (/src/boot)
    // --> boot files are part of "main.js"
    boot: [
      "typeNames",
      "i18n",
      "shortkey",
      "globalComponents",
      "utilities",
      "longPress",
      "sound",
    ],

    css: ["app.scss"],

    extras: ["roboto-font", "mdi-v5"],

    // Quasar puts everything from node_modules in the vendor script, which the
    // page loads first. three.js is only for the 3D board, so it's kept out
    // and travels with the scene's own chunk.
    vendor: {
      remove: [
        "[\\\\/]node_modules[\\\\/]three[\\\\/]",
        // CodeMirror is for the PTN editor alone
        inNodeModules(CODEMIRROR_PACKAGES),
        // Only the chat needs its parser
        inNodeModules(["discord-markdown-parser"]),
      ],
    },

    framework: {
      importStrategy: "auto",
      autoImportComponentCase: "kebab",
      iconSet: "mdi-v5",

      plugins: [
        "AddressbarColor",
        "AppFullscreen",
        "BottomSheet",
        "Dialog",
        "Loading",
        "LocalStorage",
        "Notify",
      ],
    },

    build: {
      env: {
        ...dotenv,
        ...(GAMES_PREFIX === undefined ? {} : { GAMES_PREFIX }),
        ...(DISCORD_CLIENT_ID === undefined ? {} : { DISCORD_CLIENT_ID }),
        PLAYTAK_BETA: ctx.dev || ctx.debug,
        PLAYTAK_USE_PROXY: ctx.dev,
        APP_VERSION: appVersion,
        // Show changelog/unreleased/ entries in What's New. Without it a build
        // doesn't bundle those files at all.
        SHOW_UNRELEASED: ctx.dev || ctx.debug,
      },
      scopeHoisting: true,
      vueRouterMode: "history",
      // vueCompiler: true,
      // gzip: true,
      // analyze: true,
      // extractCSS: false,
      extendWebpack(cfg) {
        cfg.resolve = cfg.resolve || {};
        cfg.resolve.alias = {
          ...(cfg.resolve.alias || {}),
          stream: require.resolve("stream-browserify"),
          buffer: require.resolve("buffer/"),
          process: require.resolve("process/browser"),
        };

        // three.js is for the 3D board alone, CodeMirror for the PTN editor, and
        // the Discord Markdown parser for the chat: fail the build if any ends up
        // in a script the page loads at the start
        const lazyLibraries = [
          {
            name: "three.js",
            pattern: /[\\/]node_modules[\\/]three[\\/]/,
            chunk: "the 3D scene's own chunk",
          },
          {
            name: "CodeMirror",
            pattern: new RegExp(inNodeModules(CODEMIRROR_PACKAGES)),
            chunk: "the PTN editor's own chunk",
          },
          {
            name: "The Discord Markdown parser",
            pattern: new RegExp(inNodeModules(["discord-markdown-parser"])),
            chunk: "the chat parser's own chunk",
          },
        ];
        cfg.plugins.push({
          apply(compiler) {
            compiler.hooks.emit.tap("LibrariesStayLazy", (compilation) => {
              compilation.chunks.forEach((chunk) => {
                if (!chunk.canBeInitial()) {
                  return;
                }
                lazyLibraries.forEach(({ name, pattern, chunk: home }) => {
                  const isLibrary = (module) =>
                    pattern.test(module.resource || "") ||
                    (module.modules || []).some(isLibrary);
                  if (Array.from(chunk.modulesIterable).some(isLibrary)) {
                    compilation.errors.push(
                      new Error(
                        `${name} is in "${chunk.name}", which the page loads at the start. It must stay in ${home}.`
                      )
                    );
                  }
                });
              });
            });
          },
        });

        cfg.module.rules.push(
          {
            enforce: "pre",
            test: /\.(js|vue)$/,
            loader: "eslint-loader",
            exclude: /node_modules/,
            options: {
              formatter: require("eslint").CLIEngine.getFormatter("stylish"),
            },
          },
          {
            test: /\.js$/,
            loader: require.resolve("@open-wc/webpack-import-meta-loader"),
          },
          // three.js uses class syntax that webpack 4 can't parse
          {
            test: /\.js$/,
            include: /[\\/]node_modules[\\/]three[\\/]/,
            loader: "babel-loader",
            options: {
              babelrc: false,
              configFile: false,
              compact: false,
              plugins: [
                "@babel/plugin-transform-class-static-block",
                "@babel/plugin-transform-private-methods",
                "@babel/plugin-transform-class-properties",
              ],
            },
          }
        );
      },
    },

    devServer: {
      // https: true,
      port: 8081,
      // Cross-origin isolation, which the Syntaks engine's threads need.
      // Neither `headers` nor an ordinary middleware reaches the static files
      // in public/ (the engine's worker scripts among them): Quasar serves
      // them before running this hook. So the middleware is moved to the
      // front of the stack.
      before(app) {
        app.use((req, res, next) => {
          res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
          res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
          next();
        });
        const stack = app._router.stack;
        stack.unshift(stack.pop());
      },
      proxy: {
        "/playtak-api": {
          target: "https://api.beta.playtak.com",
          changeOrigin: true,
          pathRewrite: {
            "^/playtak-api": "",
          },
        },
      },
      open: false,
    },

    // animations: 'all', // --- includes all animations
    animations: [],

    ssr: {
      pwa: false,
    },

    pwa: {
      workboxPluginMode: "GenerateSW",
      workboxOptions: {
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        // Serve the precached document for navigation requests that don't
        // match a precached asset, so the client-side router (history mode)
        // can handle deep links offline. Must match the precache manifest
        // key exactly — createHandlerBoundToURL throws if it isn't precached.
        navigateFallback: "/index.html",
        // Workbox leaves a file of more than 2 MB out of the precache unless
        // told otherwise, and the vendor script is bigger than that. The
        // page can't start without it (see the check below). The Syntaks
        // engines, at 27.8 MB each, stay out and are fetched when used.
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        // Worker scripts must carry the COEP header once the page is
        // cross-origin isolated, or the browser blocks them. Copies cached
        // before those headers were sent don't, and an unchanged file isn't
        // fetched again, so give every versioned entry a new revision once.
        manifestTransforms: [
          (entries) => ({
            manifest: entries.map((entry) =>
              entry.revision
                ? { ...entry, revision: entry.revision + "-coi" }
                : entry
            ),
          }),
          // Everything the page needs to start must be in the precache. The
          // precached page asks for its scripts by name, and a release
          // replaces them, so one that was left out is gone by the time the
          // page is next opened, and the page stays blank. Fail the build
          // rather than ship that.
          (entries, compilation) => {
            const precached = new Set(entries.map((entry) => entry.url));
            const missing = [];
            compilation.entrypoints.forEach((entrypoint) =>
              entrypoint.getFiles().forEach((file) => {
                if (/\.(js|css)$/.test(file) && !precached.has("/" + file)) {
                  missing.push(file);
                }
              })
            );
            if (missing.length) {
              throw new Error(
                "Not precached, though the page can't start without them: " +
                  missing.join(", ") +
                  ". Raise maximumFileSizeToCacheInBytes in quasar.conf.js."
              );
            }
            return { manifest: entries };
          },
        ],
      },
      manifest: {
        name: "PTN Ninja",
        short_name: "PTN-Ninja",
        description: "An editor and viewer for Portable Tak Notation",
        display: "standalone",
        // orientation: "any",
        background_color: "#000000",
        theme_color: "#000000",
        icons: [
          {
            src: "icons/icon-128x128.png",
            sizes: "128x128",
            type: "image/png",
          },
          {
            src: "icons/icon-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "icons/icon-256x256.png",
            sizes: "256x256",
            type: "image/png",
          },
          {
            src: "icons/icon-384x384.png",
            sizes: "384x384",
            type: "image/png",
          },
          {
            src: "icons/icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
        ],
      },
    },
  };
};
