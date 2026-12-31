// Catches up with the server when the page is returned to. A phone freezes a
// page in the background, which can leave Firestore's connection dead without
// its knowing: nothing arrives until it finds out, which can take a minute.
// Switching its network off and on makes it connect anew, and every listener
// catches up. What's being written meanwhile is queued, not lost.

// How long the page must have been away for its connection to be in doubt
const AWAY_MS = 5000;

/**
 * Reconnect `db` each time the page is returned to after being hidden for
 * AWAY_MS, then call `onReturn`. Returns a function that stops it. The rest is
 * for tests: the window and its document, and the time in ms.
 */
export const followReturns = ({
  db,
  onReturn = () => {},
  win = window,
  now = Date.now,
}) => {
  const doc = win.document;
  let hiddenAt = doc.visibilityState === "hidden" ? now() : null;
  // Whether the page has been away, and the connection not yet renewed. That
  // stays so if it fails, which may have left the network off
  let isStale = false;
  let isRunning = false;

  const reconnect = async () => {
    isRunning = true;
    isStale = false;
    try {
      await db.disableNetwork();
      await db.enableNetwork();
      await onReturn();
    } catch (error) {
      isStale = true;
      console.error("Couldn't catch up with the server:", error);
    } finally {
      isRunning = false;
    }
  };

  const check = () => {
    if (doc.visibilityState === "hidden") {
      hiddenAt = hiddenAt === null ? now() : hiddenAt;
      return;
    }
    if (hiddenAt !== null) {
      isStale = isStale || now() - hiddenAt >= AWAY_MS;
      hiddenAt = null;
    }
    // Without a network, once there's one: that's an `online` event
    if (isStale && !isRunning && win.navigator.onLine !== false) {
      reconnect();
    }
  };

  // (a page brought back by the Back button is `persisted`)
  const onPageShow = (event) => event.persisted && check();

  doc.addEventListener("visibilitychange", check);
  win.addEventListener("pageshow", onPageShow);
  win.addEventListener("online", check);
  return () => {
    doc.removeEventListener("visibilitychange", check);
    win.removeEventListener("pageshow", onPageShow);
    win.removeEventListener("online", check);
  };
};
