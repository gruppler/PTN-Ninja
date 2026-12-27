# This App

PTN Ninja is an editor and viewer for [Portable Tak Notation (PTN)](https://ustak.org/portable-tak-notation/). It began as a way to transcribe live games, and has grown into a full analysis tool for the game [Tak](https://ustak.org/play-beautiful-game-tak/).

- It's a [progressive web app](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/What_is_a_progressive_web_app): you can install it on your device like a native app, and it loads faster that way.
- It works well out of the box on phones and touch screens, and comes loaded with options and hotkeys for when you want them.

:::

- Press <kbd>P</kbd> or <kbd>Ctrl</kbd><kbd>,</kbd> to open **Settings** from the main menu.
- Press <kbd>Ctrl</kbd><kbd>/</kbd> to see a searchable list of hotkeys.
- Press <kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>?</kbd> to open this page. Type in its search field to show only the sections that match, with the matches highlighted.
- **Click** the **Contents** button in Help's header to open this page's table of contents, which marks the section you're reading. Maximized on a wide screen, Help shows the contents beside the text instead, and the button hides them.
- Turn **UI Hints** on or off in **Settings** under General.
- With a mouse or pen, move a dialog out of the way by **dragging** its header. It opens in the center again next time.
- **Click** the maximize button, in most dialogs' headers, to fill the screen's height with it, or to restore it. Restored, it goes back to where you'd moved it. Each dialog remembers whether it's maximized.

:::

## Settings

**Settings** holds the app's options, grouped into categories and sections. Search finds a setting by its name, its section, or a related word.

:::

- **Right-click** a settings button, such as the **Board Preferences** button in the corner of the board area, to open its section in **Settings**.
- A setting that depends on another one is shown disabled until the other one is turned on. Where the reason isn't plain, a hint gives it.

:::

### Backing Up Settings

Save your settings to a file, then load them on another device or after clearing your browser's data. **Export** and **Import** are at the bottom of the **Settings** dialog.

- **Export** saves your settings, your custom themes, each engine's settings and evaluation mark thresholds, and your saved TEI engines. Your games aren't included.
- **Import** replaces your settings with the file's, then reloads the app. A setting the file doesn't list goes back to its default.
- Some settings depend on the device more than on you. If you've already changed these on the device you import to, your choices there are kept:
  - Scroll navigation, scroll sensitivity, and haptic navigation controls
  - The layout: which panels and controls are shown, and the vertical layout
  - Whether the board is shown in 3D. Its other 3D settings, such as Perspective and Buried Pieces, come with the file, but how the board is tilted, turned and zoomed doesn't.
- The 3D view's Quality isn't in a backup: each device keeps its own.
- A file saved by one version of PTN Ninja can be imported by later versions.

## Games

PTN Ninja keeps your games in a database on your device, so you can switch between them with the **Game Selector**. A game you load stays there until you close it in the Game Selector.

You can load games (or moves) from your clipboard, files, PTN Ninja links, or PlayTak game IDs. To load from your clipboard, first copy one of these:

- TPS
- PTN (a full game, or partial moves)
- A PTN Ninja link
- A [PlayTak game ID](https://www.playtak.com/games)
- JSON copied from [TakBot's](https://github.com/humanat/takbot) `/info` command

::: tip

Press <kbd>E</kbd> to edit the game's metadata directly.

:::

### Openings

A game's **Opening**, set when you create or edit it, decides how its first moves are played:

- **Swap**: each player's first move places one of the opponent's flats.
- **No-Edge Swap**: the same, but the first player can't place that flat on an edge of the board. The second player can place anywhere.
- **Double Black Stack**: the first player places two of the opponent's flats as one stack.
- **No Swap**: players place their own pieces from the start.

:::

- **Load a game**: press <kbd>L</kbd>, or **click** the **+** button in the lower-right corner, to open the Load Game dialog.
  - To load one or more games from files, press <kbd>Ctrl</kbd><kbd>O</kbd>.
  - To load a game or branch from your clipboard, press <kbd>Ctrl</kbd><kbd>V</kbd> after copying any of the things listed above.
- **Create a game**: press <kbd>N</kbd>, or **click** the **+** button in the lower-right corner, then select the New Game tab.
  - Or **drag** one or more **.ptn** or **.txt** files into the window.
- **Switch games** with the Game Selector in the top toolbar, or with hotkeys:
  - Press <kbd>Alt</kbd><kbd>\\</kbd>, or **right-click** the **+** button in the lower-right corner, to switch to the previous game.
  - Press <kbd>/</kbd> to search your games.
  - **Click** the game count to close or download several games at once.

:::

::: info Note

Opening a game from a URL with the same name as a game you already have open replaces that game.

- To open it under a unique name instead (with a number added), choose **Rename** for **Duplicate Game Names from URL**, in **Settings** under General. It applies to games opened from files too.
- **Replacing a game keeps the old game's undo history, so you can undo the replacement at any time.**

:::

## PlayTak Games

Load games straight from [PlayTak](https://www.playtak.com/games), finished or still in progress. A game in progress is followed live: moves appear as they're played, and the clocks are recorded in PTN comments each turn.

:::

- Open the Load Game dialog with <kbd>L</kbd>, then choose **PlayTak Game** to browse.
  - The **Ongoing** tab lists games in progress.
  - The **Recent** tab lists finished games, and can be filtered by player name and game type.
- **Click** a game to select it, then **click** OK to load it.
- Already know the game's number? Type or paste it into the Game ID field at the top of the dialog instead.
- Or copy a PlayTak game ID, press <kbd>Ctrl</kbd><kbd>V</kbd>, then <kbd>Enter</kbd> to load it.

:::

While a followed game is in progress, the Game Selector shows the PlayTak icon, highlighted while the connection is live.

:::

- While you're at the latest position, the board follows the game as moves arrive.
- Scrub back to look at an earlier position, and incoming moves are still added, but your place is kept. Go to the end again to resume following.
- Each player's remaining time is recorded as the game goes, so scrubbing back shows the clocks as they stood then. The live clock shows only at the latest position.
- When the game ends, the result is written into the PTN and the connection closes.
- If the connection drops, **click** the PlayTak icon in the Game Selector to reconnect.

:::

While a game is live, your own moves are kept apart from the moves played:

:::

- Your own moves are shown faded, in every branch.
- Changing the piece just played starts a branch of your own instead of rewriting the played move.
- The **Parent Main Branch** button lights up whenever you're off the main line, and takes you back to the latest move played.

:::

::: info Note

A followed game is an ordinary game in every other way: you can annotate it, analyze it with an engine, and branch from it while it's still being played. The moves PlayTak has sent are protected from editing, so your branches never conflict with what arrives next.

:::

# The Board

The board is where you play moves, step through games, and draw on positions.

- It's a flat 2D picture of the 3D game, and can also be shown tilted or in 3D (see **Board Views**).
- To fit large stacks, the 2D board shows the pieces beyond the carry limit in a small stack to the right of the movable stack. Only the top 10 of these are shown, should a stack grow into a tower.
- The 2.5D and 3D views draw those pieces as the **Buried Pieces** setting says.

The round buttons in the corner of the board area are, in order:

| Button                | What it does                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Fullscreen**        | Fills the screen with the app (<kbd>Shift</kbd><kbd>F</kbd>).                                                            |
| **Board Preferences** | Opens the board's settings menu. Right-click for **Settings**.                                                           |
| **3D**                | Switches between 2D and the tilted view you used last (<kbd>D</kbd>). Right-click for the other tilted view, 2.5D or 3D. |
| **Transform Board**   | Rotates or flips the board. Right-click to reset.                                                                        |
| **Annotate**          | Draws highlights and arrows on the board (<kbd>H</kbd>, <kbd>A</kbd>). Right-click for the other mode.                   |

## Place a Piece

Place a piece by clicking the board, or by choosing an unplayed piece first.

::: tip

To **right-click** on a touch screen, try **long-pressing**.

:::

:::

- **Click** a square to place a flat.
  - **Click** the square again to cycle the piece type.
  - Or **right-click** the square to cycle in the reverse order.
- Or **click** an unplayed piece to select it.
  - **Click** the selected piece to make it a wall, or a flat again.
  - Or **right-click** any unplayed flat to select it as a wall, or make it a flat again.
  - **Click** another unplayed piece to drop the selected piece.

:::

The last move is highlighted on the board, in two ways that are both on by default:

- **Highlight Squares** highlights the squares it touched.
- **Highlight Pieces** outlines the pieces it moved.

Turn on either, both or neither in the **Board Preferences** menu, or in **Settings** under Board, On the Board.

## Move Pieces

Moving a piece or a stack takes a few clicks:

:::

- **Click** a square to pick up the whole stack.
  - Or **right-click** a square to pick up pieces from the **top** of the stack.
- Then **click** further squares to drop pieces.
  - Or **right-click** a square to pick up dropped pieces, or drop the rest of the stack if there are none.
- To cancel the move, press <kbd>Esc</kbd>. Once the stack has left its first square, **clicking** that square cancels it too.

:::

With a keyboard and mouse, you can move stacks faster:

:::

- Press <kbd>Enter</kbd> while hovering a square to pick up or drop as many pieces as possible.
- Press <kbd>1</kbd>–<kbd>8</kbd> to pick up or drop that many pieces.
- Press <kbd>\`</kbd> to pick up or drop just enough pieces that your own stays on top.
- Once you've set a direction, by hovering an adjacent square and dropping pieces there, the hotkeys drop pieces in the next squares along it, wherever the mouse is.
- If the next square holds a wall, pieces are dropped into the current square instead, until only the capstone is left to flatten it.

:::

## Playback

Step, play or scrub through a game's timeline freely.

:::

- Use the Play/Pause button to play through the game.
- Move backward and forward with the **Navigation Controls** or <kbd>◀</kbd>/<kbd>▶</kbd>.
- **Right-click** the Back or Forward button, or press <kbd>Shift</kbd><kbd>◀</kbd>/<kbd>▶</kbd>, to move by a **half-step**. On a touch screen, a long press holds the button instead, so use the **Scrub Bar** for half-steps.
- **Hold** the Back or Forward button, with a mouse or a finger, or its hotkey, to keep stepping until you let go.
- **Navigation Speed**, in **Settings** under Navigation, Controls, sets how fast holding Back or Forward steps, and how fast the Play/Pause button plays.

:::

Each move animates as you step through a game.

- Scroll on before a move has finished, and it completes at once, so the board keeps up however fast you scroll.
- To turn animation off, use **Animate Board** in **Settings** under Board, View.
- **Animation Speed**, just under it, makes every animation slower or faster, from a quarter of the speed to twice it.

To get through a game quickly, scrub with a **mouse wheel** or the **Scrub Bar**:

:::

- The **Scrub Bar** sits above the **Navigation Controls**, and is off by default. Turn it on in **Settings** under Navigation, Controls, then **drag** its handle to jump through the game without animating. Clicking elsewhere on the bar does nothing, so a stray click can't lose your place.
- Or use the **scroll wheel** to scrub. You may need to turn on **Scroll wheel navigation** first, in **Settings** under Navigation, Scrolling.
  - Hold <kbd>Shift</kbd> while scrolling to step half a move at a time.
  - Scrolling can be calibrated in the same section.

:::

## Flip and Rotate

Rotate or flip the board to reduce visual bias in analysis, or to see around tall stacks. The notation doesn't change, so the axis labels move with the board. To keep a transformation, apply it to the game's notation.

:::

- Use the **Transform Board** button in the corner of the board area, or these hotkeys:

| Hotkey                       | Action                                          |
| ---------------------------- | ----------------------------------------------- |
| <kbd>[</kbd>                 | Rotate left                                     |
| <kbd>]</kbd>                 | Rotate right                                    |
| <kbd>-</kbd>                 | Rotate 180°                                     |
| <kbd>;</kbd>                 | Flip horizontally                               |
| <kbd>Shift</kbd><kbd>;</kbd> | Flip vertically                                 |
| <kbd>=</kbd>                 | Reset                                           |
| <kbd>Shift</kbd><kbd>+</kbd> | Apply the transformation to the game's notation |

- **Right-click** the **Transform Board** button to reset the board's orientation.

:::

## Annotate

Draw highlights and arrows on a position, to point things out or plan a line.

::: tip

Annotations belong to the position you draw them on. Step through the game and each position shows its own.

:::

:::

- **Click** the **Annotate** button in the corner of the board area. It opens the mode you used last, which its icon shows: the **Highlighter** the first time.
- Switch modes with the mode switch at the left of the toolbar, or **right-click** the **Annotate** button, or press <kbd>H</kbd> for the **Highlighter** and <kbd>A</kbd> for **Arrows**.
- Press the open mode's key, or **click** the **Annotate** button again, to close it.

:::

### Highlighter

:::

- **Click** or **drag** to paint squares in the current color.
- **Click** a highlight in the current color to remove it. A drag that starts on one removes the highlights it passes over.
- **Right-click** or **right-drag** to erase highlights.

:::

### Arrows

:::

- **Drag** from one square to another to draw an arrow. It snaps to the rank or file.
- Draw the same arrow again in its color to remove it: the arrow dims while you're over it, to show that it will go. Draw it in another color to recolor it.
- **Click** a square to highlight it in the current color. **Click** a highlight in the current color to remove it, or one in another color to recolor it.
- **Right-click** or **right-drag** to erase arrows and highlights. Right-click in the middle of drawing an arrow to cancel it.
- On a touch screen, drawing an arrow again is how to remove it.

:::

### The Annotation Toolbar

While you annotate, the toolbar under the board holds the tools:

| Control            | What it does                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **Mode switch**    | Switches between the Highlighter and Arrows.                                                                       |
| **Color picker**   | Picks any color. It offers your theme's main colors, and a green and a red.                                        |
| **Swatches**       | Your most recent colors (up to six; three on a phone), always including the selected one. **Click** one to use it. |
| **Undo**, **Redo** | Undo or redo your highlights and arrows (<kbd>Ctrl</kbd><kbd>Z</kbd> works too).                                   |
| **Save**           | Saves all annotations to the game's notes.                                                                         |
| **Clear**          | Clears this position's annotations. With none left, it becomes **Close**.                                          |

- Each mode keeps its own selected color.
- The swatches start with your theme's colors. Each color you pick in the picker goes first, and the oldest drops off. Swatches and hotkeys select a color without moving it.
- Hotkeys while annotating:

| Hotkey                                   | Action                                                        |
| ---------------------------------------- | ------------------------------------------------------------- |
| <kbd>\`</kbd>, <kbd>1</kbd>–<kbd>5</kbd> | Use recent color 1–6                                          |
| <kbd>Esc</kbd> or <kbd>C</kbd>           | Clear this position's annotations, or close if there are none |
| <kbd>H</kbd>, <kbd>A</kbd>               | Switch to the Highlighter or Arrows, or close the open one    |

### Keeping Annotations

:::

- Your annotations show only while **Annotate** is on. Meanwhile, engine suggestions are hidden from the board, so the two never overlap.
- Image and GIF exports made while Annotate is on include the annotations.
- **Save** writes them into the PTN as notes, so they go wherever the game goes. You can undo this from the notification that follows.
- Once a game has saved annotations, its notes stay up to date: closing Annotate writes your changes to them.
- Plies with annotations show the notes indicator in the PTN panel, and their previews show the annotations.
- **Arrow Annotation Opacity**, in **Settings** under Analysis, Annotations, sets how see-through arrows are.

:::

## Board Views

Show the board in one of three views:

- **2D**: the most analytical, with every square and stack laid out flat.
- **2.5D**: that flat board, tilted.
- **3D**: a realistic board, with solid pieces, light and shadow, in your theme's colors.

:::

- Choose the view with **Board View**, in the 3D section of the **Board Preferences** menu or in **Settings** under Board, 3D.
- Press <kbd>D</kbd>, or the **3D** button in the corner of the board area (between the **Board Preferences** and **Transform Board** buttons), to switch between 2D and the tilted view you used last, 2.5D or 3D.
- **Right-click** the button to switch to the other tilted view: from 3D to 2.5D, or back.
- If your browser can't draw the 3D view, the 2.5D view is shown instead.

:::

Clicking, tapping, hovering and hotkeys work the same in every view. In 3D, pieces on the board never get in the way: pointing at a square picks that square, even where a tall stack stands in front of it.

### Turning and Zooming

:::

- **Drag** anywhere, on the board too, to rotate it, in 2.5D or 3D. While you annotate, a drag that starts on a square draws instead.
- **Right-click** in the space around the board to reset its rotation, and in 3D its zoom too.
- In 3D, you can also:
  - **Drag** with the **middle mouse button** to rotate it, even from a square while you annotate.
  - Hold <kbd>Ctrl</kbd> (or <kbd>Cmd</kbd> on a Mac) while scrolling, or pinch a trackpad, to zoom.
  - On a touch screen, put **two fingers** on the board. Pinch or spread them to zoom, and move them together to rotate.
  - **Double-click** in the space around the board to reset the zoom.
  - Or set the zoom with the **Zoom** slider.

:::

### Rotation

**Rotation** sets how the 3D board turns as you drag it:

- **Turntable**, the default, gives you full freedom.
  - Drag sideways to spin the board all the way round, and up or down to look at it from anywhere between straight above and low over the table.
  - The board keeps one size as it turns, so zoom in or out to suit the view.
- **Tilt** keeps the board upright, as if you were sitting at the table.
  - It turns only part of the way to either side, and is fitted to the space at every angle.
  - Near straight above, it tilts just as the 2.5D view does.

**Grab Far Side**, on by default, makes a drag that starts on the far side of the board turn it the other way, so the side you grab follows the pointer.

### 3D Settings

These are in **Settings** under Board, 3D, and in the 3D section of the **Board Preferences** menu:

- **Perspective** sets how much depth the 2.5D and 3D boards are drawn with. At 0, the board is drawn orthographic, without perspective.
- **Buried Pieces** sets how the 2.5D and 3D boards draw the pieces buried past the carry limit:
  - **Fade**, the default: see-through, as much as **Buried Piece Opacity** says.
  - **Mini**: small, beside their stack, as the 2D board draws them.
  - **Full Size**: like any other piece.
- **Edit Materials** opens the materials editor (see **Materials**).
- **Show My Materials** sets which themes show your materials:
  - **Never**: a theme without materials of its own then shows none (every part Painted).
  - **If Theme Has None**, the default: on a theme without materials of its own.
  - **Always**: over a theme's own too.
- **Spotlight** sets how much the light is gathered over the board, with the table around it dimmed. At 0, the light is even.
- **Disorder** sets how far 3D pieces sit askew, on each other and on the board, as if placed by hand.
- **Quality** sets how finely the 3D view is drawn. Low, Medium and High each fix it at one level:
  - **Low** is the lightest to draw: at your screen's standard sharpness, with less detail in the textures' patterns, and without Sheen or Clearcoat. Glass pieces are drawn see-through.
  - **Medium** is sharper on a high-resolution screen, with more detail in the patterns, relief that stays smooth close up, and Sheen and Clearcoat. Glass pieces show their thickness and reflections.
  - **High** is sharper still, with the most detail in the patterns and finer shadows. What is behind a glass piece bends and blurs through it.
  - **Auto**, the default, chooses one of the three for you early in each session, by how smoothly pieces move on this device, then keeps it for the rest of the session.
    - It remembers its choice on this device and starts from it next time, and the setting names it, as in "Auto (Medium)".
    - It doesn't judge the moves made while an engine is analyzing in this tab.
    - Choosing Auto again after a fixed level starts a fresh choice.

### Materials

In the 3D view, each part of the board and pieces is made of a material. **Edit Materials**, in **Settings** under Board, 3D, opens the editor (<kbd>Shift</kbd><kbd>M</kbd>), and the board behind it shows each change as you make it.

:::

- The editor lists the parts, each with a swatch of its material, the material's name and where it comes from.
- Tap a part to edit it.
  - On a narrow screen it opens on a page of its own: the back arrow, or your device's Back, returns to the list.
  - On a wide or maximized dialog, the list stays on the left.

:::

#### The Parts

- **Everything**: every part that has no material of its own.
- **Pieces**: Flats, Flat Edges, Flat Borders, Capstones and Capstone Borders.
  - Flat Edges and Flat Borders use the Flats' material until you give them their own, and Capstone Borders the Capstones'.
  - Walls are flats stood on edge.
- **Board**: the Board itself, and:
  - its Light Squares and, on a theme that draws them, Dark Squares, which use the Board's;
  - the Unplayed Pieces' tray, which uses the Board's.
- **Frame**: the frame around the board.

#### Where a Material Comes From

Each part says where its material comes from: its **Own material**, another part's ("Uses Flats"), or the **Default**.

- Changing anything gives a part its own material, starting from what it showed.
- **Use …** gives it up again, so it takes its material from where it did before.

When the part you're editing has its own material, and other parts have their own material exactly like it, a switch names them and offers to change them too.

- On (as it is each time the editor opens), every change goes to them all, so a brushed-metal accent stays the same everywhere.
- Off, only this part changes.
- Parts that take their material from elsewhere (Everything, another part, or the Default) are never among them. While the players' materials differ, neither are the other player's pieces.
- When every part ends up the same, they all take Everything's again.

#### Border

**Border**, under the textures on Everything, Flats and Capstones, sets how those pieces show your theme's piece borders, whatever their texture:

- **Ring**, the default: round each piece's top and bottom, as the 2D board draws them.
- **Edge**: along every edge of the piece. Flats and Everything only: a capstone offers Ring and None, and draws Ring where Everything says Edge.
- **None**.

Walls take the Flats' border. With the players apart, each player's pieces have their own. Where a piece's border is None, its border's part (Flat Borders or Capstone Borders) leaves the list. Its material is kept, and comes back with the border.

#### Texture

Each material has a **Texture**, chosen from the swatches:

- **Painted**: the theme's color with no pattern, from matte to glossy as its numbers set it.
- **Stone**, **Wood** or **Metal**: these change the surface but never its color (the colors are your theme's). Metal reflects like metal; the others don't.

Choosing a texture gives the part that texture's own look, with its numbers set for that kind of part (a board's and a piece's can differ). It keeps the part's Border and how its pattern is laid. **Reset to … Defaults** puts the numbers back after you change them, with a Border of Ring and the part's own way of laying its pattern.

Every number that applies shows at once: first how the pattern is laid (below), then the pattern, then the surface. Each runs from 0 to 1:

- **Uniqueness**: how much each piece and square differs from the next.
- **Scale**: the size of the texture's pattern: larger toward 1, finer toward 0.
- **Contrast**: how strongly the texture's pattern (its grain, veins or streaks) shows. At 0 the surface is its plain color (its relief, Bump's, aside); at 1 the pattern is bold. On wood it also sets how much the grain varies the color itself, as real wood's does.
- **Bump**: how deep the texture's relief is.
- **Cavity** (Stone, Wood and Metal): darkens the low places of the relief and lightens its high ones, keeping the average color. It grows with Bump, and does nothing at Bump 0.
- **Roughness**: matte at 1, glossy toward 0.
- **Clearcoat**: a glossy varnish over the surface.
- **Sheen**: a soft, cloth-like glow at grazing angles.

Scale and Contrast show only with a texture, and Uniqueness and Bump need one. Sheen and Clearcoat are not drawn at Low quality.

#### Pattern Layout

With a texture, the board's squares and the frame also say how their pattern is laid. The frame belongs to the room: turning or flipping the board never changes it.

On Board, Light Squares and Dark Squares:

- **Layout**:
  - **One Piece**: one unbroken pattern across the squares, as if cut from one slab.
  - **Each Square**: each square its own piece, all one way.
  - **Alternating**, the default: each its own, every other square a quarter turn on, like a checkerboard.
- **Angle**: the way the pattern runs, from 0° (left to right, seen from White's side) round to 165°.
- **Rings**: how many rings of squares, counted in from the edge, follow the edge instead (Off, 1, 2, 3 or All), their corners running across the corner.
- **Ring Angle**, once there are rings: the way a ring square runs from its own edge (0° along it, 90° toward the center).

On the Frame:

- **Layout**: **One Piece** (one pattern across the whole frame, the default) or **Along the Rails** (each rail its own piece, along it).
- **Angle**, with One Piece, as for the board.

#### Glass

The pieces can be glass, but not the board or the frame. A part is glass when its theme color is see-through.

- Choosing **Glass** makes the part's color see-through, and **Opacity** sets how much. These change your theme's color, so the 2D board shows the change too.
- Each piece part has a theme color of its own: Flats the Flat color, Flat Edges the Wall color, Capstones the Capstone color, Flat Borders the Border, Capstone Borders the Capstone Border. So Glass on one leaves the others.
  - Where a theme's Wall or Capstone Border follows the Capstone color or the Border, Glass on Capstones or Flat Borders gives it a color of its own, as it was.
  - The exception: if the edit goes to Flat Edges or Capstone Borders too, linked, both become glass.
- Glass on Everything is for the pieces: the board and the frame stay solid.
- On a built-in theme, the change is shown until you close the editor. To keep it, give the theme a name and **Save** it as a theme of your own.
- Choosing another texture makes the color solid again.
- **Frost** blurs and whitens what shows through glass. A border takes its piece's frost.
- On a glass part, **Reset Opacity and Frost** puts those back to half see-through and unfrosted. The part stays Glass.
- At Low quality, glass pieces are drawn see-through. At Medium they show their thickness and reflections. At High, what is behind them bends and blurs through them.

#### Each Player's Materials

**Same Materials for Both Players**, on the list under Pieces and on by default, gives both players' pieces the same materials.

- Turn it off to give each player their own.
- **Copy Player 1 to Player 2** and **Copy Player 2 to Player 1** copy every piece material from one to the other.

#### Your Materials and the Theme's

A theme can carry materials of its own. Which show is up to **Show My Materials**:

- A theme's own show instead of yours, unless it's set to **Always**.
- On a theme without materials of its own, yours show, unless it's set to **Never**: then none do.
- In the theme list, a theme with materials names the textures they use under its name: the board's first, then the pieces'.

The switch at the top of the editor chooses which set you edit: **My Materials** or **This Theme's**.

- It opens on the theme's when they're the ones that show, or when you open it from the theme editor, and on yours otherwise.
- While it's open, the board shows the set you're editing. A line says so when another set will show once it closes (with **Show My Materials**, which would change that).

The theme's materials, and the colors Glass changes, are kept as the theme editor keeps its changes. (Glass changes the theme's colors whichever set you're editing.)

- They're shown as you make them, and kept only with the editor's **Save**. On a built-in theme, that's once you name it and **Save** it as a theme of your own.
- **Cancel**, or any other way of closing the editor, asks first, then puts them back as saved. A part whose color goes back is no longer glass.
- With the theme editor open too, each editor's Save keeps its own changes, and its Cancel takes back its own.
- Your own materials are kept as you change them, however you close the editor.

Share and import materials as code, with the buttons at the bottom of the editor:

- **Copy** (or **Share**) gives the set you're viewing, as it's shown, as code.
- **Import**, beside it, puts pasted materials code (or the materials of pasted theme code) in its place. It's an edit like any other: on the theme's, it's kept with **Save**.

#### Reset

**Reset**, in the editor, clears the materials you're editing, and makes solid again what you made Glass (or less see-through what you changed with Opacity).

- A built-in theme's colors go back to its own.
- A theme of your own's go back to what they were when you opened the editor (or last saved it), so a part the theme itself makes see-through stays glass.

What it offers depends on the set:

- On your materials, when the theme has some: **Reset to the Theme's Materials**, which makes a copy of them yours to change, and **Reset to Defaults**.
- On the theme's: **Reset to the Saved Materials** (the theme's as saved; off while nothing differs from them, as **Save** is), **Reset to My Materials** and **Reset to No Materials**.

## Sound

Pieces make a sound when they land. Choose when with **Piece Sounds**, in the Sound section of the **Board Preferences** menu or in **Settings** under Board, Sound:

- **Every Move**: whenever a move is made on the board or added to the game. That includes each piece set down as you spread a stack, and the pieces landing back on their square when you call a stack move back. Stepping through a game is silent unless **Navigation Sounds** is on.
- **Live Games**: only for new moves in a live PlayTak game.
- **Off**: no sound.

**Navigation Sounds**, off by default, also plays the sounds as you step or jump through a game. It needs **Every Move** and **Animate Board**, and dragging the Scrub Bar stays silent.

The volume is set there too.

In every view, a piece's sound depends on its material and on what it lands on. Painted pieces land with a softer clack, and glass ones with a brighter one.

# PTN

[PTN](https://ustak.org/portable-tak-notation/) is the notation that describes the moves of a game. PTN Ninja reads and writes games in it.

::: tip

Insert moves with <kbd>Ctrl</kbd><kbd>V</kbd> after copying partial PTN.

:::

:::

- To show or hide the full PTN, use the leftmost button in the header toolbar, or press <kbd>Q</kbd>.
- **Click** an unselected ply to go to it.
- **Click** the selected ply to do or undo it.

:::

The app covers most PTN editing for you, but you can also edit the notation directly:

:::

- **Click** the 'edit' button in the PTN panel's header toolbar, or press <kbd>Shift</kbd><kbd>E</kbd>.
  - To edit header tags, **click** the menu button in the lower-left corner and select "Show Header Tags."
  - Analysis notes are hidden until you **click** one. "Show Analysis Notes," in the same menu, shows them all.
- The text is colored like the PTN panel, and anything that isn't valid PTN is underlined.
- The editor has its own undo, redo and text size buttons.

:::

## Branches

PTN Ninja records several lines of play, called "branches." The PTN panel shows them in one of three ways:

- **Current Branch**: only the current line of play.
- **Inline Branches**: every branch inline, with collapsible branch points (the default).
- **All Branches**: every branch in an indented tree.

Player 2's moves line up in a column of their own. To have each follow player 1's move instead, turn off **Align Moves in Columns**, in **Settings** under General.

::: tip

**Right-click** a branch name wherever it appears for things you can do with it.

:::

:::

- To change how branches are shown, **click** the leftmost button in the PTN panel's header toolbar.
  - **Right-click** it to quickly show or hide branches.
- **Click** the 'branch' menu in the PTN panel's bottom toolbar, or press <kbd>B</kbd>, to see the list of all branches.
  - The **Parent Main Branch** button beside it lights up when you're off the main branch, and takes you back to it.
- **Right-click** a branch, or use the menu button, to **promote** it, **make it main**, **rename** it, or **delete** it.

:::

Move between branches with the arrow keys:

| Hotkey                       | Action                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------- |
| <kbd>▲</kbd>/<kbd>▼</kbd>    | Previous or next branch, from a ply that has branches or the first ply of one |
| <kbd>Shift</kbd><kbd>▲</kbd> | Parent branch, where the current one splits off                               |
| <kbd>Shift</kbd><kbd>▼</kbd> | Last branch from the selected ply                                             |
| <kbd>Ctrl</kbd><kbd>▲</kbd>  | Main branch                                                                   |

- With the branch menu (<kbd>B</kbd>) open, <kbd>▲</kbd>/<kbd>▼</kbd> moves between all branches.
- In Inline Branches, with a ply that has branches selected, <kbd>▲</kbd> collapses them, and <kbd>▼</kbd> opens them and goes to the first.

## Trimming

Clear out what you no longer need, with the Trim button in the PTN panel's header toolbar:

:::

- **Trim Branches** deletes all plies outside the currently selected line of play.
- **Trim to Current Ply** deletes all plies leading to the current board state.
- **Trim to Current Board** deletes all plies, keeping the board state.

:::

## TPS Mode

[Tak Positional System (TPS)](https://ustak.org/tak-positional-system-tps/) is a notation that describes a board state.

TPS Mode lets you set up any board state directly. To enter it, **click** the 'edit' icon in the TPS field of the New Game or Edit Game dialog.

::: info Note

TPS Mode is available only for games with no plies.

:::

:::

- Select a piece type and color from the piece selector or the unplayed pieces, then **click** a square to place a piece.
- **Right-click** a square to remove a piece. That piece's color and type are then selected.
- Remember to select the next player's color before committing your changes.

:::

## Notes

PTN supports comments, and PTN Ninja shows them as notes, in a chat-like panel where you can write, edit and read them.

::: tip

**Right-click** the rightmost button in the header toolbar to turn note notifications on or off.

:::

:::

- To show or hide Notes, use the rightmost button in the header toolbar, or press <kbd>W</kbd> and select the "Saved" tab.
- Focus the text input, type your note, then press <kbd>Enter</kbd> to save it. <kbd>Shift</kbd><kbd>Enter</kbd> starts a new line.
- Press <kbd>Esc</kbd> to leave the text input.
- **Click** the delete icon in the Notes section's header to remove your own notes, for the current position or the whole game. Analysis notes are kept.

:::

Notes support Markdown. While typing a note, these shortcuts wrap your selection (or insert empty markers at the cursor):

| Shortcut                                    | Format            |
| ------------------------------------------- | ----------------- |
| <kbd>Ctrl</kbd><kbd>B</kbd>                 | **bold**          |
| <kbd>Ctrl</kbd><kbd>I</kbd>                 | _italic_          |
| <kbd>Ctrl</kbd><kbd>U</kbd>                 | underline         |
| <kbd>Ctrl</kbd><kbd>E</kbd>                 | `code`            |
| <kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>X</kbd> | ~~strikethrough~~ |

Pasting a URL while text is selected makes the selection a link.

# Analysis

Thanks to the [Tak Community](https://discord.gg/2xEt42X), PTN Ninja offers several analysis tools, including **engine analysis** and an **opening explorer**.

:::

To step through the panel's tabs (Openings, Engines, Saved), press <kbd>Shift</kbd><kbd>W</kbd>.

:::

## Engine Analysis

PTN Ninja has four built-in engines, and can connect to any engine that speaks **TEI**:

- **Tiltak (wasm)** and **syntaks (wasm)** for general positional evaluation.
- **syntaks (cloud)** for analyzing a whole 6x6 game quickly.
- The **Tinuë Solver (wasm)** for forced-road (Tinuë) search.
- **TEI** engines connect over websockets, through a bridge like [websocketd](http://websocketd.com/).

They work differently, so each has its strengths:

- [Tiltak (wasm)](https://github.com/MortenLohne/tiltak-wasm)
  - by [Morten Lohne](https://github.com/MortenLohne)
  - runs on this device
  - built into PTN Ninja
- [syntaks (wasm)](https://github.com/Ciekce/syntaks)
  - by [Ciekce](https://github.com/Ciekce) and chef
  - runs on this device
  - built into PTN Ninja
  - multi-threaded; select "Edit" in its menu and raise "Threads" to use more of your device
  - supports the Double Black Stack opening
  - a large download (about 28 MB, 15 MB compressed), so it isn't loaded until you add it
  - needs threads, so it isn't offered where the page can't be isolated for them, such as in an embedded board or an old browser
- **syntaks (cloud)**
  - the same engine, on a server run by chef
  - needs an internet connection, and sends the positions you analyze to that server
  - analyzes up to 64 positions at once, so a whole game takes seconds and leaves this device free
  - searches about a million nodes per position and suggests one move, with no limits to set
  - 6x6 only, with komi from -3.5 to 3.5
  - doesn't support interactive analysis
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

Tiltak and the Tinuë Solver are on by default. Like any engine, they can be removed from the active engines at any time, and added back with "Add Engine." The syntaks engines aren't on by default: add them with "Add Engine" when you want them.

:::

### Connecting a TEI Engine

A TEI engine needs [websocketd](http://websocketd.com/) to bridge its standard input and output to a WebSocket.

:::

1. Install [websocketd](http://websocketd.com/).
2. Run your engine through websocketd:
   `websocketd --port=7731 ./path/to/your/engine`

   To allow connections from other devices, add `--address=0.0.0.0`.

3. In PTN Ninja, select the TEI engine and click the cog icon to show its settings.
4. Under address, enter `127.0.0.1` if you're on the same device, or the IP address of the device running the engine if you're on another device on the same network.
5. Set the port to the one used in step 2.
6. Make sure SSL is off.
7. Click Connect.

:::

::: info Note

To run several engines on the same device, give each one a different port.

Save a TEI connection as a custom engine to switch quickly between connection settings. A custom engine can also say which sizes and komi it supports, its search limit types and ranges, and preset engine options.

:::

::: info Note

To reach your engines from outside your network, try one of these:

- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) publishes the engine at a hostname on a domain you've added to Cloudflare. Run `cloudflared` alongside your engine and point the tunnel at its local port. Nothing needs to be exposed to the internet.
- [Tailscale](https://tailscale.com/) keeps the engine private to your own devices. Join the engine's machine to your tailnet, enable HTTPS certificates, then run `tailscale serve --bg 7731` to serve that port at your machine's `ts.net` name.
- [Nginx Proxy Manager](https://nginxproxymanager.com/) runs a reverse proxy on your own hardware, giving each engine its own subdomain of a personal domain.
  - Add a separate proxy host for each engine: the engine's name as the subdomain, your machine's local IP address as the forward hostname, and the engine's port as the forward port.
  - Request a certificate for each host, and be sure to enable **Websockets Support**. It's off by default, and the connection fails without it.
  - Unless your ISP gives you a static IP address, you'll also want **dynamic DNS** to keep your domain pointed at your home network as that address changes. Many registrars (Namecheap, for example) and routers can update the record automatically.

Then use the hostname it gives you as the address, clear the port (leave it blank), and turn SSL on.

:::

::: warning Troubleshooting

If the connection fails, check the browser console for error messages. Chrome may have stricter security requirements than Firefox for WebSocket connections.

:::

### TEI Engine Options

Once connected, a TEI engine's options are listed in its section, above the analysis buttons. Change them, then **click** "Apply Options" to send them to the engine.

:::

- **Click** the menu icon beside an option and select "Reset" to restore the engine's default value.
- For a saved custom engine, select "Save as Preset" to always use the current value. The option is then applied on every connection, and its field is hidden. Once every option is preset, the engine starts as soon as it connects.
- To show a preset option again, open the engine's menu, select "Edit," and turn the option off under "Preset Engine Options."
- The `DoubleBlackStack` and `NoEdge` options and the piece counts aren't listed: they're set from the game you have open.

:::

### Using Engine Analysis

Add several engines to analyze positions in parallel. Each runs on its own, so you can compare their suggestions side by side.

:::

- **Click** "Add Engine" in the Engines tab, and choose the engine from its dropdown.
- Reorder engines from each engine's menu, one step at a time with "Move Up"/"Move Down", or straight to either end with "Move to Top"/"Move to Bottom."
- Or reorder, show and hide engines by **dragging** them in **Settings** under Analysis, Engines.
- To remove an engine, **click** its menu icon and select "Remove Engine."
- Press <kbd>V</kbd> to show or hide the analysis visualizations on the board.
- Press <kbd>Shift</kbd><kbd>V</kbd> to show or hide all analysis visuals together: the board visualizations, evaluation bars, and evaluation marks.
- If an engine runs into a problem, its section says what went wrong until it works again. **Click** the copy button beside the message to copy the error as the engine reported it, for a bug report, or the close button to dismiss it.

:::

Each suggestion's line of play (its PV) can be previewed and played:

:::

- **Hover** over a ply in a PV to preview the resulting position as a thumbnail. If the ply has a continuation, a navigation control under the thumbnail shows the current move.
- While previewing, step through the continuation one ply at a time with the **back/forward buttons** in the preview, or the **scroll wheel** over the ply (when scroll navigation is on). Each step shows the position after one more ply of the PV.
- On a touch screen, **long-press** a ply to show the preview, and **drag sideways** across a ply in a PV to step through its continuation.
- **Click** a ply in a PV to insert it and go to it.
- **Click** the row holding the PV to insert the whole PV and go to its first ply.

:::

::: info Note

PV plies with a colored ring around them match the previous position's PV.

PV plies drawn solid match what was actually played in the current branch.

:::

The **Suggestion Bar**, below the board, shows suggestions from one source at a time. The source selector beside it chooses between Openings, each engine, and saved results.

:::

- The suggestions are hidden by default. To show or hide them, **click** the expand/collapse button in the bottom-right, press <kbd>Shift</kbd><kbd>A</kbd>, or use **Suggestion Bar** in the board menu or in **Settings** under Analysis, On the Board. The source selector stays visible.
- **Click** the source selector icon to choose which suggestions to show.
  - Use the **scroll wheel** over it to cycle through sources (when scroll navigation is on).
  - **Right-click** it to show or hide all analysis visuals together (board visualizations, evaluation bars, and evaluation marks).
- **Click** the up/down arrows, or use the **scroll wheel** over the suggestion list, to move between an engine's suggestions.
- When the board is wide enough, inline analysis buttons (Analyze Position, Analyze Branch, Analyze Game, Save, Delete) appear above the toolbar.

:::

### Managing Results

Save engine results into the game's PTN as notes, or clear them when you no longer need them.

:::

- To save results to notes, use the save button below an engine's results.
  - "Save Current Position" saves only the engine's results for the current position.
  - "Save All" saves every position the engine analyzed.
- To clear an engine's unsaved results, use the delete button beside it, and select "Clear Position's Unsaved Results" or "Clear Engine's Unsaved Results."
- Saved results appear in the "Saved" tab and can be deleted one at a time or all together.
  - **Click** the delete icon in the Saved Results header to delete all saved results, or just the current position's.
  - **Click** the menu icon on a saved result to delete it.
- Saving an engine's results for a position it already has saved results for puts the better result first. A forced win or loss replaces other analysis of the same move, however deep that was searched, and only a shorter one replaces it.

:::

The Saved Results settings:

- **Suggestions to Save per Engine** limits how many suggestions are saved per position for each engine.
- **Auto-save** saves the results for each position as it's analyzed, in interactive mode and when a search completes.

The Engine Analysis settings:

- **Engine Evaluation Marks** shows dynamic evaluation marks on moves.
- **Evaluation Type** chooses what suggestions show first: a percentage of advantage, centipieces, or win/draw/loss. Where an engine reports centipieces, they're shown along with the percentage.

Analyzing a whole game or branch works with saving like this:

:::

- Positions the engine has already analyzed are skipped. If none are left, "Analyze Anyway" searches them all again.
- With "Auto-save" on, results are written to the PTN as they come. With it off, save them yourself from the engine menu.
- What's written is the evaluation score, the PV ("principal variation"), and an evaluation mark where one applies.
- How much is written is capped in the Saved Results settings: by the number of suggestions, and by the number of plies per suggestion.
- Search info (depth, nodes, search time) is saved by default. Turn off "Save Search Info" to keep PTN files smaller.

:::

### Evaluation Scores and Marks

The evaluation score is a colored bar showing which player the engine thinks is ahead. It appears in the PTN panel, and on the board behind the unplayed pieces.

Evaluation marks sum up how good a move was, judged by how far the evaluation moved between the ply and the position before it.

:::

- `!!` Brilliant and `!` Good mark exceptional moves.
- `?` Bad and `??` Blunder mark mistakes.
- To set how large a gain or loss (in percentage points of advantage) earns each mark, select "Edit" in the engine's menu, and change "Evaluation Mark Thresholds." The Tinuë Solver doesn't make these marks.

:::

### Marking Plies by Hand

The PTN panel's toolbar writes marks straight onto the current ply in the PTN. These buttons need no engine, and work whichever analysis tab is selected.

:::

- The `?` and `!` buttons turn evaluation marks on and off. **Left-click** for the single mark, **right-click** for the double.
- The Tak/Tinuë button turns `'` (Tak) on and off with **left-click** or <kbd>'</kbd>, and `"` (Tinuë) with **right-click** or <kbd>Shift</kbd><kbd>"</kbd>.
- **Auto-Mark Tak**, at the left of the group, marks every existing tak threat, and keeps marking new ones as moves are played.

:::

### Marks from Engine Analysis

Engines produce evaluation marks of their own, kept apart from the ones you place by hand.

:::

- On the Engines tab, the mark is worked out on the fly from unsaved results, so it changes when you change the thresholds.
- On the Saved tab, the mark is read from the saved analysis note, as it was when the results were saved.
- Saving results does **not** write a mark onto the ply. The mark is stored inside the analysis note, along with the score and PV, and travels with that note.

:::

::: info Note

While "Engine Evaluation Marks" is on, an available analysis mark is shown **in place of** the ply's own `?` or `!`. Your own mark isn't overwritten: turn the setting off to see it again. Tak and Tinuë marks always show either way.

:::

### Evaluation Graph

The **Evaluation Graph** plots the evaluations along the current branch as one image, so you can see the shape of the whole game at a glance.

:::

- Find it in the **Share** menu, under "Generate" > "Evaluation Graph."
- The graph covers the branch you're on, one slot per ply, and grows wider with longer games.
- Save or share the image like any other: **right-click** it, or **long-press** on a touch screen.
- **Click** anywhere outside the image to dismiss it.

:::

::: info Note

The graph is drawn from the evaluations the game already has, from the source selected in the Suggestion Bar: an engine's unsaved results, or saved ones. Analyze the game, or load one with saved analysis, for a full curve. Plies with no evaluation leave a gap.

Where an engine reported win/draw/loss probabilities, the graph uses those rather than the raw score, matching the evaluation bars in the PTN panel.

:::

### Tinuë Search

The **Tinuë Solver (wasm)** is dedicated to finding Tinuë. It runs alongside other engines, and uses the same Analyze Position/Branch/Game controls.

:::

- Set "Depth" in the engine settings to cap the search depth per position (odd values ≥ 3). The default finds most Tinuës; lowering it trades finding the longer ones for speed.
- Set "Nodes" to cap the search per position. When a position goes past the cap, its search is cut short and, after a second search of the forcing lines (see below), the sweep moves on. Raising it resolves more positions, with diminishing returns.
- "Analyze Game" and "Analyze Branch" work **backwards** from the end of the game, moving the board to each position. Analyzing the whole game covers the main branch first, then the other branches. On a live PlayTak game, they work forwards instead, and finish locked on the newest move.
- **Auto-Mark Tinuë**, on by default in the engine settings (cog icon), writes `"` marks into the PTN as the engine proves Tinuës.
- "Analyze Position" and interactive mode show the first winning move as soon as it's found. Then they check every other first move, and add each one that wins just as quickly. The move that was played is checked first.
  - Analyze Position stops at the Nodes limit, so on a hard position the list may be incomplete.
  - Interactive mode carries on for as long as you stay on the position.
- Turn on **Find Non-Tak Tinuës** in the engine settings to search every move where the tak-chain search finds nothing. It's much slower, and non-tak Tinuës are rare.

:::

::: info Search scope

Every search starts with only the moves that make a road threat. This "**tak-chain**" search is fast enough to be useful, and most Tinuës fit it (unbroken chains of road threats).

A Tinuë deeper than the Depth limit can still be found:

- Where "Analyze Position" finds nothing within the limits, or the Nodes limit cuts a search short during "Analyze Game" or "Analyze Branch", a second search follows the forcing lines as deep as they go, within the Nodes limit.
- It proves that a Tinuë exists and shows a winning line with a score such as **R≤8** (a road in at most 8 moves), then looks for shorter ones the same way for as long as the Nodes limit allows.

With **Find Non-Tak Tinuës** on, a tak-chain search that completes without finding anything is followed by a search of every legal move:

- That search first proves whether a Tinuë exists at all, within the Nodes limit, and shows its line the same way.
- Then it looks for shorter wins until none is left, each replacing the last, and the result becomes exact.
- The Depth limit doesn't apply to these searches; the Nodes limit applies to each.
- A tak-chain Tinuë found by "Analyze Position" or interactive mode is also checked for a shorter win over every move, since a quiet move in the middle of a line can save moves that a chain of threats can't. Each shorter one replaces the last, and the result is marked exact once none shorter is left.

**Interactive mode** ignores the limits:

- It proves or rules out a tak-chain Tinuë for the side to move at any depth, finds its shortest line, then checks whether that side is lost, for as long as you stay on the position.
- With Find Non-Tak Tinuës on, its tak-chain search stops at the limits so the search of every move can begin, even where the Nodes limit cut it short. That search then runs without them.

:::

When "Analyze Position" or interactive mode finds no Tinuë, it has no suggestions, so its verdict is shown in place of the results:

:::

- **"No tak-chain tinuë"**: nothing found among road threats. A non-tak Tinuë may still exist; Find Non-Tak Tinuës will look for one.
- **"No tinuë"**: every move was searched, with Find Non-Tak Tinuës on, and nothing was found.
- **"Search incomplete"**: the node limit was reached before the position could be resolved. Raise the limit to search further.
- **"Lost position"**: the side to move has no forced win because the _opponent_ does.
  - Rather than report "no Tinuë", the engine searches every reply and lists the three defenses that hold out longest, each with the line that beats it, and each beaten by a different move.
  - "Analyze Position" checks this on any position, within the Depth and Nodes limits. So does interactive mode, which ignores those limits unless Find Non-Tak Tinuës is on. "Analyze Game" and "Analyze Branch" check it only where the position before was a Tinuë, or where there is no position before.

:::

### Finding the Tinuë Origin

Once a Tinuë is proven, the engine can trace it back to where the win first became forced.

:::

- **Click** "Find origin" above the engine's results. The search runs without moving the board from the current position.
- The origin appears as a move chip in its place; **click** it to go there.
- The origin is named by the move that matters: the attacker's move when they took the win, or the defender's blunder that handed it over.
- **"Origin (at least)"** means a position along the way went past the node limit, so the true origin may be earlier than the one shown.

:::

### Interactive Analysis Lock

In interactive mode, an engine follows the board and keeps analyzing the position you're on until you turn it off. You can "lock" the engine to a board position, or to the latest position of an ongoing game. The engine then stops following you around the game, so you can study one position in depth while you explore elsewhere.

:::

- To lock the analysis to the current position, **click** the lock icon that appears in the engine's section, below its analysis buttons, while interactive mode is on.
- To unlock and go back to following you, **click** the lock icon again.
- While locked, the engine shows the locked ply's information instead of the next played ply, but the results shown still follow you.
- In a live PlayTak game, a lock on the latest move played follows the game as new moves come in. Anywhere else, it stays on its position.
- A lock that follows a game treats the engine's limits as minimums.
  - Each position is searched until it reaches its node limit, or at least 85% of its time limit (some engines stop a timed search slightly early), before analysis moves on. An engine with a soft node limit, like syntaks, also finishes the depth it's on.
  - Moves played sooner are queued and analyzed in order. The lock's tooltip shows how many are waiting.
  - Unlock to stop this.

:::

::: info Note

The lock is released when a move ends the game, and when you switch to a different game, so it never analyzes a position from the wrong game.

:::

### Analyzing Live Games

To catch up on an ongoing PlayTak game, for example after a disconnect or a crash, use **Analyze Branch** or **Analyze Game** with an interactive engine:

- Positions that already have saved results from the same engine, searched to its node limit or at least 85% of its time limit, are skipped. There's no need to switch to saved results first.
- When the sweep reaches the latest move, it switches to interactive analysis locked on that move, and keeps following the game as described above.

If no new moves have been played since you last analyzed, you can also go to the latest move and lock interactive analysis directly.

## Opening Explorer

The **opening explorer** shows the outcomes of [PlayTak games](https://www.playtak.com/games) by their opening moves.

- The database is updated daily, and counts every transposition of the position. It covers the first eight plies of a game.
- The Top Games section lists the games with the highest-rated players that reached the current position.
- Games that begin with the **Double Black Stack** opening have statistics of their own, on 5x5 and 6x6 boards. The explorer follows the opening of the game you have open, so there's nothing to select.
- Games that begin with the **No-Edge Swap** opening use the statistics of standard games, without the first moves on an edge.

:::

- To choose which games are counted (by players, rating, komi, game type and date), **click** the 'cog' icon at the top of the Openings tab, or go to **Settings** under Analysis, Opening Database.
  - "Include Bot Games" counts games against PlayTak's bots, which are left out otherwise. The list of bots is kept up to date with PlayTak's.
- The 'cog' icons in the Common Openings and Top Games sections set how many of each to show.
- **Click** a game in the Top Games section to open it at the current position.
- If the opening database can't be reached, the panel says so. **Click** Retry to try again.
- To stop looking up positions in the opening database, select a source other than Openings in the Suggestion Bar, then hide the panel, or collapse both the Common Openings and Top Games sections.

:::

# Themes

Pick one of the built-in themes, or make your own. The Theme Selector is in the **Board Preferences** menu, in **Settings** under Board, Theme, and in the theme editor.

:::

- Press <kbd>Shift</kbd><kbd>T</kbd> to open the theme editor.
- The list at the top of the theme editor chooses the theme to edit.
- **Save** keeps your changes under the **Name** at the bottom. On a built-in theme, type a new name to save a theme of your own.
- To rename a theme of your own, type its new name, then **click** **Rename**. Your other changes still wait for **Save**. Choosing **Save** instead makes a new theme with that name, and leaves the first as it was.
- The **Share** (or **Copy**) button at the bottom gives the theme as JSON text to share with others. The **Import** button beside it loads a theme from JSON text on your clipboard into the editor, for you to **Save**.
- **Import Theme**, in **Settings** under Board, Theme, loads a theme from JSON text on your clipboard without opening the theme editor. If the clipboard can't be read, a box opens to paste the text into. For a custom theme, **Copy Theme** beside it copies the current theme's text.

:::

With the Pieces section set to **Custom**, each player's piece colors are Road, Flat, Wall, Capstone, Border and Capstone Border:

- Walls take the Wall color. In 3D, so do the narrow edges of flats and walls.
- Capstones take the Capstone color, with the Capstone Border round them.
- Until you give it a color of its own, the Wall follows the Capstone color, and the Capstone Border follows the Border. Their fields show a link.
- A see-through Capstone color makes a following Wall see-through too.
- The link button beside a Wall or Capstone Border of its own makes it follow again.

A theme of your own can carry 3D materials, which go with it in its code when you share it:

- Edit them in the materials editor under **This Theme's** (its button is in the theme editor's header).
- To give the theme a copy of your own materials, choose **Reset to My Materials** from **Reset** there. To take the theme's away, choose **Reset to No Materials**.
- **Show My Materials**, in Settings, decides which show. Glass is the theme's colors either way.

## Color Picker

**Click** the round swatch beside any color in the theme editor to pick it by lightness, chroma and hue.

:::

- **The big square** shows every version of the current hue. Drag up for lighter, down for darker, right for more vivid, left for grayer. Colors a screen can't show are darkened.
- **The rainbow slider** changes the hue.
- **The checkered slider** changes how transparent the color is.
- **L, C, H, A** are the same four values as numbers: lightness, chroma, hue and opacity.
- **The hex box** accepts a color code typed or pasted in.
- **Harmony** shows the colors of the Color Harmony, or of its section's Harmony, the same ones its menu shows. **Click** one to use it. For a color with a hue of its own, a smaller row below keeps its lightness and vividness and turns it to each of the harmony's hues.
- **The small squares** are the theme's other colors. **Click** one to copy it.
- The arrow in the title puts the color back to what it was before you changed it.

:::

## Automatic and Custom

**Colors**, the theme editor's first section, has the five that the rest follow. Each section after it (Interface, Pieces, Board, Rings and PTN) is **Automatic** or **Custom**, chosen by the buttons beside its name.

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

The colors of move notation (counts, pieces, drops and results) are picked automatically, so they read well on each player's color and on the panel. Choose **Custom** in the PTN section to set any of them yourself.

**Text Shadow**, under the sample, sets how far the glow spreads around the squares of moves not yet played, so they read on any panel. At 0% there is none.
