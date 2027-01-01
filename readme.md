# PTN Ninja

This is an editor and viewer for [Portable Tak Notation (PTN)](https://ustak.org/portable-tak-notation/). It aims to be...

- Useful for transcription of live games, even on a phone.
- Intuitive, with a minimal UI that is enjoyable to use.
- Responsive, with a fluid design that works as well on a phone as it does in full-screen on a desktop.

## Installation

### Prerequisites

- Quasar: https://v1.quasar.dev/quasar-cli/installation
- Firebase: https://firebase.google.com/docs/emulator-suite/install_and_configure

### Install the client-side dependencies

```bash
yarn
```

### Install the server-side dependencies (optional)

```bash
pushd functions && npm install && popd
```

#### Start the app in development mode (hot-code reloading, error reporting, etc.)

```bash
yarn dev
```

#### Start the server emulators (optional)

```bash
yarn emulate
```

#### Discord sign-in in development (optional)

The app needs `DISCORD_CLIENT_ID`, in the shell or the root `.env`; restart the dev server after setting it. The client secret never goes in the root `.env`, as every value there is compiled into the client build (`quasar.conf.js`). The functions emulator reads it from `functions/.secret.local`, as `DISCORD_CLIENT_SECRET`.

#### Open Discord games (optional)

Listing the games put up in Discord for anyone to take needs `DISCORD_GUILD_ID` in the root `.env`: the id of the Discord server whose games are listed. Restart the dev server after setting it.

#### Lint the files

```bash
yarn lint
```

#### Build the app for production

```bash
yarn build
```

## API

PTN Ninja can send and receive messages with its opening or parent window using [`Window.postMessage()`](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage). These messages are objects containing an `action`, as well as a `value` where applicable.

For example:

```js
{
  action: "SET_UI",
  value: {
    showRoads: true
  }
}
```

### Actions

#### `ADD_NOTE` (value: `<Object>: { message, plyID }`)

- Add a comment to the specified ply, or the current ply if not specified

#### `ADD_NOTES` (value: `<Object>: { [plyID]: Array(messages) }`)

- Add the comments to the specified plies

#### `APPEND_PLY` (value: `<String>`)

- Add a single move specified as a string in PTN (e.g. `Sb4`) to the end of the main branch. If the current position was already the end of the main branch, it will show the new move. Otherwise, the current position will remain unchanged.

#### `APPLY_TRANSFORM` (value: `<Array>: [ int a, int b ]` )

- Apply the specified board transformation `[int a, int b]` where `a` is the number of clockwise rotations [0, 3], and `b` is the number of horizontal flips [0, 1].

#### `CANCEL_MOVE`

- Abort any in-progress piece movement interaction

#### `DELETE_BRANCH` (value: `<String>`)

- Delete the specified branch

#### `DELETE_PLY` (value: `<Number>`)

- Delete the ply specified by ID

#### `DISMISS_NOTIFY` (value: `<Object>: { id }`)

- Dismiss the notification that was issued with the given `id`. Does nothing if it has already been dismissed or doesn't exist.

#### `EDIT_NOTE` (value: `<Object>: { plyID, index, message }`)

- Replace the specified comment

#### `FIRST`

- Navigate to the beginning

#### `FLIP_HORIZONTAL`

- Flip the board horizontally

#### `FLIP_VERTICAL`

- Flip the board vertically

#### `GET_THEME`

- Respond with a `GET_THEME` message whose value is an object defining the current theme, including `id`, `name`, and all the attributes defining the theme.

#### `GET_THEMES`

- Respond with a `GET_THEMES` message whose value is an array of objects defining the built-in themes, including `id`, `name`, and all the attributes defining the theme.

#### `GET_URL`

- Respond with a `GET_URL` message whose value is the URL of the current game.

#### `GO_TO_PLY` (value: `<Object>: { plyID, isDone }`)

- Navigate to the specified ply

#### `HIGHLIGHT_SQUARES` (value: `<Array>: [ <String> ]` )

- Highlight the squares specified as an array of string coordinates (e.g. 'a1'). If no squares are provided, the most recent ply is highlighted.

#### `INSERT_PLIES` (value: `<Object>: { plies, prev }`)

- Insert a series of moves specified as strings in PTN (e.g. `['d5', 'e4']`, or `d5 e4`) and go backward `prev` plies. If a line number is specified in place of the first ply, following plies will be inserted at that location. If the second ply is a NOP, following plies will begin with Player 2.

#### `INSERT_PLY` (value: `<String>`)

- Execute a single move specified as a string in PTN (e.g. `Sb4`)

#### `LAST`

- Navigate to the end

#### `LAST_CHILD_BRANCH`

- Navigate to the last child branch of the current branch point

#### `MAKE_BRANCH_MAIN` (value: `<String>`)

- Swap a branch with its main line, specified by branch name

#### `NEXT`

- Navigate forward

#### `NEXT_BRANCH`

- Navigate to the next branch (first child if on a branch point, or next sibling if at the start of a branch)

#### `NOTIFY` (value: `<String>|<Object>`)

#### `NOTIFY_ERROR` (value: `<String>|<Object>`)

#### `NOTIFY_HINT` (value: `<String>|<Object>`)

#### `NOTIFY_SUCCESS` (value: `<String>|<Object>`)

#### `NOTIFY_WARNING` (value: `<String>|<Object>`)

- Issue a notification, specifying either the message directly, or an object with the following structure:
  - `message` (`<String>`): Message to be displayed
  - `icon` (`<String>`): Icon to be displayed (only applies to `NOTIFY`)
  - `caption` (`<String>`): Optional message to be displayed in smaller text below `message`
  - `timeout` (`<Number>`): Optional milliseconds before automatic dismissal (default 5000). Set to zero to disable timeout.
  - `position` (`<String>`): Optional location in which to display the notification. Must be one of the following values (default `bottom`):
    - `top-right`
    - `top-left`
    - `bottom-right`
    - `bottom-left`
    - `top`
    - `right`
    - `bottom`
    - `left`
    - `center`
  - `actions` (`<Array>`): Optional list of buttons to display after the message, specified as `Object`s with the following structure:
    - `label` (`<String>`): Button label
    - `icon` (`<String>`): Button icon
    - `color` (`<String>`): Optional color name (default: `primary`)
    - `action` (`<String>`): `action` message property to send to the opening or parent window when the button is clicked
    - `value` (`<String>`): `value` message property to send with the `action` to the opening or parent window when the button is clicked
  - `id` (`<String>`): Optional identifier. A new notification with the same `id` replaces the old one, and it can be dismissed with `DISMISS_NOTIFY`.
  - `group` (`<String>|<Number>`): Optional group identifier that overrides the auto-generated group identifier with custom one. When a new notification is triggered with same group identifier, it replaces the old one and shows a badge with the number of times the notification was triggered.

#### `PARENT_BRANCH`

- Navigate to the parent branch point

#### `PARENT_MAIN_BRANCH`

- Navigate up to the main line

#### `PAUSE`

- Stop stepping through plies

#### `PLAY`

- Begin stepping through plies from current position

#### `PLAY_PAUSE`

- Toggle between PLAY and PAUSE

#### `PREV`

- Navigate backward

#### `PREV_BRANCH`

- Navigate to the previous branch (previous sibling or parent branch point if at the start of a branch)

#### `PROMOTE_BRANCH` (value: `<String>`)

- Promote a branch specified by its name

#### `REDO`

- Redo

#### `REMOVE_NOTE` (value: `<Object>: { plyID, index }`)

- Remove the specified comment

#### `RENAME_BRANCH` (value: `<Object>: { oldName, newName }`)

- Rename a branch

#### `RESET_TRANSFORM`

- Reset any board transformation

#### `ROTATE_180`

- Rotate the board 180 degrees

#### `ROTATE_LEFT`

- Rotate the board left 90 degrees

#### `ROTATE_RIGHT`

- Rotate the board right 90 degrees

#### `SELECT_PIECE` (value: `<Object>: { type, alt }`)

- Click a piece in the reserve of the player to move
  - `type` (`<String>`): `"flat"` or `"cap"`
  - `alt` (`<Boolean>`): Optional. `true` takes the flat up as a wall
- As with a click, a piece already in hand is put back, or with `alt` turned between flat and wall. Send `CANCEL_MOVE` first to start from an empty hand.

#### `SELECT_SQUARE` (value: `<Object>: { square, alt }`)

- Click a square: place the piece in hand, pick up a stack, or drop from it
  - `square` (`<String>`): Coordinate of the square (e.g. `"b3"`)
  - `alt` (`<Boolean>`): Optional. `true` for a right-click
- When this completes a move, the embed sends `INSERT_PLY` as it does for a move made at the board.
- `SELECT_PIECE` and `SELECT_SQUARE` work even while `disableBoard` is `true`, so check first that the player may move.

#### `SET_CURRENT_PTN` (value: `<String>`)

- Replace the current game with the provided PTN

#### `SET_EVAL` (value: `<Number>: [-100, 100]` )

- Show the specified evaluation score on the board, where -100 is a win for Player 2, and 100 is a win for Player 1.

#### `SET_ANALYSIS` (value: `<Object>` )

- Show the specified analysis information below the board. Only the `pv` is required. The object has the following structure:
  - `tps` (`<String>`): Optional TPS string of the position being analyzed. If falsy, the current position is assumed.
  - `pv` (`<String>|<Array>`): The principle variation (or a single ply) in PTN, as a string of plies separated by spaces, or an array of strings.
  - `progress` (`<Null>|<Number>: [0, 100]`): Optional representation of the completion of the current search. If set to `null`, the progress bar will be put into the 'indeterminate' state. If omitted, the progress bar will not be shown.
  - `evaluation` (`<Number>: [-100, 100]`): Optional evaluation of the current position, where -100 is a win for Player 2, and 100 is a win for Player 1.
  - `depth` (`<Number>`): Optional current depth of the search.
  - `nodes` (`<Number>`): Optional number of nodes searched so far.
  - `time` (`<Number>`): Optional milliseconds since the search began.
  - `visits` (`<Number>`): Optional number of visits for the pv.
  - `scoreText` (`<String>`): Optional score of a solved position, shown in place of the evaluation, such as `R5`, `F5` or `W5` for a win in 5 by road, on flats or by either. If the `pv` reaches the end of the game, `W` is shown as `R` or `F` accordingly. The `evaluation`'s sign says who wins.
- To clear the analysis of the current position, send `null` or `{}`. For another position, send only its `tps`. An empty `pv` or `suggestions` is treated as missing.

#### `SET_GAME_TIME` (value: `<Object>: { time1, time2, timerTurn, lastTimeUpdateWall, lastTimeUpdate }`)

- Set the authoritative player clock state. Use this to drive the game clock from an external source (e.g. a live server).
  - `time1` (`<Number>`): Remaining time for Player 1 in milliseconds
  - `time2` (`<Number>`): Remaining time for Player 2 in milliseconds
  - `timerTurn` (`1|2`): Which player's clock is currently counting down
  - `lastTimeUpdateWall` (`<Number>`): Recommended. A wall-clock timestamp (`Date.now()`) taken when the clock values were measured. PTN Ninja uses it to compensate for `postMessage` transit delay, keeping the iframe's countdown in sync with the sender's clock.
  - `lastTimeUpdate` (`<Number>`): Optional reference timestamp (from `performance.now()`). Only meaningful if the sender and PTN Ninja share the same `performance` timeline (rare across iframes). Ignored when `lastTimeUpdateWall` is provided. If neither is provided, PTN Ninja uses its own `performance.now()` at message receipt.
- Does not by itself enable live countdown; send `SET_TIMER_LIVE` with `true` to start ticking.

#### `SET_GAME_TIMER_TURN` (value: `1|2`)

- Switch the active player clock. PTN Ninja will automatically subtract the elapsed time since the last update from the previously active player's clock. Useful after each move, before the next authoritative `SET_GAME_TIME` arrives.

#### `SET_NAME` (value: `<String>`)

- Set the game title

#### `SET_NOTES` (value: `<Object>: { plyID, messages }`)

- Replace all notes on the specified ply with the provided array of messages. Pass an empty array to clear notes for that ply.

#### `SET_PLAYER` (value: `1|2`)

- Set the user as player 1 or 2, disabling input during the opponent's turn.

#### `SET_TIMER_LIVE` (value: `<Boolean>`)

- Enable or disable live countdown of the active player's clock. When `true`, the clock specified by `SET_GAME_TIME` / `SET_GAME_TIMER_TURN` will tick down in real time between authoritative updates. Send `false` when the game ends, is paused, or is otherwise no longer live.

#### `SET_UI` (value: `<Object>`)

- Set one or more UI parameters

#### `TOGGLE_EVALUATION` (value: `<Object>: { type, double }`)

- Toggle evaluation notation on the current ply

#### `TOGGLE_UI` (value: `<String>`)

- Toggle the specified UI parameter

#### `TRIM_BRANCHES`

- Remove non-active branches

#### `TRIM_TO_BOARD`

- Remove plies, preserving the board state

#### `TRIM_TO_PLY`

- Remove all plies preceding the current ply

#### `UNDO`

- Undo

### Outgoing Messages

These messages are sent from PTN Ninja to its parent or opening window via `postMessage`.

- **`GAME_STATE`** (value: `<Object>`) — Sent whenever the game position changes. Includes `move`, `ply`, `prevPly`, `nextPly`, `flats`, and other position data.
- **`INSERT_PLY`** (value: `<String>`) — Sent when a ply is inserted via user interaction on the board.
- **`SET_UI`** (value: `<Object>`) — Sent when a UI setting changes.
- **`READY`** (value: `<Object>: { version, ui }`) — Sent once by an embed, after it has applied the settings in its URL and loaded its game. `version` is the PTN Ninja version, and `ui` has the embed's UI settings, plus `boardTransform` and `perspective`.
- **`ERROR`** (value: `<Object>: { message }`) — Sent by an embed in place of `READY` when the game in its URL can't be loaded. `message` says why (e.g. `"Invalid ply"`).

#### `HOVER_SQUARE` (value: `<String>|<Null>`)

- Sent by an embed when the mouse moves onto a square (e.g. `"b3"`) or off it (`null`), including while the board is disabled. Moving from one square to the next may send `null` in between.

#### `SELECTION` (value: `<Object>`)

- Sent by an embed when the pieces in hand change: on picking up a stack or a reserve piece, on each drop, and on finishing or canceling the move. The value contains:
  - `holding` (`<Number>`): Number of pieces held (`0` when nothing is selected)
  - `squares` (`<Array>`): Coordinates (e.g. `"d3"`) of the square the move started from and of each square dropped on so far
  - `moveset` (`<Array>`): The number of pieces picked up, followed by the number dropped on each later square in `squares` (e.g. `[5, 1, 2]`)
  - `dropped` (`<Array>`): The drop counts (`moveset` without its first number)
  - `piece` (`<String>|<Null>`): `"flat"`, `"wall"`, or `"cap"` while a piece from the reserve is held, otherwise `null`

An action that changes the game or a setting is sent as a message of the same name when the person at the board causes it: `INSERT_PLY`, `UNDO`, `GO_TO_PLY`, `SET_UI` and so on. The host's own actions and URL parameters are not sent back to it unless [`echoHostCommands`](#echohostcommands-default-false) is `true`. `GAME_STATE`, `GAME_END`, `READY`, `ERROR`, `HOVER_SQUARE`, `SELECTION`, `UNHANDLED_KEY` and the answers to `GET_THEME`, `GET_THEMES` and `GET_URL` are sent either way, as are the settings the app works out for itself (`SET_UI` with `boardSize` or `offline`).

#### `UNHANDLED_KEY` (value: `<Object>`)

- Sent when a keyboard event occurs in embed mode that PTN Ninja does not handle. A key is considered unhandled when its corresponding feature is disabled via embed configuration (e.g. arrow keys when `disableNavigation` is `true`, since the navigation shortcut bindings are not active). Esc is also sent when no pieces are held, and Enter when no pieces are held and no square is hovered. The keys listed in [`hostKeys`](#hostkeys-default-none) are always sent. The value contains the following key event properties:
  - `key` (`<String>`): The key value (e.g. `"ArrowUp"`)
  - `code` (`<String>`): The physical key code (e.g. `"ArrowUp"`)
  - `keyCode` (`<Number>`): The numeric key code
  - `shiftKey` (`<Boolean>`): Whether Shift was held
  - `ctrlKey` (`<Boolean>`): Whether Ctrl was held
  - `altKey` (`<Boolean>`): Whether Alt was held
  - `metaKey` (`<Boolean>`): Whether Meta was held
  - `repeat` (`<Boolean>`): Whether the key is being held down

##### Example: hotkeys to place a piece

With `hostKeys` set to `1,2,3`, a host can place a flat, wall or capstone on the hovered square, pick up the stack there, or take the piece in hand when no square is hovered:

```js
const PIECES = {
  1: { type: "flat" },
  2: { type: "flat", alt: true },
  3: { type: "cap" },
};

function onHostKey({ key, repeat }) {
  if (repeat || !PIECES[key] || !isMyTurn()) return;
  // hovered: the latest HOVER_SQUARE. isEmpty: from the tps in GAME_STATE.
  if (hovered && !isEmpty(hovered)) {
    send("SELECT_SQUARE", { square: hovered });
    return;
  }
  send("CANCEL_MOVE");
  send("SELECT_PIECE", PIECES[key]);
  if (hovered) {
    send("SELECT_SQUARE", { square: hovered });
  }
}
```

## URLs

PTN Ninja uses [lz-string](https://pieroxy.net/blog/pages/lz-string/guide.html#inline_menu_3) to encode PTN and some other parameters for use in the URL. However, it will also do its best to read these parameters when passed as plaintext.

The structure of the URL is as follows:

`https://ptn.ninja/<PTN>&<param1>=<value1>&<param2>=<value2>[...]`

To get a shortened URL, send a POST request to `https://url.ptn.ninja/short` with request body `{ ptn, params (optional) }` where `ptn` is a string, and `params` is an optional object containing any of the parameters below. If the request is valid, you'll receive the complete shortenend URL as plain text in response. If the URL is not accessed within 30 days, it will be deleted.

### URL Parameters

#### `axisLabels` (default: `true`)

- Show axis labels

#### `axisLabelsSmall` (default: `true`)

- Show axis labels inside the board

#### `board25D` (default: `false`)

- With `board3D`, tilt the flat board (the 2.5D view) instead of drawing it in 3D
- Without `board3D`, the tilted view the 3D button and the <kbd>D</kbd> hotkey switch to

#### `board3D` (default: `false`)

- Show the board tilted: in 3D, or in 2.5D with `board25D`

#### `boardEvalBar` (default: `true`)

- Show the evaluation bar on the board behind the unplayed pieces

#### `centerStackCounts` (default: `false`)

- Show stack counts centered on the square instead of in the corner

#### `disableBoard` (default: `false`)

- Disable board interactions

#### `disableNavigation` (default: `false`)

- Disable game navigation, undo/redo, and ply deletion

#### `disablePTN` (default: `false`)

- Remove the PTN panel

#### `disablePTNTools` (default: `false`)

- Remove the PTN panel toolbars

#### `disableStoneCycling` (default: `false`)

- Disable selecting the last placed stone to cycle its type

#### `disableText` (default: `false`)

- Remove the Notes panel

#### `disableUndo` (default: `false`)

- Disable undo/redo

#### `echoHostCommands` (default: `false`)

- Send the host's own commands back to it as [outgoing messages](#outgoing-messages). By default an embed stays quiet about what its URL parameters and the host's actions did, so that messages such as `INSERT_PLY`, `UNDO`, `GO_TO_PLY` and `SET_UI` only ever report what the person at the board did. Earlier versions echoed every command; set this to `true` for a host that relies on that

#### `evalText` (default: `true`)

- Show evaluation text after move numbers on the board

#### `flatCounts` (default: `true`)

- Show flat counts

#### `gameTimer` (default: `true`)

- Show the player clocks when clock data is available. When `turnIndicator` is enabled and `flatCounts` is disabled, the clocks render inline inside the player bars; otherwise they render in their own row above the board. Set this to `false` to hide the clocks entirely.

#### `highlightPieces` (default: `false`)

- Outline the pieces of the last move

#### `highlightSquares` (default: `true`)

- Highlight the squares of the last move

#### `hostKeys` (default: none)

- Keys the embed leaves to its host: PTN Ninja doesn't act on them, and sends each press as [`UNHANDLED_KEY`](#unhandled_key-value-object). Separate them with commas in a URL (`hostKeys=1,2,3`); `SET_UI` also takes an array (`["1", "2", "3"]`). Each is a key (`q`, in either case) or a key code (`KeyQ`, `Digit1`), which is the same on every keyboard layout. A key pressed with Ctrl, Alt or Meta, or while typing in a text field, isn't left to the host.

#### `inlineBranches` (default: `true`)

- Show inline branches in the PTN panel

#### `moveNumber` (default: `true`)

- Show the move number on the board

#### `name`

- Title of the game

#### `notifyAnalysisNotes` (default: `false`)

- Show analysis note notifications

#### `notifyGame` (default: `true`)

- Show game notifications

#### `notifyNotes` (default: `true`)

- Show note notifications

#### `offlineCache` (default: `false`)

- Save PTN Ninja in the browser (about 14 MB) so that the embed also opens without a connection. For a host page that works offline itself, such as a PWA. The embed must open online once first, and long enough to finish saving; after that it updates itself when online. Browsers keep a separate copy for each host site, so having PTN Ninja installed doesn't cover its embeds. Turning this off again doesn't remove a saved copy. Cloud engines, PlayTak and shortened links still need a connection.

#### `playSpeed` (default: `60`)

- Steps per minute to be used for playback

#### `ply`

- Index of the current ply
- Ending with `!` means `plyIsDone == true`

#### `showAllBranches` (default: `true`)

- Show all branches

#### `showAnalysisBoard` (default: `true`)

- Show analysis visualizations on the board

#### `showBoard3DBtn` (default: `false`)

- Show the button on the board that switches it between 2D and the 2.5D or 3D view used last

#### `showBoardPrefsBtn` (default: `false`)

- Show the Preferences button on the board

#### `showBoardTransformBtn` (default: `false`)

- Show the Transform button on the board

#### `showControls` (default: `true`)

- Show playback controls

#### `showEval` (default: `true`)

- Show evaluation bars in the PTN panel and on the board

#### `showMove` (default: `true`)

- Show the current move

#### `showPTN` (default: `true`)

- Show the PTN panel

#### `showPlayButton` (default: `false`)

- Show the "Play" button in the playback controls

#### `showRoads` (default: `true`)

- Show road connections

#### `showScrubber` (default: `false`)

- Show the playback scrubber

#### `showText` (default: `false`)

- Show the Notes panel

#### `showToolbarAnalysis` (default: `true`)

- Show the toolbar analysis section below the board, displaying saved analysis suggestions

#### `showToolbarAnalysisBtn` (default: `true`)

- Show the button that shows and hides the toolbar analysis section. With this and `showToolbarAnalysis` both `false`, analysis sent with `SET_ANALYSIS` is drawn on the board and nothing else

#### `sound` (default: `off`)

- When pieces make a sound as they land: `off`, `live` (only moves arriving in a live game), or `moves` (every move made)
- An embed is silent unless this is set

#### `soundVolume` (default: `80`)

- Volume of the piece sounds, from `0` to `100`

#### `stackCounts` (default: `false`)

- Show stack counts

#### `targetBranch`

- Name of the current branch

#### `theme`

- ID or JSON of the theme to be used

#### `turnIndicator` (default: `true`)

- Show turn indicator

#### `unplayedPieces` (default: `true`)

- Show unplayed pieces

#### `verticalLayout` (default: `true`)

- Enable the vertical layout for the board (unplayed pieces below, move number above)

#### `verticalLayoutAuto` (default: `true`)

- Automatically switch between horizontal and vertical layouts

## Legal

&copy; 2022 Craig Laparo

This work is licensed under a GNU AGPLv3 [License](https://www.gnu.org/licenses/agpl-3.0.en.html).
