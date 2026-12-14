# This App

This is an editor and viewer for [Portable Tak Notation (PTN)](https://ustak.org/portable-tak-notation/). Originally built for transcription of live games, it has become a fully-featured analysis tool for the game [Tak](https://ustak.org/play-beautiful-game-tak/).

PTN Ninja is a [progressive web app](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/What_is_a_progressive_web_app), which means you can install it on your device as if it were a native app. This provides several benefits, including faster load times.

The app is built to work well out of the box on mobile devices and touch screens, but it also comes loaded with options and hotkeys.

:::

- Press <kbd>P</kbd> or <kbd>Ctrl</kbd><kbd>,</kbd> to open **Settings** from the main menu.
- Press <kbd>Ctrl</kbd><kbd>/</kbd> to see a searchable list of hotkeys.
- Press <kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>?</kbd> to open this page. Type in its search field to show only the sections that match, with the matches highlighted.
- **Click** the **Contents** button in Help's header to open this page's table of contents, which marks the section you're reading. Maximized on a wide screen, Help shows the contents beside the text instead, and the button hides them.
- Turn UI hints on or off in **Settings** under General.
- Move a dialog out of the way by **dragging** its header. It opens in the center again next time.
- **Click** the maximize button in a dialog's header to fill the screen's height with it, or to restore it. Each dialog remembers your choice.

:::

## Settings

**Settings** holds every option in the app, grouped into categories and sections. Search finds a setting by its name, its hint, or a related word.

:::

- **Right-click** a settings button, such as the **Board Preferences** button in the corner of the board area, to open its section in **Settings**.
- A setting that depends on another one is shown disabled, with a hint saying why, until the other one is turned on.

:::

### Backing Up Settings

You can save your settings to a file, and load them on another device or after clearing your browser's data. Find **Export** and **Import** at the bottom of the **Settings** dialog.

- **Export** saves your settings, your custom themes, each engine's settings and evaluation mark thresholds, and your saved TEI engines. Your games aren't included.
- **Import** replaces your settings with the file's, then reloads the app. A setting the file doesn't list goes back to its default.
- Some settings depend on the device more than on you. If you've already changed these on the device you import to, your choices there are kept:
  - Scroll navigation, scroll sensitivity, and haptic navigation controls
  - The layout: which panels and controls are shown, and the vertical layout
  - Whether the board is shown in 3D. Its other 3D settings, such as Perspective and Buried Pieces, come with the file, but how the board is tilted, turned and zoomed doesn't.
- The 3D view's Quality isn't in a backup: each device keeps its own.
- A file saved by one version of PTN Ninja can be imported by later versions.

## Games

PTN Ninja stores your games in a database on your device to allow easy switching between them using the Game Selector. Games you load will be stored until you close them using the Game Selector.

You can load games (or moves) from your clipboard, files, PTN Ninja links, or PlayTak Game IDs. To load from your clipboard, first copy one of the following:

- TPS
- PTN (full game, or partial moves)
- A PTN Ninja link
- [PlayTak game ID](https://www.playtak.com/games)
- JSON copied from [TakBot's](https://github.com/humanat/takbot) `/info` command

::: tip

Press <kbd>E</kbd> to edit the game metadata directly.

:::

### Openings

A game's **Opening**, set when you create or edit it, decides how its first moves are played:

- **Swap**: each player's first move places one of the opponent's flats.
- **No-Edge Swap**: the same, but the first player can't place that flat on an edge of the board. The second player can place anywhere.
- **Double Black Stack**: the first player places two of the opponent's flats as one stack.
- **No Swap**: players place their own pieces from the start.

:::

- To load an existing game, press <kbd>L</kbd>, or **click** the **+** button in the lower-right corner, to open the Load Game dialog.
  - To quickly load one or more games from files, press <kbd>Ctrl</kbd><kbd>O</kbd>.
  - To quickly load a game or branch from your clipboard, press <kbd>Ctrl</kbd><kbd>V</kbd> after copying TPS, full or partial PTN, a PTN Ninja link, a PlayTak game ID, or game JSON from TakBot.
- To create a new game, press <kbd>N</kbd>, or **click** the **+** button in the lower-right corner, then select the New Game tab.
  - Or, **drag** one or more **.ptn** or **.txt** files into the window.
- Use the Game Selector in the top toolbar, or hotkeys, to switch between games.
  - To quickly switch to the previous game, press <kbd>Alt</kbd><kbd>\\</kbd>, or **Right-click** the **+** button in the lower-right corner.
  - Press <kbd>/</kbd> to quickly search your games.
  - **Click** the game count to automatically close or download multiple games.

:::

::: info Note

When opening via URL a game with the same name as an already open game, the new game will replace the existing game.

If you prefer to instead open the new game under a unique name (by appending an incrementing number), select the "Rename" option found in **Settings** under General, "Duplicate Game Names."

**Replacing a game will preserve the undo history of the existing game, so the replacement can be undone at any time.**

:::

## PlayTak Games

Games can be loaded directly from [PlayTak](https://www.playtak.com/games), either finished or still in progress. An in-progress game is followed live; moves appear as they are played, and the clocks are recorded to PTN comments at each turn.

:::

- Open the Load Game dialog with <kbd>L</kbd>, then choose **PlayTak Game** to browse.
  - The **Ongoing** tab lists games in progress.
  - The **Recent** tab lists finished games, and can be filtered by player name and game type.
- **Click** a game to select it, then **click** OK to load it.
- If you already know the game's number, type or paste it into the Game ID field at the top of the dialog instead.
- Or skip the dialog entirely: copy a PlayTak game ID and press <kbd>Ctrl</kbd><kbd>V</kbd>.

:::

While a followed game is in progress, the Game Selector shows the PlayTak icon, highlighted while the connection is live.

:::

- While you are at the latest position, the board follows the game as moves arrive. If you scrub back to look at an earlier position, incoming moves are still appended, but your place is kept. Navigate to the end again to resume following.
- Each player's remaining time is recorded as the game goes, so scrubbing back through a game shows the clocks as they stood at that point. The live clock shows only at the latest position.
- When the game ends, the result is written into the PTN and the connection closes.
- If the connection drops, **click** the PlayTak icon in the Game Selector to reconnect.

:::

While a game is live, moves of your own are kept apart from the moves played:

:::

- Your own moves are shown faded, in every branch.
- Changing the stone just played starts a branch of your own instead of rewriting the played move.
- The **Parent Main Branch** button lights up whenever you're off the main line, and takes you back to the latest move played.

:::

::: info Note

A followed game is an ordinary game in every other respect; you can annotate it, run engine analysis on it, and branch from it while it is still being played. The moves PlayTak has sent are protected from editing, so your branches never conflict with what arrives next.

:::

# The Board

PTN Ninja's board offers a 2D representation of the 3D game, and it can also be shown tilted or in 3D (see Board Views). To accommodate large stacks, the 2D board displays any pieces beyond the carry limit in a small stack to the right of the movable stack. Only the top 10 of these pieces are displayed, should a stack grow into a tower. The 2.5D and 3D views draw them as the **Buried Pieces** setting says.

## Place a Piece

PTN Ninja offers multiple modes of interaction for placing a piece. You may interact with the board directly, selecting an empty square multiple times to cycle the piece type, or you may select an un-played piece to determine its type before placing it.

::: tip

To **right-click** on a touchscreen device, try **long-pressing**.

:::

:::

- **Click** on a square to place a flat.
  - **Click** the square again to cycle the piece type.
  - Or, **right-click** the square to cycle in the reverse order.
- Alternatively, **click** an un-played piece to select it.
  - **Click** the selected piece to make it a wall or a flat again.
  - Or, **right-click** any un-played flat to select it as a wall or make it a flat again.
  - **Click** another un-played piece to drop the selected piece.

:::

The last move is highlighted on the board. **Highlight Squares** highlights the squares it touched, and **Highlight Pieces** outlines the pieces it moved. Turn on either, both or neither, in the **Board Preferences** menu or in **Settings** under Board, On the Board.

## Move Pieces

Moving a piece or stack of pieces is fairly straightforward:

:::

- **Click** a square to select the whole stack.
  - Or, **right-click** a square to select pieces from the **top** of the stack.
- Then, **click** further squares to drop pieces.
  - Or, **right-click** a square to pick up dropped pieces, or drop the remaining stack if there are none.
- To cancel the move, **click** the initial square or press <kbd>Esc</kbd>.

:::

If you're using a keyboard and mouse, you can move stacks more efficiently:

:::

- You can press <kbd>Enter</kbd> while hovering a square to pick up or drop as many pieces as possible.
- You can also use <kbd>1-8</kbd> to pick up or drop specific numbers of pieces.
- To dynamically select or drop pieces such that your piece remains on top, press <kbd>\`</kbd>.
- Once a direction is defined by hovering over an adjacent square and dropping one or more pieces, further hotkeys will drop pieces in neighboring squares without regard to the mouse position.
- If the next square holds a wall, pieces are dropped into the current square instead, until only the capstone remains to flatten it.

:::

## Playback

PTN Ninja enables you to navigate the timeline of a game freely.

::: tip

The Play/Pause button is hidden by default and can be shown via **Settings** under Navigation, Controls.

:::

:::

- Use the Play/Pause button to automatically progress through the game.
- Move backward and forward through the game history using the **Navigation Controls** or <kbd>◀/▶</kbd>.
- **Right-click** the Back or Forward button to move by a **half-step** or use <kbd>Shift</kbd><kbd>◀/▶</kbd>. On a touchscreen, a long press holds the button instead, so use the **Scrub Bar** to move by half-steps.
- **Hold** the Back or Forward button, with a mouse or a finger, or its hotkey, to keep stepping until you let go.
- **Navigation Speed** in **Settings** under Navigation, Controls sets how fast holding Back or Forward steps, and how fast the Play/Pause button plays.

:::

Each move animates as you step through a game. Scroll again before a move has finished and it completes immediately, then the next move animates, so the board keeps up however fast you scroll. To turn animation off, use **Animate Board** in **Settings** under Board, View. **Animation Speed**, just under it, makes every animation slower or faster, from a quarter of the speed to twice it.

To navigate through a game quickly, you can scrub using a **mouse wheel** or the **Scrub Bar**, which is located above the **Navigation Controls** but disabled by default.

:::

- To use the **Scrub Bar**, enable it in **Settings** under Navigation, Controls, then **drag** its handle to quickly move to a different point in the game. It moves through the game without animating. Clicking elsewhere on the bar does nothing, so a stray click can't lose your place.
- Or, use the **scroll wheel** to scrub. You may need to enable it via **Settings** under Navigation, Scrolling.
  - Hold <kbd>Shift</kbd> while scrolling to step half a move at a time.
  - Scrolling can be calibrated in **Settings** under Navigation, Scrolling.

:::

## Flip and Rotate

PTN Ninja allows you to rotate and flip the orientation of the board, which may help reduce visual bias during analysis, or in getting a better view around tall stacks. This does not affect the notation, so the axis labels change accordingly.

If you want to preserve a transformation, you can apply it to the game notation.

:::

- Use the Rotate and Flip button found next to the board (or hotkeys), to change the board orientation.
- **Right-click** the Rotate/Flip button to reset the board orientation.
- Rotate left, right, and 180° with <kbd>[</kbd>, <kbd>]</kbd> , and <kbd>-</kbd> respectively.
- Flip horizontally and vertically with <kbd>;</kbd> and <kbd>Shift</kbd><kbd>;</kbd> respectively.
- Reset or apply the transformation with <kbd>=</kbd> or <kbd>Shift</kbd><kbd>+</kbd> respectively.

:::

## Board Views

The board can be shown in three views. The 2D view is the most analytical, with every square and stack laid out flat. The 2.5D view tilts that flat board. The 3D view shows a realistic board, with solid pieces, light and shadow, in your theme's colors.

:::

- Choose the view with **Board View**, in the 3D section of the **Board Preferences** menu or in **Settings** under Board, 3D.
- Press <kbd>D</kbd>, or the **3D** button in the corner of the board area (between the **Board Preferences** and **Transform Board** buttons), to switch between 2D and the tilted view you used last, 2.5D or 3D.
- If your browser can't draw the 3D view, the 2.5D view is shown instead.

:::

Clicking, tapping, hovering and hotkeys work the same in every view. In 3D, pieces never get in the way of the board: pointing at a square picks that square, even where a tall stack stands in front of it.

### Turning and Zooming

:::

- **Drag** in the space around the board to rotate it, in 2.5D or 3D.
- **Right-click** in the space around the board to reset its rotation, and in 3D its zoom too.
- In 3D, you can also:
  - **Drag** with the **middle mouse button** anywhere, on the board too, to rotate it.
  - Hold <kbd>Ctrl</kbd> (or <kbd>Cmd</kbd> on a Mac) while scrolling, or pinch a trackpad, to zoom.
  - On a touchscreen, put **two fingers** on the board. Pinch or spread them to zoom, and move them together to rotate.
  - **Double-click** in the space around the board to reset the zoom.
  - Or set the zoom with the **Zoom** slider.

:::

### Rotation

**Rotation** sets how the 3D board turns as you drag it:

- **Turntable**, the default, gives you full freedom. Drag sideways to spin the board all the way round, and up or down to look at it from anywhere between straight above and low over the table. The board keeps one size as it turns, so zoom in or out to suit the view.
- **Tilt** keeps the board upright, as if you were sitting at the table: it turns only part of the way to either side, and it is fitted to the space at every angle. Near straight above, it tilts just as the 2.5D view does.

### 3D Settings

These are in **Settings** under Board, 3D, and in the 3D section of the **Board Preferences** menu:

- **Perspective** sets how much depth the 2.5D and 3D boards are drawn with. At 0, the board is drawn orthographic, without perspective.
- **Buried Pieces** sets how the 2.5D and 3D boards draw the pieces buried past the carry limit:
  - **Fade**, the default: see-through, as much as **Buried Piece Opacity** says.
  - **Mini**: small, beside their stack, as the 2D board draws them.
  - **Full Size**: like any other piece.
- **Materials** opens the materials editor (see Materials).
- **Show My Materials** sets which themes show your materials: **Never** (a theme without materials of its own then shows none: every part Painted), **If Theme Has None** (the default: on a theme without materials of its own), or **Always**, over a theme's own too.
- **Disorder** sets how far 3D pieces sit askew, on each other and on the board, as if placed by hand.
- **Quality** sets how finely the 3D view is drawn. Low, Medium and High each fix it at one level:
  - **Low** is the lightest to draw: at your screen's standard sharpness, with less detail in the textures' patterns, and without Sheen or Clearcoat. Glass pieces are drawn see-through.
  - **Medium** is sharper on a high-resolution screen, with more detail in the patterns, relief that stays smooth close up, and Sheen and Clearcoat. Glass pieces show their thickness and reflections.
  - **High** is sharper still, with the most detail in the patterns and finer shadows. What is behind a glass piece bends and blurs through it.
  - **Auto**, the default, chooses one of the three for you, early in each session, by how smoothly pieces move on this device, and then keeps it for the rest of the session. It remembers its choice on this device and starts from it next time, and the setting names it, as in "Auto (Medium)". It doesn't judge the moves made while an engine is analyzing in this tab, and choosing Auto again after a fixed level starts a fresh choice.

### Materials

In the 3D view, each part of the board and pieces is made of a material. **Materials**, in **Settings** under Board, 3D, opens the editor; the board behind it shows each change as you make it. It lists the parts, each with a swatch of its material, the material's name and where it comes from; tap one to edit it (on a narrow screen it opens on a page of its own, and the back arrow or your device's Back returns to the list; on a wide or maximized dialog the list stays on the left):

- **Everything**: every part that has no material of its own.
- **Pieces**: Flats, Flat Edges, Flat Borders, Capstones and Capstone Borders. Flat Edges and Flat Borders use the Flats' material until you give them their own, and Capstone Borders the Capstones'. Walls are flats stood on edge.
- **Board**: the Board itself, and its Light Squares and Dark Squares, which use the Board's; the Rings, which use each square's; and the Unplayed Pieces' tray, which uses the Board's.
- **Frame**: the frame around the board.

Each part says where its material comes from: its **Own material**, another part's ("Uses Flats"), or the **Default**. Changing anything gives a part its own material, starting from what it showed; **Use …** gives it up again, so it takes its material from where it did before.

When the part you are editing has its own material and other parts have their own material exactly like it, a switch, **Also change the other parts using this material**, names them: on (as it is each time the editor opens), every change goes to them all, so a brushed-metal accent stays the same everywhere; off, only this part changes. Parts that take their material from elsewhere (Everything, another part, or the Default) are never among them, and while the players' materials differ, neither are the other player's pieces. When every part ends up the same, they all take Everything's again.

**Border**, under the textures on Everything, Flats and Capstones, sets how those pieces show your theme's piece borders, whatever their texture: **Ring**, the default, round each piece's top and bottom, as the 2D board draws them; **Edge**, along every edge of the piece (Flats and Everything only: a capstone offers Ring and None, and draws Ring where Everything says Edge); or **None**. Walls take the Flats'. With the players apart, each player's pieces have their own. Where a piece's border is None, its border's part (Flat Borders or Capstone Borders) leaves the list; its material is kept, and comes back with the border.

Each material has a **Texture**, chosen from the swatches: Painted (the theme's colour with no pattern, from matte to glossy as its numbers set it), Stone, Wood or Metal, which changes the surface but never its colour (the colours are your theme's). Metal reflects like metal; the others do not. Choosing a texture gives the part that texture's own look, its numbers set for that kind of part (a board's and a piece's can differ), and keeps the part's Border and how its pattern is laid; **Reset to … Defaults** puts the numbers back after you change them, with a Border of Ring and the part's own way of laying its pattern. Every one that applies shows at once: first how the pattern is laid (below), then the pattern, then the surface. Its numbers, each from 0 to 1:

- **Uniqueness**: how much each piece and square differs from the next.
- **Scale**: the size of the texture's pattern: larger toward 1, finer toward 0.
- **Contrast**: how strongly the texture's pattern (its grain, veins or streaks) shows: at 0 the surface is its plain colour (its relief, Bump's, aside), at 1 the pattern is bold. On wood it also sets how much the grain varies the colour itself, as real wood's does.
- **Bump**: how deep the texture's relief is.
- **Cavity** (wood only): darkens the low places of the relief and lightens its high ones, keeping the average colour; it grows with Bump, and does nothing at Bump 0.
- **Roughness**: matte at 1, glossy toward 0.
- **Clearcoat**: a glossy varnish over the surface.
- **Sheen**: a soft, cloth-like glow at grazing angles.

Scale and Contrast show only with a texture, and Uniqueness and Bump need one. Sheen and Clearcoat are not drawn at Low quality.

The board's squares and the frame also say how their pattern is laid, with a texture. On Board, Light Squares and Dark Squares: **Layout**, **One Piece** (one unbroken pattern across the squares, as if cut from one slab), **Each Square** (each square its own piece, all one way) or **Alternating** (each its own, every other square a quarter turn on, like a checkerboard: the default); **Angle**, the way the pattern runs, from 0° (left to right, seen from White's side) round to 165°; **Rings**, how many rings of squares, counted in from the edge, follow the edge instead (Off, 1, 2, 3 or All), their corners running across the corner; and **Ring Angle**, once there are rings, the way a ring square runs from its own edge (0° along it, 90° toward the centre). On the Frame: **Layout**, **Along the Rails** (each rail its own piece, along it: the default) or **One Piece**, with its **Angle**. The frame belongs to the room: turning or flipping the board never changes it.

**Glass**: a part is glass when its theme colour is see-through. Choosing Glass makes the part's colour see-through, and **Opacity** sets how much: these change your theme's colour, so the 2D board shows the change too. Each piece part has a theme colour of its own (Flats the Flat colour, Flat Edges the Wall colour, Capstones the Capstone colour, Flat Borders the Border, Capstone Borders the Capstone Border), so Glass on one leaves the others: where a theme's Wall or Capstone Border follows the Capstone colour or the Border, Glass on Capstones or Flat Borders gives it a colour of its own, as it was (unless the edit goes to Flat Edges or Capstone Borders too, linked: then both become glass). The Board and its squares share a colour, and the editor says which others it changes. Glass on Everything is for the pieces only; give the board and the frame Glass on their own. On a built-in theme, the change is shown until you close the editor: give it a name and **Save** it as a theme of your own to keep it. Choosing another texture makes the colour solid again. **Frost** blurs and whitens what shows through glass; a border takes its piece's frost. On a glass part, **Reset Opacity and Frost** puts those back to half see-through and unfrosted; the part stays Glass. At Low quality, glass pieces are drawn see-through; at Medium they show their thickness and reflections; at High, what is behind them bends and blurs through them.

**Same Materials for Both Players**, on the list under Pieces and on by default, gives both players' pieces the same materials. Turn it off to give each player their own; **Copy Player 1 to Player 2** and **Copy Player 2 to Player 1** copy every piece material from one to the other.

A theme can carry materials of its own, which show instead of yours unless **Show My Materials** is set to **Always**; on a theme without materials of its own, yours show unless it is set to **Never**, and then none do. In the theme list, such a theme names the textures its materials use under its name: the board's first, then the pieces'. The switch at the top of the editor chooses which you edit: **My Materials** or **This Theme's**. It opens on the theme's when they are the ones that show, or when you open it from the theme editor, and on yours otherwise; while it is open the board shows the set you are editing, and a line says so when another set will show once it closes (with **Show My Materials**, which would change that). The theme's materials, and the colours Glass changes (whichever set you are editing: they are the theme's colours), are kept as the theme editor keeps its changes: shown as you make them, and kept only with the editor's **Save** (on a built-in theme, once you name it and **Save** it as a theme of your own). **Cancel**, or any other way of closing the editor, puts them back as saved; a part whose colour goes back is no longer glass. With the theme editor open too, each editor's Save keeps its own changes and its Cancel takes back its own. Your materials are kept as you change them, and Cancel leaves them. **Copy** (or **Share**) gives the set you are viewing, as it is shown, as code; **Import**, at the foot of the list, puts pasted materials code (or the materials of pasted theme code) in its place, as an edit like any other: on the theme's, kept with **Save**.

**Reset**, in the editor, clears the materials you are editing and makes solid again what you made Glass (or less see-through what you changed with Opacity): a built-in theme's colours go back to its own, and a theme of your own's to what they were when you opened the editor (or last saved it), so a part the theme itself makes see-through stays glass. On your materials, when the theme has some, it offers **Reset to the Theme's Materials**, which makes a copy of them yours, to change, and **Reset to Defaults**; on the theme's, **Reset to the Saved Materials** (the theme's as it is saved; off while nothing differs from them, as **Save** is), **Reset to My Materials** and **Reset to No Materials**.

## Sound

Pieces make a sound when they land. Choose when in **Piece Sounds**, in the Sound section of the **Board Preferences** menu or in **Settings** under Board, Sound:

- **Every Move**: whenever a move is made on the board or added to the game, including each piece set down as you spread a stack, and the pieces landing back on their square when you call a stack move back. Stepping through a game is silent.
- **Live Games**: only for new moves in a live PlayTak game.
- **Off**: no sound.

The volume is set there too.

Painted pieces land with a softer clack. In every view, pieces sound like their material, and glass ones with a brighter clack.

# PTN

[PTN](https://ustak.org/portable-tak-notation/) is the notation that describes the moves of the game. PTN Ninja reads and writes information using this notation.

::: tip

You can insert moves with <kbd>Ctrl</kbd><kbd>V</kbd> after copying partial PTN.

:::

:::

- To toggle display of the full PTN, use the leftmost button in the header toolbar, or press <kbd>Q</kbd>.
- **Click** an unselected ply to navigate to it.
- **Click** a selected ply to do or undo it.

:::

Though the UI should provide for most of your PTN editing needs, PTN Ninja also offers an interactive PTN notation editor.

:::

- To edit the game's notation, **click** the 'edit' button in the PTN panel's header toolbar, or press <kbd>Shift</kbd><kbd>E</kbd>.
  - To edit header tags, **click** the menu button in the lower-left corner and select "Show Header Tags."

:::

## Branches

PTN Ninja records multiple lines of play, called "branches." The PTN panel offers three display modes:

- **Current Branch** — Shows only the current line of play (default).
- **Inline Branches** — Shows all branches inline, with collapsible branch points.
- **All Branches** — Shows all branches in a tree structure with indentation.

::: tip

You can perform several actions on branches by **right-clicking** the branch name wherever it appears.

:::

:::

- To change the branch display mode, **click** the leftmost button in the PTN panel's header toolbar.
  - To toggle quickly between showing and hiding branches, **right-click** this button.
- **Click** the 'branch' menu in the bottom toolbar, or press <kbd>B</kbd>, to see the list of all branches.
  - This button is highlighted when not on the main branch.
- Use <kbd>▲/▼</kbd> to navigate between branches.
  - When the branch menu (<kbd>B</kbd>) is open, <kbd>▲/▼</kbd> navigates between all branches.
  - When the branch menu is closed, <kbd>▲/▼</kbd> will not allow jumps between unrelated branches.
  - <kbd>Shift</kbd><kbd>▲/▼</kbd> jumps to the first or last branch within related branches.
  - <kbd>Ctrl</kbd><kbd>▲</kbd> jumps to the main branch.
  - In "Inline Branches" mode, <kbd>▲</kbd> can also be used to collapse the current branch at its parent ply.
- **Right-click** a branch or use the menu button to **promote**, **rename**, or **delete** it.

:::

## Trimming

PTN Ninja provides a few automated tools for removing irrelevant information:

:::

- **Trim Branches** deletes all plies outside the currently selected line of play.
- **Trim to Current Ply** deletes all plies leading to the current board state.
- **Trim to Current Board** deletes all plies, preserving the board state.

:::

## TPS Mode

[Tak Positional System (TPS)](https://ustak.org/tak-positional-system-tps/) is a notation used to describe Tak board states.

TPS Mode enables you to create any board state directly. To enter TPS Mode, **click** the 'edit' icon in the TPS field of the New Game or Edit Game dialogs.

::: info Note

TPS edit mode is available only for games with no plies.

:::

:::

- Select a piece type and color from the piece selector or unplayed pieces, then **click** a square to place a piece.
- **Right-click** a square to remove a piece. The color and type of that piece will be selected.
- Remember to select the next player's color before committing your changes.

:::

## Notes

One feature of PTN is support for comments. PTN Ninja provides a chat-like interface for creating, editing, and viewing these comments or notes.

::: tip

**Right-click** the right-most button in the header toolbar to toggle note notifications.

:::

:::

- To toggle display of Notes, use the rightmost button in the header toolbar, or press <kbd>W</kbd> and select the "Saved" tab.
- Focus the text input, enter your comments, then press <kbd>Shift</kbd><kbd>Enter</kbd> to save the text.
- Press <kbd>Esc</kbd> to defocus the text input.
- In the Saved Results section, **click** the delete icon in the Notes section header to remove only user notes for the current position. Analysis notes are preserved.

:::

Notes support Markdown formatting. While typing in the note input, the following shortcuts wrap your selection (or insert empty markers at the cursor):

:::

- <kbd>Ctrl</kbd><kbd>B</kbd> — **bold**
- <kbd>Ctrl</kbd><kbd>I</kbd> — _italic_
- <kbd>Ctrl</kbd><kbd>U</kbd> — underline
- <kbd>Ctrl</kbd><kbd>E</kbd> — `code`
- <kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>X</kbd> — ~~strikethrough~~
- Pasting a URL while text is selected wraps the selection as a link.

:::

# Analysis

Thanks to the [Tak Community](https://discord.gg/2xEt42X), PTN Ninja now offers several analysis features, including **engine analysis** and an **opening explorer**.

:::

To quickly switch between Notes and Analysis, press <kbd>Shift</kbd><kbd>W</kbd>.

:::

## Engine Analysis

PTN Ninja offers three built-in engines: **Tiltak (wasm)** and **syntaks (wasm)** for general positional evaluation, and the **Tinuë Solver (wasm)** for forced-road (Tinuë) search. It also supports connecting to any engine that uses **TEI** via websockets, using a bridge like [websocketd](http://websocketd.com/). Due to the inherent differences in these engines and how they interact with PTN Ninja, they offer different advantages:

- [Tiltak (wasm)](https://github.com/MortenLohne/tiltak-wasm)
  - by [Morten Lohne](https://github.com/MortenLohne)
  - runs on this device
  - built into PTN Ninja
- [syntaks (wasm)](https://github.com/Ciekce/syntaks)
  - by [Ciekce](https://github.com/Ciekce) and chef
  - runs on this device
  - built into PTN Ninja
  - multi-threaded; set "Threads" in its settings to use more of your device
  - supports the Double Black Stack opening
  - a large download (about 28 MB, 15 MB compressed), so it isn't loaded until you add it
  - needs threads, so it isn't offered where the page can't be isolated for them, such as in an embedded board or an old browser
- [Tinuë Solver (wasm)](https://github.com/gruppler/syntaks/tree/tinue-solver)
  - runs on this device
  - built into PTN Ninja
  - dedicated Tinuë solver
  - built on [syntaks](https://github.com/Ciekce/syntaks) by [Ciekce](https://github.com/Ciekce)
- [TEI](https://github.com/MortenLohne/racetrack?tab=readme-ov-file#tei)
  - can run on any network-accessible device
  - can take full advantage of hardware
  - facilitates engine development

::: info Note

Tiltak and the Tinuë Solver are activated by default. They can be removed from the active engines list at any time (like any other engine) and re-added via "Add Engine." syntaks isn't activated by default; add it via "Add Engine" when you want it.

:::

### Connecting a TEI Engine

To use a TEI engine with PTN Ninja, you'll need [websocketd](http://websocketd.com/) to bridge the engine's standard I/O to WebSocket.

:::

1. Install [websocketd](http://websocketd.com/).
2. Run your engine via websocketd:
   `websocketd --port=7731 ./path/to/your/engine`

   To allow connections from other devices, add `--address=0.0.0.0`.

3. In PTN Ninja, select the TEI engine and click the cog icon to show its settings.
4. Under address, enter `127.0.0.1` if connecting from the same device, or the IP address of the device running the engine if connecting from another device on the same network.
5. Set the port to match the port used in step 2.
6. Make sure SSL is disabled.
7. Click Connect.

:::

::: info Note

You can run multiple engines on the same device by giving each engine a different port.

A TEI connection can be saved as a custom engine. This enables quick switching between different connection settings and allows you to specify supported size/komi, search limit types and ranges, and preset engine-specific options.

:::

::: info Note

If you want to access your engine(s) from outside your network, here are a few approaches to consider:

- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) publishes the engine at a hostname on a domain you've added to Cloudflare. Run `cloudflared` alongside your engine and point the tunnel at its local port. Nothing needs to be exposed to the internet.
- [Tailscale](https://tailscale.com/) keeps the engine private to your own devices. Join the engine's machine to your tailnet, enable HTTPS certificates, then run `tailscale serve --bg 7731` to serve that port at your machine's `ts.net` name.
- [Nginx Proxy Manager](https://nginxproxymanager.com/) runs a reverse proxy on your own hardware, giving each engine its own subdomain of a personal domain. Add a separate proxy host for each engine, using the engine's name as the subdomain, your machine's local IP address as the forward hostname, and the port that engine listens on as the forward port. Request a certificate for each host, and be sure to enable **Websockets Support**; it is off by default, and the connection will fail without it.
  - Unless your ISP gives you a static IP address, you'll also want **dynamic DNS** to keep your domain pointed at your home network as that address changes. Many registrars (Namecheap, for example) and routers can update the record automatically.

Once you have completed one of these approaches, use the hostname it gives you as the address, clear the port (leave it blank), and enable SSL.

:::

::: warning Troubleshooting

If the connection fails, check the browser console for error messages. Chrome may have stricter security requirements than Firefox for WebSocket connections.

:::

### TEI Engine Options

Once connected, any options reported by a TEI engine are listed in its settings. Change them, then **click** "Apply Options" to send them to the engine.

:::

- **Click** the menu icon beside an option and select "Reset" to restore the engine's default value.
- For a saved custom engine, select "Save as Preset" to always use the current value. The option is then applied automatically on every connection, and its field is hidden from the engine's settings. Once every option is preset, the engine initializes as soon as it connects.
- To show a preset option again, open the engine's menu, select "Edit," and toggle the option off under "Preset Engine Options."
- The `DoubleBlackStack` and `NoEdge` options aren't listed: they're set automatically from the opening of the game you have open.

:::

### Using Engine Analysis

You can add multiple engines to analyze positions in parallel. Each engine runs independently, allowing you to compare suggestions from different engines simultaneously.

:::

- **Click** the "Add Engine" button in the Analysis panel to add another engine.
- Use the engine selector dropdown to choose which engine to add.
- Engines can be reordered from each engine's menu, either one step at a time with "Move Up"/"Move Down" or straight to either end with "Move to Top"/"Move to Bottom."
- Or reorder, show, and hide engines by **dragging** them in **Settings** under Analysis, Engines.
- To remove an engine, **click** the menu icon and select "Remove."
- Press <kbd>V</kbd> to toggle analysis visualizations.
- Press <kbd>Shift</kbd><kbd>V</kbd> to toggle all analysis visuals together: the board visualizations, evaluation bars, and evaluation marks.
- If an engine runs into a problem, its section says what went wrong until it works again. **Click** the copy button beside the message to copy the error as the engine reported it, for a bug report, or the close button to dismiss it.
- **Hover** over a ply within a PV to preview the resulting board position as a thumbnail. If the ply has a continuation, a navigation control appears beneath the thumbnail showing the current move.
- While previewing, step the thumbnail through the continuation one ply at a time using the **back/forward buttons** in the preview, or the **scroll wheel** over the ply (when scroll navigation is enabled). The preview is cumulative, showing the position after each successive ply of the PV.
- On a touchscreen, **long-press** a ply to show the preview, and **drag horizontally** across a ply within a PV to step through its continuation.
- **Click** a ply within a PV to insert and navigate to that ply.
- **Click** the row containing the PV to insert the entire PV and navigate to the first ply of the PV.

:::

::: info Note

PV plies that are displayed with an outline match the previous position's PV.

PV plies that are displayed as solid match what was actually played in the current branch.

:::

The **Suggestion Bar** (below the board) displays suggestions from one source at a time. When multiple engines or saved results are available, a source selector appears.

:::

- To show or hide the suggestions, **click** the expand/collapse button in the bottom-right, press <kbd>A</kbd>, or use **Suggestion Bar** in the board menu or **Settings** (Analysis, On the Board). The source selector stays visible.
- **Click** the source selector icon to choose which suggestions to display.
- Use the **scroll wheel** over the source selector to quickly cycle through sources.
- **Click** the up/down arrows or **scroll wheel** over the suggestion list to navigate between multiple suggestions from the same engine.
- **Right-click** the source selector icon to toggle all analysis visuals together (board visualizations, evaluation bars, and evaluation marks).
- When the board is wide enough, inline analysis buttons (Analyze Position, Analyze Branch, Analyze Game, Save, Delete) appear above the toolbar.

:::

### Managing Results

Engine analysis results can be saved to the game's PTN as notes, or cleared when no longer needed.

:::

- To save results to notes, use the menu in each engine's section.
  - "Save Current Position" saves only the current position's results generated by the engine.
  - "Save All" saves all analyzed positions generated by the engine.
- To clear an engine's unsaved results, use the menu to select "Clear Results" or "Clear Current Position."
- Saved results appear in the "Saved" panel and can be deleted individually or in bulk.
  - **Click** the delete icon in the Saved Results header to delete all saved results or just the current position's results.
  - **Click** the menu icon on an individual saved result to delete it.
- Saving an engine's results for a position it already has saved results for puts the better result first. A forced win or loss replaces other analysis of the same move, however deep that was searched, and only a shorter one replaces it.

The Saved Results settings include options for managing results:

- "Suggestions to Save per Engine" limits how many suggestions are saved per position for each engine.
- "Auto-save" automatically saves the results for each position as it is analyzed, in interactive mode and when a search completes.

The Engine Analysis settings include:

- "Engine Evaluation Marks" toggles the display of dynamic evaluation marks on moves.
- "Evaluation Mark Thresholds" configures the score-loss thresholds (in percentage points of advantage) for Brilliant (`!!`), Good (`!`), Bad (`?`), and Blunder (`??`).

:::

Analyzing a whole game or branch interacts with saving in a few specific ways:

:::

- Positions the engine has already analyzed are skipped.
- Results are written to the PTN automatically when "Auto-save" is enabled. When it is disabled, save them yourself from the engine menu.
- What gets written is the evaluation score and the PV ("principal variation"), plus evaluation marks if those are enabled.
- How much gets written is capped in two ways in the Saved Results settings section: by the number of suggestions, and the number of plies per suggestion.
- Search info (engine name, depth, nodes, search time) is saved by default, but this can be disabled to reduce PTN file size if necessary.

:::

### Evaluation Scores and Marks

The evaluation score is displayed as a colored bar denoting which player is evaluated to have the better position. It appears in the PTN panel and on the board behind the unplayed pieces.

Evaluation marks summarize how good a move was, judged by how far the evaluation moved between the ply and its previous position.

:::

- `!!` Brilliant and `!` Good denote exceptional moves.
- `?` Bad and `??` Blunder denote mistakes.
- The score-loss thresholds for each are set under "Evaluation Mark Thresholds" in each engine's settings, via the "Edit" menu option.

:::

### Marking Plies by Hand

The PTN panel's toolbar writes marks directly onto the current ply in the PTN. These buttons need no engine and work regardless of which analysis tab is selected.

:::

- The `?` and `!` buttons toggle evaluation marks. **Left-click** for the single mark, **right-click** for the double.
- The Tak/Tinuë button toggles `'` (Tak) with **left-click** or <kbd>'</kbd>, and `"` (Tinuë) with **right-click** or <kbd>Shift</kbd><kbd>"</kbd>.
- **Auto-Mark Tak**, at the left of the group, marks all existing tak threats and keeps marking new ones as moves are played.

:::

### Marks from Engine Analysis

Engines produce evaluation marks of their own, which are kept separately from the ones you place by hand.

:::

- On the Engines tab, the mark is computed on-the-fly from unsaved results, so it moves when you change the thresholds.
- On the Saved tab, the mark is read from the saved analysis note, appearing as it was when the results were saved.
- Saving results does **not** write a mark onto the ply. The mark is stored inside the analysis note along with the score and PV and travels with that note.

:::

::: info Note

While "Engine Evaluation Marks" is enabled, an available analysis mark is displayed **in place of** the ply's own `?` or `!`. Your manual mark is not overwritten; turn the setting off to see it again. Tak and Tinuë marks always show either way.

:::

### Evaluation Graph

The **Evaluation Graph** plots the evaluations along the current branch as a single image, giving you the shape of the whole game at a glance.

:::

- Find it in the **Share** menu, under "Generate" > "Evaluation Graph."
- The graph covers the branch you are currently on, one slot per ply, and grows wider with longer games.
- Save or share the image the way you would any other: **right-click** it, or **long-press** on a touchscreen.
- **Click** anywhere outside the image to dismiss it.

:::

::: info Note

The graph is drawn from whatever evaluations the game already has (saved analysis notes and results from the active engine) so analyze the game or load a game with saved analysis before expecting a full curve. Plies with no evaluation leave a gap.

Where an engine reported win/draw/loss probabilities, the graph uses those in preference to the raw score, matching the evaluation bars in the PTN panel.

:::

### Tinuë Search

The **Tinuë Solver (wasm)** is dedicated to finding Tinuë. It runs alongside other engines and uses the same Analyze Position/Branch/Game controls.

:::

- Set "Depth" in the engine settings to cap per-position search depth (odd values ≥ 3). The default finds most Tinuës; lowering it trades finding the longer ones for speed.
- Set "Nodes" to cap the search per position. When a position exceeds the cap, the search is abandoned and the sweep moves on. Raising it resolves more positions, with diminishing returns.
- "Analyze Game" and "Analyze Branch" iterate **backwards** from the end of the game, auto-following the board to each position. Full-game analysis covers the main branch first, then sub-branches.
- Enable **Auto-Mark Tinuë** in the engine settings (cog icon) to have the engine write `"` marks into the PTN as it proves Tinuës.
- "Analyze Position" and interactive mode show the first winning move as soon as it is found, then check every other first move and add each one that wins just as quickly. The move that was played is checked first. Analyze Position stops at the Nodes limit, so on a hard position the list may be incomplete; interactive mode carries on for as long as you stay on the position.
- Enable **Find Non-Tak Tinuës** in the engine settings to search every move where the tak-chain search finds nothing. It is much slower, and non-tak Tinuës are rare.

:::

::: info Search scope

Every search starts with only the moves that make a road threat. This "**tak-chain**" search is fast enough to be useful, and most Tinuës fit this profile (unbroken chains of road threats).

A Tinuë deeper than the Depth limit can still be found. Where "Analyze Position" finds nothing within the limits, or the Nodes limit cuts a search short during "Analyze Game" or "Analyze Branch", a second search follows the forcing lines to whatever depth they run, within the Nodes limit. It proves that a Tinuë exists and shows a winning line with a score such as **R≤8** (a road in at most 8 moves), then looks for shorter ones the same way for as long as the Nodes limit allows.

With **Find Non-Tak Tinuës** on, a tak-chain search that completes without finding anything is followed by a search of every legal move. That search first proves whether a Tinuë exists at all, within the Nodes limit, and shows its line the same way. It then looks for shorter wins until none is left, each replacing the last, and the result becomes exact. The Depth limit doesn't apply to these searches; the Nodes limit applies to each. A tak-chain Tinuë found by "Analyze Position" or interactive mode is also checked for a shorter win over every move, since a quiet move in the middle of a line can save moves that a chain of threats cannot. Each shorter one replaces the last, and the result is marked exact once none shorter is left.

**Interactive mode** ignores the limits: it proves or rules out a tak-chain Tinuë for the side to move at any depth, finds its shortest line, then checks whether that side is lost, for as long as you stay on the position. With Find Non-Tak Tinuës on, its tak-chain search stops at the limits so that the search of every move can begin, even where the Nodes limit cut it short, and that search then runs without them.

:::

When a search proves no Tinuë, it produces no suggestions, so the verdict is shown in place of the results:

:::

- **"No tak-chain tinuë"**: nothing found among road threats. A non-tak Tinuë may still exist; Find Non-Tak Tinuës will look for one.
- **"No tinuë"**: every move was searched, with Find Non-Tak Tinuës on, and nothing was found.
- **"Search incomplete"**: the node limit was reached before the position could be resolved. Raise the limit to search further.
- **"Lost position"**: the side to move has no forced win because the _opponent_ does. Rather than report "no Tinuë", the engine searches every reply and lists the three defenses that hold out longest, each with the line that beats it and each beaten by a different move. "Analyze Position" and interactive mode check this on any position, within the Depth and Nodes limits; "Analyze Game" and "Analyze Branch" check it only where the position before was a Tinuë, or where there is no position before.

:::

### Finding the Tinuë Origin

Once a Tinuë is proven, the engine can trace it back to the point where the win first became forced.

:::

- **Click** "Find origin" beneath the engine's results. The search runs without moving the board from the current position.
- The origin appears as a move chip in its place; **click** it to navigate there.
- The origin is named by the move that means something: the attacker's move when they took the win, or the defender's blunder that handed it over.
- **"Origin (at least)"** means a position along the way exceeded the node limit, so the true origin may be earlier than the one shown.

:::

### Interactive Analysis Lock

When using engine analysis in interactive mode, you can "lock" the analysis engine to a specific board position, or to the latest position of an ongoing game. This prevents the engine from following your navigation through the game, allowing you to analyze a particular position in depth while exploring other parts of the game.

:::

- To lock the analysis to the current position, **click** the lock icon that appears in the Bot Suggestions panel when interactive mode is active.
- To unlock and return to following your navigation, **click** the lock icon again.
- When locked, the engine displays the locked ply information instead of the next played ply, but the displayed results continue to follow your navigation.
- If the locked position is the last move of its line (the main line or a branch), analysis follows that line as new moves are added to it, in any game.
- A lock that follows a line treats the engine's limits as minimums. Each position is searched until it reaches its node limit, or at least 85% of its time limit (some engines stop a timed search slightly early), before analysis moves on, and moves played sooner are queued and analyzed in order. The lock's tooltip shows how many moves are waiting. Unlock to stop this.

:::

::: info Note

The lock is automatically cleared when you switch to a different game to prevent analyzing a position from the wrong game. Interactive analysis is also stopped before switching games.

:::

### Analyzing Live Games

To catch up on an ongoing PlayTak game, for example after a disconnect or a crash, use **Analyze Branch** or **Analyze Game** with an interactive engine:

- Positions that already have saved results from the same engine, searched to its node limit or at least 85% of its time limit, are skipped. There's no need to switch to saved results first.
- When the sweep reaches the latest move, it switches to interactive analysis locked on that move, and keeps following the game as described above.

If no new moves have been played since you last analyzed, you can also go to the latest move and lock interactive analysis directly.

## Opening Explorer

The **opening explorer** enables you to see the outcomes of [PlayTak games](https://www.playtak.com/games) according to their opening moves. The database is updated daily and accommodates all transpositions of the position. The Top Games section lists the games with highest-rated players that included the current position.

Games that begin with the **Double Black Stack** opening have statistics of their own, on 5x5 and 6x6 boards. The explorer follows the opening of the game you have open, so there is nothing to select.

:::

- To change the **opening explorer**'s database preferences, **click** the 'cog' icon in the Common Openings section.
  - "Include Bot Games" counts games against PlayTak's bots, which are left out otherwise. The list of bots is kept up to date with PlayTak's.
- **Click** a game in the Top Games section to open that game and navigate to the current position.
- If the opening database can't be reached, the panel says so. **Click** Retry to try again.
- To stop looking up positions in the opening database, hide the Analysis panel, or collapse both the Common Openings and Top Games sections.

:::

# Themes

PTN Ninja offers a variety of built-in themes, but you can also create your own. You can select and edit themes using the Theme Selector found in both the **Board Preferences** menu and **Settings** under Board, Theme, or directly from the theme editor.

:::

- Access the theme editor directly using <kbd>Shift</kbd><kbd>T</kbd>.
- Themes can be exported as JSON text, enabling you to share your theme with others.
- With the Pieces section set to **Custom**, each player's piece colours are Road, Flat, Wall, Capstone, Border and Capstone Border. Walls take the Wall colour (in 3D, so do the narrow edges of flats and walls), and capstones the Capstone colour with the Capstone Border round them. Until you give it a colour of its own, the Wall follows the Capstone colour and the Capstone Border follows the Border, and their fields show a link; a see-through Capstone colour makes a following Wall see-through too. The link button beside a Wall or Capstone Border of its own makes it follow again.
- A theme of your own can carry 3D materials, which go with it in its code when you share it. Edit them in the materials editor under **This Theme's** (its button is in the theme editor's header); **Use My Materials** there gives the theme a copy of yours, and **Remove Materials** takes them away. **Show My Materials**, in Settings, decides which show. Glass is the theme's colours either way.
- **Import Theme**, in **Settings** under Board, Theme, loads a theme from JSON text on your clipboard without opening the theme editor. If the clipboard can't be read, a box opens to paste the text into. For a custom theme, **Copy Theme** beside it copies the current theme's text.

:::

## Color Picker

**Click** the round swatch beside any color in the theme editor to pick it by lightness, chroma and hue.

:::

- **The big square** shows every version of the current hue. Drag up for lighter, down for darker, right for more vivid, left for greyer. Colors a screen can't show are darkened.
- **The rainbow slider** changes the hue.
- **The checkered slider** changes how transparent the color is.
- **L, C, H, A** are the same four values as numbers: lightness, chroma, hue and opacity.
- **The hex box** accepts a color code typed or pasted in.
- **Harmony** shows the colors of the Color Harmony, or of its section's Harmony, the same ones its menu shows. **Click** one to use it. For a color with a hue of its own, a smaller row below keeps its lightness and vividness and turns it to each of the harmony's hues.
- **The small squares** are the theme's other colors. **Click** one to copy it.
- The arrow in the title puts the color back to what it was when the theme editor opened.

:::

## Automatic and Custom

**Colors**, the theme editor's first section of colors, has the five the rest follow. Each section after it (Interface, Pieces, Board, Rings and PTN) is **Automatic** or **Custom**, chosen by the buttons beside its name.

:::

- **Automatic** hides the section's colors and works each one out from the theme's colors.
- **Custom** shows every color of the section. Each stays automatic until you set it; the arrow beside a color you've set returns it to automatic.
- A section opens as Custom if the theme sets any of its colors.
- Choosing Automatic for a section with colors you've set asks first, then returns them all to automatic.

:::

## Color Harmony

**Color Harmony**, at the top of the theme editor's colors, chooses how the theme's colors relate to one of them: Primary, unless you choose another. Automatic colors (the ones you haven't set yourself) shift toward the harmony's hues, so the whole theme looks like it belongs together.

:::

- **Based On**, shown while a harmony is chosen, picks that color from the five above: Primary, Background, UI, Player 1 or Player 2. The harmonies of every section turn on it too.
- **Monochromatic**: the base color's own hue.
- **Analogous**: its neighbors on the color wheel.
- **Complementary**: its opposite.
- **Split Complementary**: the two hues beside its opposite.
- **Triadic**: three hues evenly spaced.
- **Tetradic**: four hues evenly spaced.
- **None** (the clear button) leaves colors as they are.
- Colors you have set stay as you set them.
- Each section has a **Harmony** of its own. Choose one to use it for that section's automatic colors in place of the theme's. With none chosen, a section follows the theme's harmony, and shows "Same as theme".
- Rings are the exception: the theme's harmony leaves them as they are, and only the Rings section's own harmony tints them, each ring taking its hues in turn.

:::

## PTN Colors

The colors of move notation (counts, pieces, drops and results) are picked automatically so they read well on each player's color and on the panel. Choose **Custom** in the PTN section to set any of them yourself.

**Text Shadow**, under the sample, sets how far the glow around the squares of moves not yet played spreads, so they read on any panel; at 0% there is none.
