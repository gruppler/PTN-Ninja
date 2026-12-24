// import TiltakCloud from "./tiltak-cloud";
import TiltakWasm from "./tiltak-wasm";
import SyntaksWasm, { isSyntaksSupported } from "./syntaks-wasm";
// import TopazWasm from "./topaz-wasm";
import SyntaksCloud from "./syntaks-cloud";
import TinueSolverBot from "./tinue-solver";
import TeiBot from "./tei";

const constructors = [
  /* TiltakCloud, */ TiltakWasm,
  ...(isSyntaksSupported() ? [SyntaksWasm] : []),
  SyntaksCloud,
  /* TopazWasm, */ TinueSolverBot,
  TeiBot,
];

export const bots = {};
export const botListOptions = [];

constructors.forEach((Bot) => {
  const bot = new Bot();
  bots[bot.id] = bot;
  botListOptions.push(bot.listOption);
});
