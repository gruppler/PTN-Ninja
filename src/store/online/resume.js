// Catches up with the server when the page is returned to. A phone freezes a
// page in the background, which can leave Firestore's connection dead without
// its knowing: nothing arrives until it finds out, which can take a minute.
// Switching its network off and on makes it connect anew, and every listener
// catches up. What's being written meanwhile is queued, not lost.

// How long the page must have been away for its connection to be in doubt
const AWAY_MS = 5000;

// How long to wait before trying again to switch the network on: this at first,
// then twice as long each time, up to a limit
const RETRY_MS = 2000;
const MAX_RETRY_MS = 30000;

/**
 * Reconnect `db` each time the page is returned to after being hidden for
 * AWAY_MS, then call `onReturn`. Returns a function that stops it. The rest is
 * for tests: the window, with its document and timers, and the time in ms.
 */
export const followReturns = ({
  db,
  onReturn = () => {},
  win = window,
  now = Date.now,
}) => {
  const doc = win.document;
  let hiddenAt = doc.visibilityState === "hidden" ? now() : null;
  // Whether the page has been away since the connection was last renewed
  let isStale = false;
  // Whether the network may have been left off. Nothing arrives until it's on
  let isOff = false;
  let isRunning = false;
  let isStopped = false;
  let retryTimer = null;
  let retryDelay = RETRY_MS;

  const logError = (error) =>
    console.error("Couldn't catch up with the server:", error);

  // Not left off for whatever else uses it
  const switchOnForGood = () => db.enableNetwork().catch(logError);

  const switchOn = async () => {
    if (isStale) {
      isOff = true;
      await db.disableNetwork();
      isStale = false;
    }
    await db.enableNetwork();
    isOff = false;
  };

  const reconnect = async () => {
    isRunning = true;
    win.clearTimeout(retryTimer);
    try {
      await switchOn();
      retryDelay = RETRY_MS;
    } catch (error) {
      logError(error);
      isRunning = false;
      if (isStopped) {
        switchOnForGood();
      } else {
        retryTimer = win.setTimeout(check, retryDelay);
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
      }
      return;
    }
    if (!isStopped) {
      try {
        await onReturn();
      } catch (error) {
        logError(error);
      }
    }
    isRunning = false;
    // The page may have been away again in the meantime
    check();
  };

  const check = () => {
    if (isStopped) {
      return;
    }
    if (doc.visibilityState === "hidden") {
      hiddenAt = hiddenAt === null ? now() : hiddenAt;
      return;
    }
    if (hiddenAt !== null) {
      isStale = isStale || now() - hiddenAt >= AWAY_MS;
      hiddenAt = null;
    }
    // Without a connection, a stale one is renewed once there is: that's an
    // `online` event
    if (!isRunning && (isOff || (isStale && win.navigator.onLine !== false))) {
      reconnect();
    }
  };

  // (a page brought back by the Back button is `persisted`)
  const onPageShow = (event) => event.persisted && check();

  doc.addEventListener("visibilitychange", check);
  win.addEventListener("pageshow", onPageShow);
  win.addEventListener("online", check);
  return () => {
    isStopped = true;
    win.clearTimeout(retryTimer);
    doc.removeEventListener("visibilitychange", check);
    win.removeEventListener("pageshow", onPageShow);
    win.removeEventListener("online", check);
    if (isOff && !isRunning) {
      switchOnForGood();
    }
  };
};
