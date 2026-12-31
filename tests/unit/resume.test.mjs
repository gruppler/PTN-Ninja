// Unit tests for catching up with the server when the page is returned to.
// Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import { followReturns } from "../../src/store/online/resume.js";

/** A page to hide and show, with its own clock, timers and Firestore */
function setUp({
  failures = 0,
  disableFailures = 0,
  isOnline = true,
  onReturn,
} = {}) {
  const win = new EventTarget();
  win.document = new EventTarget();
  win.document.visibilityState = "visible";
  win.navigator = { onLine: isOnline };
  const calls = [];
  let time = 1000;
  let timers = [];
  let nextTimer = 1;
  win.setTimeout = (run, ms) => {
    timers.push({ id: nextTimer, run, at: time + ms });
    return nextTimer++;
  };
  win.clearTimeout = (id) => {
    timers = timers.filter((timer) => timer.id !== id);
  };
  // What enabling the network waits for, if anything
  const gate = { promise: null };
  const network = { isOn: true };
  const stop = followReturns({
    win,
    now: () => time,
    onReturn: () => {
      calls.push("return");
      return onReturn && onReturn();
    },
    db: {
      disableNetwork: async () => {
        calls.push("disable");
        if (disableFailures > 0) {
          disableFailures -= 1;
          throw new Error("Couldn't disable");
        }
        network.isOn = false;
      },
      enableNetwork: async () => {
        calls.push("enable");
        await gate.promise;
        if (failures > 0) {
          failures -= 1;
          throw new Error("No network");
        }
        network.isOn = true;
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
    gate,
    network,
    stop,
    timers: () => timers.length,
    show: () => setVisibility("visible"),
    /** Hide the page and let `ms` pass, its timers frozen */
    hide: (ms) => {
      setVisibility("hidden");
      time += ms;
    },
    /** Let `ms` pass, running what's due */
    pass: async (ms) => {
      time += ms;
      const due = timers.filter(({ at }) => at <= time);
      timers = timers.filter(({ at }) => at > time);
      due.forEach(({ run }) => run());
      await settled();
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

const enables = (calls) => calls.filter((call) => call === "enable").length;

test("a network that won't come back on is retried until it does", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { calls, network, hide, show, pass, timers } = setUp({ failures: 2 });
  hide(6000);
  show();
  await settled();
  assert.deepEqual(calls, ["disable", "enable"]);
  assert.equal(log.mock.callCount(), 1);
  await pass(1999);
  assert.equal(enables(calls), 1);
  await pass(1);
  assert.equal(enables(calls), 2);
  // Twice as long after each failure
  await pass(3999);
  assert.equal(enables(calls), 2);
  await pass(1);
  // It isn't switched off again: it's still off
  assert.deepEqual(calls, ["disable", "enable", "enable", "enable", "return"]);
  assert.equal(network.isOn, true);
  assert.equal(timers(), 0);
});

test("retries come at least every 30 s", async (t) => {
  t.mock.method(console, "error", () => {});
  const { calls, hide, show, pass } = setUp({ failures: 100 });
  hide(6000);
  show();
  await settled();
  for (let i = 0; i < 10; i += 1) {
    await pass(30000);
  }
  assert.equal(enables(calls), 11);
});

test("a hidden page doesn't retry, and does at once when shown", async (t) => {
  t.mock.method(console, "error", () => {});
  const { calls, network, hide, show, pass } = setUp({ failures: 1 });
  hide(6000);
  show();
  await settled();
  hide(0);
  await pass(3000);
  assert.equal(enables(calls), 1);
  // However short a time it was away
  show();
  await settled();
  assert.deepEqual(calls, ["disable", "enable", "enable", "return"]);
  assert.equal(network.isOn, true);
});

test("a return during a reconnect gets one of its own", async () => {
  const { calls, gate, hide, show } = setUp();
  let open;
  gate.promise = new Promise((resolve) => (open = resolve));
  hide(6000);
  show();
  await settled();
  hide(6000);
  show();
  await settled();
  assert.deepEqual(calls, ["disable", "enable"]);
  open();
  await settled();
  assert.deepEqual(calls, [...ONCE, ...ONCE]);
});

test("an error on returning is logged, and the next return goes on", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { calls, hide, show, timers } = setUp({
    onReturn: () => Promise.reject(new Error("Failed")),
  });
  hide(6000);
  show();
  await settled();
  assert.equal(log.mock.callCount(), 1);
  assert.equal(timers(), 0);
  hide(6000);
  show();
  await settled();
  assert.deepEqual(calls, [...ONCE, ...ONCE]);
});

test("stopping ends the retries, with a last one", async (t) => {
  t.mock.method(console, "error", () => {});
  const { calls, network, hide, show, pass, stop, timers } = setUp({
    failures: 1,
  });
  hide(6000);
  show();
  await settled();
  assert.equal(timers(), 1);
  stop();
  await settled();
  assert.equal(timers(), 0);
  assert.equal(network.isOn, true);
  await pass(60000);
  assert.deepEqual(calls, ["disable", "enable", "enable"]);
});

test("a reconnect under way that fails once stopped switches the network on", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { calls, gate, network, hide, show, pass, stop, timers } = setUp({
    failures: 1,
  });
  let open;
  gate.promise = new Promise((resolve) => (open = resolve));
  hide(6000);
  show();
  await settled();
  stop();
  await settled();
  assert.deepEqual(calls, ["disable", "enable"]);
  open();
  await settled();
  assert.deepEqual(calls, ["disable", "enable", "enable"]);
  assert.equal(network.isOn, true);
  assert.equal(log.mock.callCount(), 1);
  // And that's all
  assert.equal(timers(), 0);
  await pass(60000);
  assert.equal(enables(calls), 2);
});

test("the last try once stopped is only logged if it fails", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { calls, gate, hide, show, pass, stop, timers } = setUp({
    failures: 2,
  });
  let open;
  gate.promise = new Promise((resolve) => (open = resolve));
  hide(6000);
  show();
  await settled();
  stop();
  open();
  await settled();
  await pass(60000);
  assert.equal(enables(calls), 2);
  assert.equal(log.mock.callCount(), 2);
  assert.equal(timers(), 0);
});

test("a network that won't go off is tried again", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { calls, network, hide, show, pass, timers } = setUp({
    disableFailures: 1,
  });
  hide(6000);
  show();
  await settled();
  assert.deepEqual(calls, ["disable"]);
  assert.equal(log.mock.callCount(), 1);
  await pass(2000);
  assert.deepEqual(calls, ["disable", ...ONCE]);
  assert.equal(network.isOn, true);
  assert.equal(timers(), 0);
});

test("once stopped, a return does nothing", async () => {
  const { calls, hide, show, stop } = setUp();
  stop();
  hide(6000);
  show();
  await settled();
  assert.deepEqual(calls, []);
});
