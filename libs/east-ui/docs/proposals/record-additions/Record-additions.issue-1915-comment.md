# Record additions — B1, B2, B3, B4, B5, B8 (design spec for #1915)

Six of the ten additions. The cards are on the Design canvas **Record additions**: B1–B5 on the page *Components · Collections*, B8 on *Components · Display*. Each card is drawn wide (1280) and again in dark. B1 has two wide cards — held at the left; held at the right, with a frame too narrow for both — and a phone card (390 × 844); B4 and B5 have a phone card each.

**The sections follow the issue's items.** B1 is item 1: columns held at the left and at the right. B4 is item 4: the button cell, a column kind of its own beside the action column. Until the follow-up of 5 December B4 was "columns held at the right"; all of that is B1 now — its states are B1 · 7–12 and its requirements B1-12 to B1-19.

**How to read this.** Parts that exist today are drawn as the running app draws them (measured on the showcase on 5 December 2026; recipes at `3e7d147`) and are marked *as built*; everything new is marked *proposed*. For each addition: the decision for every "Yours" line, every state with the words it prints, the measures, the literal styles in the recipes' own terms, and numbered requirements to test against. Every state's caption on a card starts with its id and number — `B4 · 3 — Pressed` — and the tables here cite those. Styles name semantic tokens; `Record-additions.style-changes.md` maps them to the cards' variables and lists every engineer change as current → target.

Two rules hold throughout: no dialogs and no toasts; and no text is ever cut inside a word — a line shows its full text, then a shorter form, then drops a part whole.

**Symbols.** Where a table here writes ≠, ⚠, ▾, ⌄, →, ←, ⏎, ⌘ or ⇧ it stands for what the app draws, never for a typed character: none of them reaches the page in the three faces. An icon is Font Awesome's solid one (⏎ is `arrow-turn-down` turned a quarter clockwise); a key with no icon is spelt — Cmd, Shift. The cards draw them so; the list is in the style-changes file under *Symbols*.

**Four known defects are designed out here**, each listed as an engineer change in the style-changes file: a Trace step with no number prints "NaN" (B8); a conflict inside a by-day family rings no cell (B3); the conflicts card names such a place by its stored field and key (B3); one cell pasted over a range writes one cell (B2).

---

## B1 · Columns held at the left and at the right

**Cards:** *B1 · Columns held at the left* (`collections-record-held-column`), *· dark* — states B1 · 1–6. *B1 · Columns held at the right* (`collections-record-held-column-right`), *· dark*, *· phone* — states B1 · 7–15. The pane both use is A6's.

Item 1 of the issue asks for the left. Holding at the right, the Hold menu and the rule for a narrow frame come from the review and the follow-up of 5 December, and are marked *beyond item 1*.

### Decisions

| "Yours" line | Decision |
|---|---|
| How held columns are told from those that scroll | **Nothing until something is under them, then an edge.** The edge is the one a phone's pinned title has today — a 1px `border.strong` rule on the held columns' inner side, through the group row, the header and every row — now on every frame. It is drawn only while a column is scrolled under it. No shadow. At the left that is from the first sideways scroll; at the right (*beyond item 1*) a Record wider than its frame has columns under the held ones from the start, so the edge is there at scroll 0 and goes at the far end. |
| What a group's label does when its columns scroll under | It stands over the part of its group still in view, clear of the held columns, as a phone's does today. Once that part is narrower than the label, **the label is dropped whole** and the group's rule runs on under the columns left. It comes back whole as the group returns. (Today's phone cuts it with an ellipsis; that is an engineer change.) |
| What a held column shows of its group (follow-up, point 4) | **Its group goes with it.** A held column's own segment of the group row is held at the same offset, with the group's label over the held columns of that group and the group's rule under it. The part of the group that scrolls is a segment of its own, under the same label, by the line above. So Status of SETUP, held at the left, keeps `SETUP` over it after Hall and Crew lead have scrolled under (B1 · 6). Where the held segment is narrower than the label, the label is dropped whole and the rule stays. The spec did not say this before: it is requirement **B1-20**. |
| Where a viewer holds and lets go a column | **In the Columns pane (A6), and only there.** A column's row takes a Hold button before its eye (`fa-thumbtack`), shown on the row under the pointer or the focus and always while the column is held. Where the Record lets a column be held at either end (*beyond item 1*), the button opens a menu of three — **Hold at the left · Hold at the right · Let go** — with the one in force checked. The header takes no control for it: one place. |
| How a range from a held cell into the scrolled ones reads | A range is its cells under the range wash (B2). The wash stops at the held edge on the held cell and starts again on the first column in view, so it reads as running on underneath — at either edge. The ring stays on the range's anchor. **The toolbar's status line says what is out of view:** the range's size and the columns under the held ones — by name while they are three or fewer, by their count past that. |
| A frame too narrow for both sides (follow-up, point 3) | **The scrolling columns keep 240px, and holds wait until there is room** — in a fixed order, like the toolbar's ladder. The rule is the next section. |
| A phone | A phone's frame keeps its pinned title and its pager exactly as today. Nothing else is held there, at either side; a viewer's holds are kept and come back on a wider frame. |

By default the select column and the title are held. The app may name others at the start (`hold.start`) and at the end (`hold.end`); a viewer may let any go, the title too, and that is kept with what they hide. Held columns keep the grid's order and stand together at their end: at the left the edge after the last, at the right the edge before the first.

### A frame too narrow for both sides

The rule, in order, as the toolbar's ladder is:

1. **The columns that scroll keep at least 240px** of the grid's width (`HELD_MIN_SCROLL`) — what a phone gives its paged columns beside its pinned title (390 less 150). The grid's width is the frame's less the panes and rails beside it: less 90 with both on their rails, less 318 with the Columns pane open.
2. **Counted:** the grid's width, less the select column, less every hold in force. The app's holds and a viewer's count alike.
3. **Holds let go one at a time until 240 is left:** the right side first, from its inside out — the column nearest the scrolling ones first, the one at the frame's edge last; then the left side, from its inside out; the title last; the select column never.
4. **A hold that has let go** scrolls in its own place, with no edge. It is still set: nothing stored changes, a viewer's choice or the app's.
5. **They come back in the reverse order**, each as soon as 240 would still be left with it. The rule reads only widths that a hold does not change, so it needs no margin and never flips.
6. **The Record says so in the Columns pane, where holds are made.** A hold in force wears the brand on its tint; a hold that waits stays pressed, hollow — the thumbtack in `fg.muted` inside a 1px `border.strong` edge — with `waits` beside it, and is named `Day plan · held at the right · waiting for a wider frame`. The pane's foot counts them (`2 holds wait for a wider frame`; with columns hidden too, `5 hidden · 2 holds wait`), and so does its rail's detail when it is collapsed (`1 hold waits`). Nothing is said in the grid, the toolbar or the footer.
7. **A phone's frame** (560 and under) takes no part: the pinned title and the pager.

With the columns on the cards — select 46, Press 168, Status 132 (a viewer's), and at the right Day plan 296 and Page 104:

| The grid's width | In force | Waiting | Left to scroll |
|---|---|---|---|
| 986 and over | Press, Status · Day plan, Page | — | the grid less 746 |
| 690 – 985 | Press, Status · Page | Day plan | the grid less 450 |
| 586 – 689 | Press, Status | Day plan, Page | the grid less 346 |
| 454 – 585 | Press | Status, Day plan, Page | the grid less 214 |
| under 454 | — | all four | the grid less 46 |

Drawn at 960 (grid 870: Day plan waits, 420 left — B1 · 13), at 640 (grid 550: Day plan, Page and Status wait, 336 left — B1 · 14), and at 960 with the pane open (grid 642: Day plan and Page wait, 296 left, and the pane saying so — B1 · 15).

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| Wide table, unscrolled | As today. No edge. | — | B1 · 1 |
| Scrolled sideways | Select column and title stay; the edge at the title's right side, through the group row, header and rows. | — | B1 · 2 |
| A group's label | Over the part of its group in view; then dropped whole. | `PROCESS INKS · KG` | B1 · 3 |
| Ring, range, note, lock, conflict on held cells | Each as on any cell. | strip `PRESS · PRESS 1` · `Hall 1 · A. Morgan · Running` · note `relined Dec 10` · lock `owned upstream` | B1 · 4 |
| A range across the edge | The wash on both sides of the edge; the status line. | `3 × 6 selected · Hall, Crew lead and Status are under the held columns` | B1 · 5 |
| Where a viewer holds; a held column's group | Hold on the rows of held columns, and on the row under the pointer. Status held: its segment of the group row held with it, `SETUP` over it. | Hold named `Hold Cyan` / `Status · held at the left` · group `SETUP` | B1 · 6 |
| Held at the right, unscrolled | The column at the frame's end; its edge on its left side, since columns are already under it. | header `DAY PLAN` · `PLANNED` `6 jobs` `Close day` · `OWNED` `upstream` · `CLOSED` `07:40` `Reopen` | B1 · 7 |
| Scrolled, held at both ends | Both edges. | — | B1 · 8 |
| Scrolled to the end | The right edge gone. | — | B1 · 9 |
| The ring; a range across the right edge | The ring on a right-held cell; the wash on both sides. | `3 × 9 selected · 6 columns are under the held columns` | B1 · 10 |
| Where a viewer holds at either end | The pane's Hold button opens a menu of three. | `Hold at the left` · `Hold at the right` (checked) · `Let go` · button named `Day plan · held at the right` | B1 · 11 |
| Phone | Nothing held at the right: the column pages last. | pager `Columns 16–17 of 17` | B1 · 12 |
| Too narrow for both · 960 | Day plan scrolls in its own place; Page held at the frame's end; Press and Status at the left. | rail detail `1 hold waits` | B1 · 13 |
| Narrower still · 640 | Press alone held; Status, Page and Day plan scroll. | rail detail `3 holds wait` | B1 · 14 |
| A hold set but not in force · 960, the pane open | The pane's Hold buttons: in force on the tint; waiting hollow, with the word beside it; the foot. | `waits` · button named `Day plan · held at the right · waiting for a wider frame` · foot `2 holds wait for a wider frame` | B1 · 15 |

### Measures

Edge: 1px `border.strong`, on the inner side of the last column held at the left and of the first held at the right, from the top of the group row to the foot of the last row; drawn only while a column is under it. Held cells: sticky at their offset from their side, above the cells that scroll (`z-index` 5, as the select column's cell today), on their row's own paper. Hold button: a 9px thumbtack in a 24 × 24 target; held, `brand.solid` on `brandTint`; waiting, `fg.muted` inside an inset 1px `border.strong` edge with no fill, `waits` 6 before it in the Pick panel's count voice (mono 10.5 / 500). Its menu: the theme's, hung bottom-start 8 under it. Group label: mono 9.5 / 600 at 0.14em (*as built*), never with an ellipsis. Left to scroll: 240 at least.

### Styles

```ts
// east-ui-components/src/theme/slot-recipes/record.ts
/** A held column's edge at the start side: as built for a phone's pinned title (PINNED_EDGE), now on every frame. */
const HELD_EDGE_START = PINNED_EDGE;   // borderInlineEnd 1px solid border.strong
/** …and at the end side. */
const HELD_EDGE_END = { borderInlineStartWidth: "1px", borderInlineStartStyle: "solid", borderInlineStartColor: "border.strong" } as const;
/** The least width the scrolling columns keep, px: holds go out of force before they have less (B1-21). */
export const HELD_MIN_SCROLL = 240;

/* The same four rules on groupSeg, headerCell and cell. On each cell of a hold in force the renderer sets
   `data-held` ("start" | "end"), its offset (`--record-held`: the widths of the held columns before it on that
   side) and, on the last held column at the start and the first at the end, `data-held-edge`; on the grid,
   `data-under-start` / `data-under-end` while a column is scrolled under that side. A hold out of force (B1-23)
   sets none of these. */
"&[data-held=start]": { position: "sticky", left: "var(--record-held)", zIndex: "5", background: "inherit" },
"&[data-held=end]":   { position: "sticky", right: "var(--record-held)", zIndex: "5", background: "inherit" },
"[data-under-start] &[data-held-edge=start]": HELD_EDGE_START,
"[data-under-end] &[data-held-edge=end]": HELD_EDGE_END,
/* `background: inherit` is the row's paper, as the select column's cell takes it today: hover, selection and the
   draft wash run through a held cell, and the cell's own states still draw over it. */
headerCell: { "&[data-held]": { background: "bg.surface" } },
groupSeg:   { "&[data-held]": { background: "bg.surface" } },

groupLabel: {
    /* Over the part of its group in view, clear of the held columns — as a phone's is today — and, where that part
       is narrower than the label, not drawn at all: never cut. The renderer measures the label once and sets
       `data-dropped`; the rule under it still runs. A held column's own segment (B1-20) is labelled the same way. */
    "&[data-dropped]": { visibility: "hidden" },
    /* Remove, for every frame: textOverflow "ellipsis" on this slot. */
},
```

```ts
// east-ui-components/src/theme/slot-recipes/pickPanel.ts — the pane's Hold control (A6's `control`), one state more
control: {
    /* …as in A6: a 9px icon in a 24px target; pressed, brand.solid on brandTint… */
    /* A hold that is set but not in force at this width (B1-25): still pressed, hollow. */
    "&[aria-pressed=true][data-waiting]": {
        background: "transparent", boxShadow: "inset 0 0 0 1px {colors.border.strong}", color: "fg.muted",
    },
},
/* `waits`, beside it, is the Pick panel's `count` as built: mono 10.5px / 500 in fg.muted. */
```

```ts
// e3-ui-components/src/record — the Record's option
/** Columns held as the grid scrolls sideways: at the start (the title, where left out) and at the end. */
hold?: { start?: readonly string[]; end?: readonly string[] };

// which holds are in force, from widths alone (B1-21 … B1-24)
function holdsInForce(grid: number, select: number, start: Held[], end: Held[]): { start: Held[]; end: Held[] } {
    const s = [...start], e = [...end];
    const scrolls = () => grid - select - sum(s) - sum(e);
    while (scrolls() < HELD_MIN_SCROLL && e.length > 0) e.shift();   // the right side, from its inside out
    while (scrolls() < HELD_MIN_SCROLL && s.length > 0) s.pop();     // then the left, from its inside out; the title last
    return { start: s, end: e };                                     // the select column never lets go
}
```

```ts
// e3-ui-components/src/record/messages.ts
holdColumn: ({ name }) => `Hold ${name}`,                                  // the pane's Hold, off
heldColumn: ({ name, side }) => `${name} · held at the ${side}`,             // on; side: "left" | "right"
heldWaiting: ({ name, side }) => `${name} · held at the ${side} · waiting for a wider frame`,
holdWaits: () => "waits",                                                   // beside a waiting hold
holdsWait: ({ n, count }) => `${count} ${plural(n, "hold waits", "holds wait")} for a wider frame`,   // the pane's foot
holdsWaitRail: ({ n, count }) => `${count} ${plural(n, "hold waits", "holds wait")}`,                  // the rail's detail
// its menu, where a column may be held at either end: the theme's Menu, bottom-start, 8px under the control —
// three menuitemradio lines, the one in force checked
holdAtLeft: () => "Hold at the left",
holdAtRight: () => "Hold at the right",
holdLetGo: () => "Let go",
rangeSelected: ({ rows, cols }) => `${rows} × ${cols} selected`,
rangeUnder: ({ rows, cols, columns }) => `${rows} × ${cols} selected · ${columns.length <= 3 ? list(columns) : `${columns.length} columns`} ${columns.length === 1 ? "is" : "are"} under the held columns`,
// Hall, Crew lead and Status are under the held columns · 6 columns are under the held columns
```

### Requirements

1. **B1-1** On every frame wider than a phone's, a Record wider than its frame holds its select column and its title column at the left as the grid scrolls sideways. A Record that fits its frame draws exactly as today.
2. **B1-2** The app may name other columns to hold at the start (`hold.start`). Held columns keep the grid's order and stand together at the left; the title is among them unless a viewer lets it go.
3. **B1-3** The group row and the header row hold with them: a held column's segment of the group row and its header cell are sticky at the same offsets.
4. **B1-4** No edge is drawn at scroll 0. While any column is scrolled under the held ones, a 1px `border.strong` edge is drawn at the last held column's inner side, through the group row, the header and every row. No shadow at any time.
5. **B1-5** A held cell shows its row's paper, so hover, selection and the draft wash run through it, and the ring, a range's wash, a note, a lock's Tag and the conflict ring draw on it as on any cell. Nothing that scrolls is ever drawn over a held cell, and the edge is never hidden by a cell's state.
6. **B1-6** A group's label is centred over the part of its group that is in view and clear of the held columns. When that part is narrower than the label, the label is not drawn; the group's rule still is. No group label is ever drawn with an ellipsis, on any frame.
7. **B1-7** A range may start on a held cell and run into the columns that scroll. Copy, paste and fill take the whole range, the columns out of view with it.
8. **B1-8** While a range stands the status line says its size (`rangeSelected`); while part of it is under the held columns it names those columns, or counts them past three (`rangeUnder`). Where the toolbar's row has no room for the words, the footer says them whole, as it does for any status today.
9. **B1-9** A column's row in the Columns pane has a Hold button: `aria-pressed`, named `holdColumn` / `heldColumn`. Pressing it holds the column or lets it go. The button shows on the row under the pointer or holding the focus, and always while pressed.
10. **B1-10** What a viewer holds and lets go is kept under the Record's storage key with what they hide (A6-12), and is no step of the history.
11. **B1-11** A phone's frame keeps its pinned title and its pager exactly as today; a viewer's holds do not apply there.
12. **B1-12** The app may name columns to hold at the end (`hold.end`). Any column may be named, an action column or a button column (B4) among them.
13. **B1-13** Columns held at the end keep the grid's order among themselves and stand together at the right. The group row and the header hold with them.
14. **B1-14** While any column is scrolled under them — which, for a Record wider than its frame, is so at scroll 0 — the edge is drawn on the inner side of the first column held there. At the far end of the scroll it is not drawn.
15. **B1-15** Everything required of a held cell holds at the right: the row's paper, every cell state, nothing drawn over it (B1-5); a group's label clear of it, dropped whole when it does not fit (B1-6); a range across its edge (B1-7, B1-8).
16. **B1-16** A column held at either end is its own cell unchanged. An action column's states, keys (Enter takes the next case), menu and form are the Sheet's; a button column's are B4's.
17. **B1-17** Where a Record lets a viewer hold at either end, the pane's Hold button opens a menu of three radio items — `holdAtLeft`, `holdAtRight`, `holdLetGo` — with the one in force checked. The button is pressed while the column is held at either end. The choice is kept (B1-10).
18. **B1-18** A paste or a fill over a range that includes action cells or button cells skips them and says so, in today's words for action cells and in B4-9's for button cells.
19. **B1-19** On a phone's frame nothing is held at the right: the column pages with the others.
20. **B1-20** A held column takes its group with it. The held columns of one group are one segment of the group row, sticky at their offsets, with the group's label over them by B1-6 and the group's rule under them. The columns of that group that scroll are a segment of their own, labelled by B1-6. This holds at either end.
21. **B1-21** While any hold is in force the columns that scroll have at least `HELD_MIN_SCROLL` (240px): the grid's width, less the select column, less every hold in force.
22. **B1-22** Where every hold would leave less, holds go out of force one at a time until 240 is left: the columns held at the end, from the one nearest the scrolling columns to the one at the frame's edge; then those held at the start, from the last back to the first, the title last. The select column is never let go. The app's holds and a viewer's are treated alike.
23. **B1-23** A hold out of force sets none of the held attributes: its column scrolls in its own place, draws no edge and takes no part in its side's offsets; the edge is on the last (or first) column still in force. Nothing stored changes (B1-10).
24. **B1-24** Holds come back in the reverse order, each as soon as 240 would still be left with it. The rule is worked again whenever the grid's width or a column's width changes — the frame, a pane opened or collapsed, a column hidden, shown, folded or unfolded, a hold set or let go — and reads nothing else.
25. **B1-25** In the Columns pane a hold set but not in force keeps `aria-pressed="true"` and sets `data-waiting`: hollow, `holdWaits` beside it, named `heldWaiting`. While any hold waits the pane's foot says `holdsWait` — or, where columns are hidden too, the hidden note, ` · `, then the short form `holdsWaitRail` — and the collapsed pane's rail says `holdsWaitRail` in its detail.
26. **B1-26** That a hold waits is said in the pane and on its rail and nowhere else. A viewer may let a waiting hold go, or set another, at any time.

---

## B2 · One value filled down a range

**Cards:** *B2 · Fill down* (`collections-record-fill`), *· dark*.

### Decisions

| "Yours" line | Decision |
|---|---|
| Whether the range takes a handle to drag | **No.** In a Record a click steps a cell and a drag grows a range, so a handle on the range's corner would put a third gesture on the same few pixels. A paste and ⌘D do the work, and both are keys a person already has. |
| How the cells just filled are shown | As what they are: drafts. Each filled cell takes the draft tint and its row the draft wash, *as built*, and the range stays selected over them. No flash and no state of their own. |
| How a range is shown (so a fill can be seen before and after) | *As built* a range selects its rows, rings only its anchor and draws no strip. *Proposed:* the range's own cells take the Sheet's range wash — the brand tint at 55% — so a person sees which cells a fill will write. |
| The notice's words | In the status line, built as a paste's is: what it did, the size, then how many were skipped and the first reason. `Filled 8×1 from clipboard` · `Filled down 5×4 from Press 1` · `… · 2 skipped — locked: owned upstream` · `Nothing filled — locked: owned upstream`. |

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| A range, one value on the clipboard | The range's rows selected; its cells washed; the ring on the anchor. | `Copied 1×1 to clipboard` (*as built*) | B2 · 1 |
| After the paste | Every cell of the range a draft; their rows on the draft wash. | `Filled 8×1 from clipboard` | B2 · 1 |
| One row pasted over four | Each row of the range written from the one row. | `Filled 4×4 from clipboard` | B2 · 2 |
| A block of any other size | As today, from the ring's cell. | `Pasted 3×2 from clipboard` (*as built*) | B2 · 2 |
| ⌘D | The first row unchanged; every row under it a draft. | `Filled down 5×4 from Press 1` | B2 · 3 |
| ⌘D on a range one row tall | Nothing changes. | `Select the rows under Press 1 to fill down` | B2 · 3 |
| Locked cells in the range | Locked cells keep their value and their Tag, and are no draft. | `Filled down 7×1 from Press 1 · 2 skipped — locked: owned upstream` | B2 · 4 |
| Nothing could be written | Nothing changes. | `Nothing filled — locked: owned upstream` | B2 · 4 |
| No handle | — | — | B2 · 5 |

In a notice, rows × columns is the size of what the gesture set out to fill — the range for a paste, the range less its first row for ⌘D — and "skipped" counts those of them it left as they were.

### Measures

Range wash: `brandTint` at 55% opacity over the cell's paper and under its words, on every cell of the range but the anchor. Anchor: the ring, *as built* (`bg.subtle` and the inset focus ring). Filled cell: `brandTint` (*as built*, `data-dirty`); its row the 8% warn wash (*as built*, `data-draft`). Status line: mono 11.5 in `fg.muted`, right-aligned in the row's slack (*as built*).

### Styles

```ts
// east-ui-components/src/theme/slot-recipes/record.ts
slots: [/* …as built… */ "rangeWash"],

/* A range's own cells: the Sheet's range wash, value for value (sheet.ts rangeWash) — but under the cell's
   words, so a value keeps its contrast. The renderer draws it as the first child of every cell in the range
   but the anchor, which keeps the ring. */
rangeWash: { position: "absolute", inset: "0", zIndex: "-1", background: "brandTint", opacity: "0.55", pointerEvents: "none" },
cell: {
    "&[data-in-range]": { isolation: "isolate" },           // so the wash stands over the cell's paper, under its words
    /* at a held edge the wash stops a pixel short, so the edge shows through it */
    "&[data-in-range][data-held-edge=start] > [data-slot=rangeWash]": { insetInlineEnd: "1px" },
    "&[data-in-range][data-held-edge=end] > [data-slot=rangeWash]": { insetInlineStart: "1px" },
},
/* Nothing else is new: a filled cell is a draft as any other — [data-dirty] brandTint, its row [data-draft]. */
```

```ts
// e3-ui-components/src/sheet/messages.ts — beside noticePasted, built the same way
noticeFilled: ({ rows, cols, n, skipped, wrote, why }) => (!wrote
    ? `Nothing filled${why !== undefined ? ` — ${why}` : ""}`
    : `Filled ${rows}×${cols} from clipboard${n > 0 ? ` · ${skipped} skipped — ${why}` : ""}`),
noticeFilledDown: ({ rows, cols, from, n, skipped, wrote, why }) => (!wrote
    ? `Nothing filled${why !== undefined ? ` — ${why}` : ""}`
    : `Filled down ${rows}×${cols} from ${from}${n > 0 ? ` · ${skipped} skipped — ${why}` : ""}`),
noticeFillNeedsRows: ({ from }) => `Select the rows under ${from} to fill down`,
// rows × cols is the size of what the gesture filled: the range for a paste, the range less its first row for ⌘D.
// `why` is cellRefused's, as a paste's: `locked: owned upstream`, `Cyan is read only`.
```

### Requirements

1. **B2-1** A paste of one cell over a range of more than one cell writes that value to every cell of the range.
2. **B2-2** A paste of one row over a range of more than one row writes that row to each row of the range, each value to its own column. Where the row is wider or narrower than the range, the paste lands as today.
3. **B2-3** A paste of a block of any other size lands as today, from the ring's cell, with today's notice.
4. **B2-4** ⌘D (Ctrl+D) on a range of two rows or more copies its first row into every row under it, column by column. On a range one row tall it changes nothing and says `noticeFillNeedsRows`.
5. **B2-5** Each of these is one step of the history: one Undo takes all of it back.
6. **B2-6** A cell that takes no edit — a locked cell, a read-only column, an action cell, a display cell, a folded group's stand-in — is left exactly as it was: its value, its Tag, and no draft.
7. **B2-7** After a fill the status line says `noticeFilled` or `noticeFilledDown`: the size, and where any cell was skipped, how many and the first reason in a paste's own words. Where nothing was written it says `Nothing filled` and the reason. It is a live region, as today.
8. **B2-8** After a fill the range stays selected and its anchor keeps the ring.
9. **B2-9** While a range stands, every cell of it but the anchor draws the range wash under its words; its rows are selected, as today. A filled cell draws the draft tint under the wash.
10. **B2-10** The range has no fill handle: nothing is drawn on its corner and no drag fills.

---

## B3 · A conflict ringed on a cell from data

**Cards:** *B3 · Conflict on a cell from data* (`collections-record-conflict-from-data`), *· dark*.

### Decisions

| "Yours" line | Decision |
|---|---|
| The card's line for a place inside a family from data | The card is unchanged in its parts. The row's name is where it is today, beside the mark, with Go to. **The place's label** — the eyebrow under it — reads as the grid heads the cell, widest first: **the group · the member · the day**: `PROCESS INKS · MAGENTA · SAT, DEC 12, 2026`. The day is worded as the day picker words it (A5). A column outside a family keeps its header alone, as today. |
| A conflict at a day the Record is not showing | No cell is ringed. The label ends **· NOT SHOWN**, in the warning ink, and the card's link reads **Go to Dec 12**: it moves the day picker (A5) to that day, where the cell is ringed. With no day picker in the toolbar the link stays **Go to** and the Record asks its page for the day. |
| What the group row or the header shows over a folded or hidden group | Nothing new. **Folded:** the stand-in's cell in the conflict's row wears the conflict ring (A7). **Hidden:** no cell is left to ring, so the toolbar's hidden chip says it — `1 hidden · ≠ 1 conflict` — and the pane's rail carries the dock's mark (A6). Either way the banner and the history's ≠ button count it and Save waits, *as built*; Go to unfolds the group, or shows the column, and puts the ring on the cell. |

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| A conflict on a cell from data | The conflict ring on the cell, over its draft's tint, on its row's draft wash; the banner; the history's ≠ button. | banner `CONFLICT` `1 of your changes conflicts with newer changes` `Choose` (*as built*) · cell title `Someone else changed this too — choose which version to keep` | B3 · 1 |
| The card's line | The conflicts card under the ≠ button. | head `Conflicts · 1` · row `Press 2` `Go to` · label `PROCESS INKS · MAGENTA · SAT, DEC 12, 2026` · `YOURS 10.6` `THEIRS 11.0` · `Changed since you started editing · was 10.2` · `Keep all mine` `Use all theirs` | B3 · 2 |
| At a day not shown | No ring; the row keeps its draft wash; the picker's trigger carries the pending dot. | label `PROCESS INKS · MAGENTA · SAT, DEC 12, 2026 · NOT SHOWN` · link `Go to Dec 12` | B3 · 3 |
| Under a folded group | The ring on the stand-in's cell. | cell `4 of 4`, title `Process inks · 1 conflict` | B3 · 4 |
| Under a hidden column | The chip's flag; the rail's mark. | `1 hidden · ≠ 1 conflict` | B3 · 4 |

### Measures

All *as built*: the conflict ring — an inset 1px `status.warn` edge and an inset 8px glow of the same at 45%, over the cell's own background; while the cell also holds the ring, the brand's 2px at its edge with the warn just inside. Card — 380 wide, centred 10 under the ≠ button; a conflict's block padded 12, 8 between its parts; the mark an 8px `status.warn` dot in a 14 slot; the label in the eyebrow voice (mono 10 / 600 at 0.14em, capitals, `fg.subtle`), inset 22; Yours and Theirs two 32 rows in one `border.strong` edge at radius 6. *Proposed:* `NOT SHOWN` in `fg.warning`, in the label's own voice.

### Styles

```ts
// east-ui-components/src/theme/slot-recipes/editConflicts.ts
label: {
    /* …as built: the eyebrow, at the label spacing, fg.subtle, inset 22px under the row's name… */
    /* The part that says the place is at a day not shown. */
    "& [data-not-shown]": { color: "fg.warning" },
},
/* Nothing else changes: mark, item, goTo, choices, choice, context and was are as built. */
```

```ts
// east-ui-components/src/editing/conflict-view.ts
// A place inside a family from data: its label's steps are the grid's own words for it —
//   [ the column group's label, the member's label, format.weekdayDate(day) ]
// in place of [ the field's stored name, the key ]. A column outside a family keeps its header alone.

// east-ui-components/src/editing/messages.ts
conflictNotShown: () => "not shown",                 // the label's last step, in fg.warning
conflictGoToDay: ({ day }) => `Go to ${day}`,       // day: month and day — `Go to Dec 12`
```

```tsx
// e3-ui-components/src/record/grid.tsx
// data-conflict on EVERY cell from data whose value a conflict changes at the Record's day: where the field
// holds its values by day, the conflict's day is compared with the Record's day (clock.tsx), and the cell found
// by the conflict's member key — not by the field alone. A conflict at another day sets it on no cell.
```

### Requirements

1. **B3-1** A conflict inside a family from data rings every cell from data whose value it changes at the Record's day — including where the field holds its values by day. The ring is `data-conflict`, the one every conflict wears; nothing about it is new.
2. **B3-2** A conflict at a day other than the Record's rings no cell.
3. **B3-3** The card's label for a place inside a family from data is: the column group's label, the member's label, the day — joined as the card joins a label's steps today, in the label's own voice. It never shows a stored field name or a key.
4. **B3-4** The day in the label is `format.weekdayDate`, the day picker's own wording.
5. **B3-5** Where the conflict's day is not the Record's day, the label ends with `conflictNotShown` in the warning ink, and the link reads `conflictGoToDay`. Pressing it changes the Record's day (through `onDayChange`), after which the cell is ringed and holds the ring.
6. **B3-6** The row's name, the mark, Yours and Theirs, what both began from, Keep all mine, Use all theirs, and everything that follows a choice are unchanged.
7. **B3-7** A conflict under a folded group sets `data-conflict` on the stand-in's cell in its row (A7-5). A conflict in a hidden column is said by the hidden chip and the pane (A6-13).
8. **B3-8** Go to on such a place unfolds the group, or shows the column, then puts the ring on the cell (A7-7, A6-14).
9. **B3-9** In every case the banner, the history's ≠ button and Save's hold are as today.

---

## B4 · The button cell

**Cards:** *B4 · Button cell* (`collections-record-button-cell`), *· dark* — states B4 · 1–14; *· phone* (`collections-record-button-cell-phone`) — states B4 · 15–16.

A column kind of its own, beside the action column. It draws one control in each row, with a label or an icon the app gives, and a press calls the app with the row's key — to open the press's page, say.

**Why the action column does not do this.** An action column calls nothing in the app: a case sets the row's state field and applies its updates. The only call a row makes into the app is its click, which any cell makes and nothing draws. So a row that opens another page has nothing to press; the button cell is that.

### Decisions

| "Yours" line | Decision |
|---|---|
| A button, a link or an icon | **A button, in the link's ink: the design system's ghost button at `xs`.** 26 tall, 8 at each side, 11.5 / 500, radius 6; no edge and no fill at rest, so a column of them stays quiet in a dense table; its words in `link`, the ink the app's text links wear, so it reads as *goes somewhere*. It is a `button`, not an anchor: it calls the app, and the app decides whether that is a page. The app gives a label, an icon, or both. **With both** — the form to prefer — the icon is 11px, 8 before the label. **With an icon alone** it is the ghost icon button at `xs` (26 × 26, a 14 icon, radius 4), its column 44 wide and centred with no words in its header; the app still gives the label, which is the control's name and its tooltip. |
| At rest | Transparent, `link`. Its label starts on its column header's left edge: the button's own 8 of padding is taken back. |
| Under the pointer | The ghost button's own hover: `bg.subtle` behind it, its ink one step darker, `link.hover`. The row's hover is the row's, unchanged. |
| Pressed | The button recipe's own press: the hover's fill and the control at 98% of its size while the pointer is down. Nothing more. |
| Focused | **The ring is the Record's, on the cell** — `bg.subtle` and the inset focus ring, as on any cell. The control draws no ring of its own and is no tab stop of its own: the grid is one stop and the arrow keys move the ring. **Enter presses it.** The strip names the control and the row, says what the app says it does, and gives the key: `OPEN · PRESS 2` · `Opens Press 2's page` · ⏎ `presses it`. |
| Disabled | Where the app says a row's control is off, and why: `fg.faint`, no hover, no press, `aria-disabled`; Enter does nothing. The reason is its title and, with the ring on its cell, the strip's words: `Press 2 has no page yet`. It takes no fill: a toolbar's disabled button is a grey block, and one of those in every row that is off would be the loudest thing in the column. |
| A row left without one | **An empty cell.** Nothing is drawn, and no dash: a dash says a value is missing, and nothing is. The ring passes over it as over any cell, the strip names its column, and Enter does nothing. |
| In the same table as an action column | The two read apart by ink and by shape. **The action cell** (*as built*) is about the row's state: its dot and word, a summary, then the next case as a flush half of the cell behind a rule, in `fg.strong`, and ▾ — a press sets the row's field, makes a draft and can be undone. **The button cell** has no state, no rule and no ▾: one control, in the link's ink, inside the cell's padding — a press calls the app, makes no draft and is no step of the history. |
| In a held column at either side, and in one that scrolls | The same cell everywhere. Held at the right it stands in the grid's order among the columns held there — on the cards after a held action column, at the frame's end — on its row's own paper. Held at the left it stands with the title, before the edge. Not held, it scrolls with the columns around it and passes under the held ones. It waits for room by B1's rule like any hold. |
| In a read-only Record | **Unchanged, and it still presses.** It edits nothing, so there is nothing for read-only to stop. The app turns a row's control off where it should be off. |
| A phone | It pages with the other columns, wherever the app put it; nothing is held at the right on a phone (B1-19). The control is 44 tall, as every button in a phone's main is (*as built*), so its target is 44; an icon alone is 44 × 44, centred. A tap presses it and leaves the ring on its cell; the strip names it and gives no key, as on any touch screen (*as built*). |

**What a press does, and does not.** It calls the app once with the row's key, typed as the row click's is. It moves the ring to its cell, as a press on any cell does. It does **not** fire the row's click — as a tick of the row's box and a press that steps a value do not, today; a press in the cell beside the control is a click on the row like any other. It makes no draft, takes no place in the history, and leaves Save as it was.

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| At rest | A column of them among the columns: one control a row, in the link's ink. | header `PAGE` · `Open` with `arrow-up-right-from-square` | B4 · 1 |
| Under the pointer | `bg.subtle` behind the control; `link.hover`. | — | B4 · 2 |
| Pressed | The same, at 98%. | — | B4 · 3 |
| Holding the ring | The Record's ring on the cell; the strip. | strip `OPEN · PRESS 2` · `Opens Press 2's page` · ⏎ `presses it` | B4 · 4 |
| Disabled | `fg.faint`; no hover. | title and strip `Press 2 has no page yet` | B4 · 5 |
| With a label | The label alone. | `Open` | B4 · 6 |
| With an icon alone | The icon button, centred in a 44 column; its tooltip under the pointer. | tooltip `Open` · named `Open Press 2` | B4 · 7 |
| With both | The icon, then the label. | `Open` | B4 · 8 |
| A row without one | An empty cell. | — | B4 · 9 |
| In the same table as an action column | The action cell and the button cell side by side. | `DAY PLAN` · `PLANNED` `6 jobs` `Close day` ▾ · `PAGE` · `Open` | B4 · 10 |
| Held at the right, beside a held action column | Day plan and Page held, Page at the frame's end; the edge on Day plan's left side. | — | B4 · 11 |
| Held at the left | Page with the title, before the edge. | — | B4 · 12 |
| In a column that scrolls | Page between Status and the inks, passing under the title. | — | B4 · 13 |
| In a read-only Record | Add and Delete off (*as built*); the button cells unchanged. | strip `Select a row to open it in the inspector` (*as built*) | B4 · 14 |
| Phone | The column in the pager's window; the control 44 tall; one row's control off, one row without. The ring on a cell after a tap. | pager `Columns 3–4 of 17` · strip `OPEN · PRESS 2` · `Opens Press 2's page` | B4 · 15 |
| Phone · an icon alone | The icon button 44 × 44, centred. | strip `OPEN · PRESS 3` · `Opens Press 3's page` | B4 · 16 |

### Measures

With a label: 26 tall, 8 at each side, the body face at 11.5 / 500 and line-height 1.15, radius 6, 8 between an 11px icon and the label; set 8 to the left so its words sit on the column's text edge. An icon alone: 26 × 26, a 14px icon, radius 4, centred in a 44 column. Ink: `link` at rest; `link.hover` under the pointer and pressed; `fg.faint` off. Fill: none at rest; `bg.subtle` under the pointer and pressed. Pressed: `scale(0.98)`. The cell: the grid's own padding and row height; the ring and the strip, *as built*. A phone: 44 tall; an icon alone 44 × 44.

### Styles

```ts
// east-ui-components/src/theme/slot-recipes/record.ts
slots: [/* …as built… */ "press"],

/* The button cell's control: the design system's ghost button at xs, in the link's ink. Composed in cells.tsx as
   [buttonRecipe({ variant: "ghost", size: "xs" }), styles.press] — 26px tall, 8px at each side, 11.5px / 500,
   radius md, 8px to its icon — or, for an icon alone,
   [iconButtonRecipe({ variant: "ghost", size: "xs" }), styles.press] — 26 × 26, radius sm. */
press: {
    color: "link",
    /* its label starts where its column's header does: the button's own 8px of padding, taken back */
    "&:not([data-icon-only])": { marginInlineStart: "-8px" },
    "& > svg": fontAwesomeSize("11px"),
    "&[data-icon-only] > svg": fontAwesomeSize("14px"),
    _hover: { background: "bg.subtle", color: "link.hover" },
    _active: { background: "bg.emphasized", color: "link.hover" },      // the recipe adds its own scale(0.98)
    /* the ring is the Record's, on the cell: the control draws no focus ring of its own */
    _focusVisible: { boxShadow: "none" },
    /* off: the faint ink and nothing else — not the recipes' 50% block, which in a cell reads as a faded value */
    "&:is(:disabled, [aria-disabled=true])": {
        background: "transparent", color: "fg.faint", opacity: 1, cursor: "default",
        _hover: { background: "transparent", color: "fg.faint" }, _active: { transform: "none" },
    },
    /* A phone's main: with a label it is 44px tall by the button recipe's own rule there. An icon alone is 44 × 44
       by its box: the icon button's halo would be cut by the rows above and below it, which are 45. */
    "[data-phone] &[data-icon-only]": { _coarse: { minWidth: "44px", minHeight: "44px" } },
},
/* The cell: nothing to step, nothing to edit; an icon-alone column is centred, as any centred cell is. */
cell: { "&[data-kind=button]": { cursor: "default" } },
```

```ts
// the column kind — beside `action`, among the kinds a Record's column may be
{ type: "button", value: {
    label: string;                                // the control's words; with an icon alone, its name and its tooltip
    icon?: string;                                // a Font Awesome solid name
    shows?: "label" | "icon" | "both";            // what is drawn: "both" where an icon is given, else "label"
    tip?: (row) => string;                        // what it does, for the strip — "Opens Press 2's page"
    when?: (row) => boolean;                      // false: the row is left without one
    disabled?: (row) => string | undefined;       // off for this row, and why — "Press 2 has no page yet"
    onPress: (key) => void;                       // the row's key, typed as onRowClick's is
} }
```

```ts
// e3-ui-components/src/record/messages.ts
buttonStripLabel: ({ label, name }) => `${label} · ${name}`,       // Open · Press 2
buttonStripKeys: () => "presses it",                                // after the strip's Enter key (see Symbols)
buttonName: ({ label, name }) => `${label} ${name}`,                // an icon alone: Open Press 2
// e3-ui-components/src/sheet/messages.ts — noticePasted, noticeFilled: button cells are counted as action cells are
//   … · 1 button cell skipped
```

### Requirements

1. **B4-1** A column may be of the kind `button`, beside `action`. It draws one control in each row: the column's label, its icon, or both (`shows`; both where an icon is given, the label where none is). The label is always given. A Record may have both kinds, and more than one of either.
2. **B4-2** A press on the control, or Enter with the ring on its cell, calls `onPress` once with the row's key, typed as `onRowClick`'s is. Nothing in the record changes: no draft, no step of the history, no change to Save or to the Inspector.
3. **B4-3** A press on the control does not call `onRowClick`; a press elsewhere in its cell does, as on any cell. A press on the control moves the ring to its cell and `onSelect` hears it, as for any press.
4. **B4-4** The control is the ghost button at `xs` in `link` — with an icon alone, the ghost icon button at `xs`. No edge and no fill at rest; under the pointer `bg.subtle` and `link.hover`; pressed, the recipe's `scale(0.98)` as well.
5. **B4-5** With a label, the control's words start on its column header's left edge. With an icon alone the column is 44 wide, the control is centred, the header cell draws no words, and the column's label is the control's name with the row's (`buttonName`: `Open Press 2`) and its tooltip.
6. **B4-6** The ring on its cell is the Record's ring. The control draws no focus ring and is no tab stop of its own. With the ring on its cell the strip says `buttonStripLabel`, then the column's `tip` for the row, then — under a fine pointer — the Enter key and `buttonStripKeys`.
7. **B4-7** Where `disabled(row)` gives a reason the control is `aria-disabled="true"`, is drawn in `fg.faint`, takes no hover and no press, and Enter does nothing. The reason is the control's title and, with the ring on its cell, the strip's words.
8. **B4-8** Where `when(row)` is false the cell is empty: nothing is drawn, no dash, and Enter does nothing. The ring passes over it as over any cell.
9. **B4-9** The cell takes no edit. Typing opens no editor; Delete clears nothing; a paste or a fill over it skips it and the notice counts it (`· 1 button cell skipped`); a copy of a range across it carries an empty field in its place, and a copy of it alone copies nothing.
10. **B4-10** The column stands where the app declares it, in the grid's order, inside a column group or outside one. It has no default place.
11. **B4-11** It may be held at the left or at the right, by the app or by a viewer, as any column is (B1-2, B1-12, B1-17), and waits for room by the same rule (B1-22). Held, it is on its row's paper with its control unchanged (B1-16).
12. **B4-12** To the Columns pane it is a column like any other: listed under its header, hidden, shown and held there.
13. **B4-13** In a read-only Record the cell is unchanged and presses.
14. **B4-14** On a phone's frame the column pages with the others; the control is 44 tall, an icon alone 44 × 44; a tap presses it; the strip shows no key.
15. **B4-15** Nothing of the action cell is borrowed: no state word, no rule, no ▾, no menu and no form.

---

## B5 · An action taken on the ticked rows

**Cards:** *B5 · Action on ticked rows* (`collections-record-ticked-actions`), *· dark*, *· phone*.

### Decisions

| "Yours" line | Decision |
|---|---|
| Where the cases are offered | **In the toolbar, which stays as it is.** *As built*, with rows ticked the status line says `6 selected of 10` and Delete comes on. *Proposed:* the action column's cases that every ticked row is offered stand in the toolbar before Add and Delete, in the column's own order — the same outline button, each with the case's icon and verb; a form's verb ends in … as it does in the cell. No case is filled or tinted. |
| How the toolbar folds with it | By the toolbar's own ladder and nothing else. After the rail, the count and Add and Delete (*as built*), the cases fold at rank 13: the first to its icon (its verb the tooltip), and a case with no icon, and every case past the first, into the **More** menu (A8's). The status line gives way first; the footer then says its words whole, as it does today. |
| How it says how many rows it will act on | The status line — `6 selected of 10` — and, for a case with a form, the form's head: **HOLD · 6 PRESSES**, in the Record's word for its rows. The count includes ticked rows a long table has scrolled away from. |
| How the rows that cannot act are said, before and after | **Before:** nothing is taken while any ticked row may not act (the range's rule, *as built*). The cases stay in their places, off. The status line adds `· 2 can't act`, and the footer's line names each row with the reason its own cell gives, and offers **Untick these 2**. **After** unticking them and taking the case: the status line says what was done, `Closed 4 presses`; the cells are drafts; the ticks stay, and the toolbar now offers what those rows are offered next. |
| Nothing that every ticked row is offered | No case is drawn. The status line says so: `2 selected of 10 · nothing is offered to every ticked press`. Delete stays. |
| The look of a ⇧-click's run of ticks | None of its own. Every row of the run takes the ticked look at once — `bg.subtle` and the box on — and the box clicked keeps the focus ring. |
| A phone's frame | A phone draws no select column, so ticked rows do not reach it. An action is taken a row at a time, *as built*: a tap on a row's action cell opens the Sheet's action bar in the bottom container. |

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| Rows ticked | Cases before Add and Delete; the header's box mixed. | status `6 selected of 10` · `Close day` · `Hold…` | B5 · 1 |
| A case with a form | The Sheet's action form, hung from the case. | head `HOLD · 6 PRESSES` · fields `REASON`, `UNTIL` · foot `Sets On hold · ink delivery` · `Cancel` · `Hold` | B5 · 2 |
| Some can't act — before | Cases off; the status line; the footer's line. | status `6 selected of 10 · 2 can't act` · footer `2 can't act · Press 4: read only · Press 8: waiting on ink · Untick these 2` · short form `2 can't act · Untick these 2` | B5 · 3 |
| — after | Cells drafts; ticks kept; the next cases. | status `Closed 4 presses` · `Reopen` | B5 · 3 |
| Nothing in common | No case. | status `2 selected of 10 · nothing is offered to every ticked press` | B5 · 4 |
| A ⇧-click's run | The run ticked; the clicked box focused. | status `5 selected of 10 · …` | B5 · 4 |
| Folded, 640 | The first case its icon; More; the footer says the status whole. | icon named `Close day` · More named `More` · footer `6 selected of 10` | B5 · 5 |
| Phone | One row at a time: the action bar. | `DAY PLAN · PRESS 3` · `PLANNED` · `Close day` · `Hold…` · `Sets Closed · 14:02` | B5 · 6 |

The reasons a row can't act are the ones its action cell's strip gives today: `read only`; `fill Crew lead first`; the app's own reason for a blocked case (`waiting on ink`); `nothing further to take`.

### Measures

Cases: the outline `sm` button, 28 tall, 12.5 / 500, 12 at each side, 8 to a 12.5 icon, radius 6 — Add's own; 8 between cases, 12 to Add. Off: `bg.subtle` behind, `fg.muted`, at 50% (*as built* for a disabled button). The form, *as built*: 320 wide; head padded 8 12 — the verb and count in mono 10 / 600 at 0.14em capitals; fields 32 tall under eyebrow labels, 12 apart; foot padded 8 12 on `bg.canvas` — what it sets in mono 10.5 `fg.muted`, then two outline `xs` buttons. The form hangs from its case as from a cell: its left 24 left of the control's centre, 10 under it. The footer's line, *as built*: an 8px dot, mono 10.5 `fg.muted`, its strong part 600 in `fg`, its link 500 in `brand.solid`.

### Styles

```tsx
// e3-ui-components/src/record/toolbar.tsx — no new style: Add's and Delete's own recipes
const caseButton = [buttonRecipe({ variant: "outline", size: "sm" }), styles.action];   // 28px, icon + verb
const caseIcon   = [iconRecipe({ variant: "outline", size: "sm" }), styles.action];     // 28 × 28, the verb its tip

const casesItem: ToolbarItem | undefined = ticked === 0 || offered === undefined ? undefined : {
    key: "record-cases",
    side: "end",
    forms: [
        <Box css={styles.actions} role="group" aria-label={m.casesGroup({ column, noun })}>
            {offered.map((c) => <RecordCase css={caseButton} case={c} label={caseLabel(c)} disabled={cant > 0} />)}
        </Box>,
        <Box css={styles.actions} role="group" …>      {/* the first case its icon, the rest in More (A8's ChipMenu) */}
            <RecordCase css={caseIcon} case={offered[0]} …/> <ChipMenu bare icon={faEllipsis} label={words.more()}>…</ChipMenu>
        </Box>,
    ],
    rank: RECORD_RANK.cases,            // 13
    phone: { form: null },              // a phone draws no select column
};
// offered: rangeOffer(tickedRows, actionKey) — the Sheet's own rule: what every row is offered, none while a
// row may not act. caseLabel is the cell's: a form's verb ends in "…".
// A case with a form: openForm(first, key, c, anchor = its button, "next", tickedRows) — the Sheet's action
// form, which hangs from its control as it does from a cell's.
```

```ts
// e3-ui-components/src/record/messages.ts
selected: ({ count, of }) => `${count} selected of ${of}`,                                   // as built
selectedCant: ({ count, of, cant }) => `${count} selected of ${of} · ${cant} can't act`,
selectedNothing: ({ count, of, noun }) => `${count} selected of ${of} · nothing is offered to every ticked ${noun.singular}`,
casesGroup: ({ column, noun }) => `${column} · ticked ${noun.plural}`,
cantAct: ({ cant }) => `${cant} can't act`,                                                  // the footer line's strong part
cantActRow: ({ name, why }) => `${name}: ${why}`,      // why: the strip's words — read only · fill Crew lead first · the app's reason
cantActShort: ({ cant }) => `${cant} can't act`,
untickThese: ({ cant }) => `Untick these ${cant}`,
severalRows: ({ count, noun }) => `${count} ${noun.plural}`,    // the name a form's head and a taken action's notice use
// so, with the Sheet's own words: actionFormEyebrow → `Hold · 6 presses`, noticeActionTaken → `Closed 4 presses`
```

```ts
// the footer's line (builderFooterLine), as built: data-loading-line="note" — a still, neutral dot — then
// strong · text · sep · the line's link.   ● 2 can't act · Press 4: read only · Press 8: waiting on ink · Untick these 2
```

### Requirements

1. **B5-1** The select column shows wherever the Record has an action column (as well as where it shows today), and never on a phone.
2. **B5-2** With one or more rows ticked and an action column present, the toolbar offers the cases every ticked row is offered — the range's rule, `rangeOffer`, over the ticked rows — before Add and Delete, in the column's order. With no row ticked they are not drawn.
3. **B5-3** A case is the outline `sm` button with the case's icon and label; a form case's label ends in `…`; a choice case draws its caret and opens its reasons as a menu, as in the cell.
4. **B5-4** Pressing a button case takes it on every ticked row as one step of the history. Pressing a form case opens the action form once, hung from the case's button; its head reads `<verb> · <count> <rows>`; its answer goes to every ticked row as one step. Escape or Cancel takes nothing.
5. **B5-5** Ticked rows that are not on screen are among the rows acted on, and the counts include them.
6. **B5-6** While any ticked row may not act (it is offered nothing, is blocked, is incomplete, is owned, or the Record is read only), no case can be taken: every case is disabled, the status line reads `selectedCant`, and the footer's line names the rows that can't act with their reasons and offers `untickThese`. It fits its full text, then its short form, then its dot and link.
7. **B5-7** `Untick these <n>` unticks exactly those rows. The cases then come on.
8. **B5-8** Where the ticked rows may all act but share no case, no case is drawn and the status line reads `selectedNothing`.
9. **B5-9** After a case is taken: the status line says the action's own notice with the rows counted (`Closed 4 presses`); the cells are drafts; **the ticks stay**; and the toolbar offers what the ticked rows are now offered.
10. **B5-10** If a ticked row stopped being able to act while a form was open, nothing is taken and the status line says so in the refused tone: `Hold could not be taken — Press 6: nothing further to take`.
11. **B5-11** A ⇧ click on a box ticks every row from the last box ticked to it; on a ticked box it unticks that run. The rows take the ticked look together; the clicked box keeps the focus.
12. **B5-12** The cases are one toolbar item at rank 13 with two forms: labelled; then the first case as an icon button with the rest in More. Delete, Add and the history fold as today.
13. **B5-13** Delete acts on the ticked rows exactly as today.

---

## B8 · A Trace step with no value

**Cards:** *B8 · Trace empty step* (`display-data-trace-empty-step`), *· dark*; *B8 · Trace empty step · in a Record* (`display-data-trace-empty-step-record`), *· dark* — states B8 · 1–11 and B8 · 12.

### Decisions

| "Yours" line | Decision |
|---|---|
| What an empty step draws | **The paper, inside the step's own edge.** No fill and no figure; the step's 1px edge — which every step has, transparent on a measured step and dashed on a predicted one — drawn solid in the strong rule. The same at every scale (brand, categorical, diverge) and every density (comfortable 46 × 34, compact 30 × 22, condensed 15 × 15), and in a Record's row (compact, 22 tall). |
| How it is told from a predicted step and from a low value | A low value has a fill (the ramp's first step) and no edge. A predicted step has a fill, a dashed edge in its ramp's last step, and an italic figure. An empty step has no fill, a solid neutral edge, and no figure. It is the same whether it falls among measured or predicted steps: it was neither. |
| Its hover's words | A step's hover is its title, as every step's is today. For an empty step: the step's label, the track's name, then **no value** — `Dec 6 · Press 2 · no value`; in a Record's row, where the track is unnamed, `Dec 5 · no value`. |

### States and words

| State | What draws | Words (the step's title) | Card |
|---|---|---|---|
| Measured (*as built*) | A fill by level; its figure. | `Dec 3 · Press 2 41.2 · measured` | B8 · 1–9 |
| Predicted (*as built*) | A lighter fill; a dashed edge; an italic figure. | `Dec 9 · Press 2 40.5 · predicted` | B8 · 1–9 |
| Empty | No fill; a solid 1px edge; no figure. | `Dec 6 · Press 2 · no value` | B8 · 1–9 · under the pointer, B8 · 10 · among measured and among predicted, B8 · 11 |
| In a Record's row | The same, 22 tall, across the cell. | `Dec 5 · no value` | B8 · 12 |
| A row with no series (*as built*) | The absent mark. | `—` | B8 · 12 |

B8 · 1–3 are comfortable (46 × 34) on the brand, categorical and diverging scales; B8 · 4–6 compact (30 × 22); B8 · 7–9 condensed (15 × 15).

### Measures

The step keeps its width, its height, its radius and its place, so the steps after it stay under their days. Edge: 1px, solid, `border.strong`, inside the step's box (the step's `::after`, as a predicted step's edge is). Background: none — the paper, or in a Record the row's own paper, shows through.

### Styles

```ts
// east-ui-components/src/theme/slot-recipes/trace.ts
step: {
    /* …as built: its fill by [data-level], its ::after edge transparent, dashed in --t-edge once predicted… */

    /* A step with no value: the paper, inside the step's own edge — solid, in the strong rule. Written AFTER
       the [data-predicted] rules, so no `future` makes it dashed, hatched or faded. */
    "&[data-empty]": {
        background: "transparent",
        backgroundImage: "none",
        "&::after": { borderStyle: "solid", borderColor: "border.strong" },
    },
},
```

```tsx
// east-ui-components/src/display/trace/index.tsx
const finite = values.filter(Number.isFinite);
const min = domain?.min ?? Math.min(...finite);          // today one NaN makes both NaN, and every level with them
const max = domain?.max ?? Math.max(...finite);
…
const empty = !Number.isFinite(v);
const named = track.name.length === 0 ? "" : track.name;
const title = empty
    ? [axis?.[i], named, words.noValue()].filter(Boolean).join(" · ")           // Dec 6 · Press 2 · no value
    : `${axis?.[i] ? `${axis[i]} · ` : ""}${named ? `${named} ` : ""}${words.tick(v)} · ${isFuture ? "predicted" : "measured"}`;   // as built
<ChakraBox css={styles.step} title={title}
    data-empty={empty ? "" : undefined}
    data-level={empty ? undefined : level} data-side={empty ? undefined : side}
    data-series={series > 0 ? series : undefined}
    data-predicted={!empty && isFuture ? "" : undefined}>
    {!empty && <ChakraBox as="span" css={styles.value}>{words.tick(v)}</ChakraBox>}
</ChakraBox>

// words
noValue: () => "no value",
```

### Requirements

1. **B8-1** A step whose value is not a finite number (NaN, ±Infinity, absent) draws empty: no fill, no figure, a solid 1px `border.strong` edge. "NaN" is never printed.
2. **B8-2** It keeps its place and its size at every density, so every later step stays under its own label and the now-line does not move.
3. **B8-3** It carries no level, no side and no predicted state, whichever side of the now-line it is on and whatever `future` is set.
4. **B8-4** A track's range — its minimum, maximum and midpoint — is taken over its finite values only, so one empty step never changes any other step's fill. A track with no finite value draws every step empty.
5. **B8-5** Its title is the step's label, the track's name (where it has one), then `no value`, joined with ` · `; it says neither measured nor predicted.
6. **B8-6** The same holds in a Record's trace column. A row with no series at all still shows the column's absent words, as today.
