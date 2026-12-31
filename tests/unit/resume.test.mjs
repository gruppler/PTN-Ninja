// Unit tests for catching up with the server when the page is returned to.
// Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import { followReturns } from "../../src/store/online/resume.js";

/** A page to hide and show, with its own clock and Firestore */
function setUp({ failures = 0, isOnline = true } = {}) {
  const win = new EventTarget();
  win.document = new EventTarget();
  win.document.visibilityState = "visible";
  win.navigator = { onLine: isOnline };
  const calls = [];
  let time = 1000;
  const stop = followReturns({
    win,
    now: () => time,
    onReturn: () => calls.push("return"),
    db: {
      disableNetwork: async () => {
        calls.push("disable");
      },
      enableNetwork: async () => {
        calls.push("enable");
        if (failures > 0) {
          failures -= 1;
          throw new Error("No network");
        }
      },
    },
  });
  const setVisibility = (state) => {
    win.document.visibilityState = state;
    win.document.dispatchEvent(new Event("visibilitychange"));
  };
  return {
    win,
    calls,
    stop,
    show: () => setVisibility("visible"),
    /** Hide the page and let `ms` pass */
    hide: (ms) => {
      setVisibility("hidden");
      time += ms;
    },
    pageshow: (persisted) =>
      win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted })),
  };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

const ONCE = ["disable", "enable", "return"];

test("a return after 6 s reconnects once", async () => {
  const { calls, hide, show } = setUp();
  hide(6000);
  assert.deepEqual(calls, []);
  show();
  await settled();
  assert.deepEqual(calls, ONCE);
  // And again the next time
  hide(6000);
  show();
  await settled();
  assert.deepEqual(calls, [...ONCE, ...ONCE]);
});

test("a return after 1 s doesn't reconnect", async () => {
  const { win, calls, hide, show } = setUp();
  hide(1000);
  show();
  win.dispatchEvent(new Event("online"));
  await settled();
  assert.deepEqual(calls, []);
});

test("the events of one return reconnect once", async () => {
  const { win, calls, hide, show, pageshow } = setUp();
  hide(6000);
  show();
  pageshow(true);
  win.dispatchEvent(new Event("online"));
  await settled();
  win.dispatchEvent(new Event("online"));
  await settled();
  assert.deepEqual(calls, ONCE);
});

test("a page restored by the Back button reconnects", async () => {
  const { win, calls, hide, pageshow } = setUp();
  hide(6000);
  win.document.visibilityState = "visible";
  pageshow(false);
  await settled();
  assert.deepEqual(calls, []);
  pageshow(true);
  await settled();
  assert.deepEqual(calls, ONCE);
});

test("a return without a network reconnects once there's one", async () => {
  const { win, calls, hide, show } = setUp({ isOnline: false });
  hide(6000);
  show();
  await settled();
  assert.deepEqual(calls, []);
  win.navigator.onLine = true;
  win.dispatchEvent(new Event("online"));
  await settled();
  assert.deepEqual(calls, ONCE);
});

test("a failure is logged, and the next return tries again", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { calls, hide, show } = setUp({ failures: 1 });
  hide(6000);
  show();
  await settled();
  assert.deepEqual(calls, ["disable", "enable"]);
  assert.equal(log.mock.callCount(), 1);
  // However short: the network may have been left off
  hide(1000);
  show();
  await settled();
  assert.deepEqual(calls, ["disable", "enable", ...ONCE]);
});

test("once stopped, a return does nothing", async () => {
  const { calls, hide, show, stop } = setUp();
  stop();
  hide(6000);
  show();
  await settled();
  assert.deepEqual(calls, []);
});
