// `path` if it's a route of this app, else `fallback`. A return address can
// come from anyone's link, and vue-router loads one it can't push as a page.
export default (path, fallback) =>
  typeof path === "string" &&
  // One leading slash, and nothing a URL parser reads as a slash or drops
  // eslint-disable-next-line no-control-regex
  /^\/(?!\/)[^\\\x00-\x20]*$/.test(path) &&
  new URL(path, window.location.origin).origin === window.location.origin
    ? path
    : fallback;
