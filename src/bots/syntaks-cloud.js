import Bot from "./bot";
import { normalizeTerminalScoreText } from "./tei";
import { HTTPError, fetchErrorKind } from "../utils/fetchError";
import { i18n } from "../boot/i18n";
import store from "../store";
import { isString } from "lodash";

// chef's analysis API: each request searches one position with syntaks, to
// about a million nodes, and answers with its best line. It's meant to be sent
// a game's positions several at a time.
const url = "https://tak-analysis.jonathanhallstrom.workers.dev";

// How many positions to send together. 64 covers most games in one batch.
const CONCURRENCY = 64;
// How long to wait for an answer. One position usually takes 1 to 2 seconds;
// the last of a full batch, about 10.
const TIMEOUT = 6e4;
// How long to wait before asking again after each failure that may pass
const RETRY_DELAYS = [1e3, 3e3];

// Whether the same request may work a little later: the server was busy or
// broken, or couldn't be reached
const mayPass = (error) => {
  const { kind, status } = fetchErrorKind(error);
  return (
    kind === "unreachable" ||
    (kind === "server" && (status === 429 || status >= 500))
  );
};

export default class SyntaksCloud extends Bot {
  constructor(options = {}) {
    super({
      id: "syntaks-cloud",
      icon: "online",
      label: "analysis.engines.syntaks-cloud",
      description: "analysis.engines_description.syntaks-cloud",
      author: "Ciekce and chef",
      concurrency: CONCURRENCY,
      isInteractive: false,
      // 6x6 only, with any komi or half komi short of 4 either way
      sizeHalfKomis: {
        6: [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7],
      },
      // The server sets how long it searches
      settings: { limitTypes: [] },
      limitTypes: {},
      state: {
        isReady: true,
      },
      meta: {
        reportsWdl: true,
        // The server doesn't say how fast it searched
        hideNps: true,
        // As syntaks (wasm) has them
        evalMarkThresholds: {
          brilliant: 6,
          good: 3,
          bad: -15,
          blunder: -30,
        },
      },
      ...options,
    });

    // Aborts every request under way
    this.requests = null;
  }

  //#region terminate
  terminate(state) {
    this.abortRequests();
    super.terminate(state);
  }

  abortRequests() {
    if (this.requests) {
      this.requests.abort();
      this.requests = null;
    }
  }

  //#region searchPosition
  async searchPosition(size, halfKomi, tps) {
    if (!this.requests) {
      this.requests = new AbortController();
    }
    const { signal } = this.requests;

    try {
      if (store.state.ui.offline) {
        throw "Offline";
      }
      const data = await this.request({ tps, komi: halfKomi / 2 }, signal);
      return signal.aborted ? false : this.parseResults(data, tps, halfKomi);
    } catch (error) {
      // Of the requests sent together, only the first to fail is reported;
      // the rest are stopped with the analysis
      if (!signal.aborted) {
        this.terminate();
        this.onError(
          error instanceof HTTPError && error.status === 400
            ? error.reason ||
                i18n.t("error.enginePosition", { engine: this.label })
            : error
        );
      }
      return false;
    }
  }

  // Asks the server, and again if it fails in a way that may pass
  async request(body, signal) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.fetchAnalysis(body, signal);
      } catch (error) {
        if (
          signal.aborted ||
          attempt >= RETRY_DELAYS.length ||
          !mayPass(error)
        ) {
          throw error;
        }
        await new Promise((resolve) =>
          setTimeout(resolve, RETRY_DELAYS[attempt])
        );
        if (signal.aborted) {
          throw error;
        }
      }
    }
  }

  async fetchAnalysis(body, signal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort();
    }, TIMEOUT);

    try {
      this.onSend(body);
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        const error = new HTTPError(response.status);
        // Why the server refused, where it says
        const answer = await response.json().catch(() => null);
        if (answer && isString(answer.error)) {
          error.reason = answer.error;
        }
        throw error;
      }
      const data = await response.json();
      this.onReceive(data);
      return data;
    } catch (error) {
      // (504: the status for an answer that took too long)
      throw timedOut ? new HTTPError(504) : error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
  }

  // The answer's scores are from the view of the player to move; ours are
  // from player 1's
  parseResults({ score, wdl, pv, nodes }, tps, halfKomi) {
    const isPlayer1 = Number(tps.split(" ")[1]) === 1;
    const sign = isPlayer1 ? 1 : -1;
    const suggestion = {
      pv,
      nodes,
      wdl: {
        player1: isPlayer1 ? wdl.win : wdl.loss,
        draw: wdl.draw,
        player2: isPlayer1 ? wdl.loss : wdl.win,
      },
    };
    if (score.type === "mate") {
      suggestion.evaluation = (score.value > 0 ? 100 : -100) * sign;
      suggestion.scoreText = normalizeTerminalScoreText(
        `${score.value > 0 ? "W" : "L"}${Math.abs(score.value)}`,
        pv,
        tps,
        halfKomi
      );
    } else {
      const total = wdl.win + wdl.draw + wdl.loss;
      suggestion.evaluation = (100 * sign * (wdl.win - wdl.loss)) / total;
      suggestion.rawCp = score.value * sign;
    }
    return { tps, suggestions: [suggestion] };
  }
}
