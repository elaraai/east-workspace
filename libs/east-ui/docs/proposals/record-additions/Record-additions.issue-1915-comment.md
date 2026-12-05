# Record additions — B1, B2, B3, B4, B5, B8 (design spec for #1915)

Six of the ten additions. The cards are on the Design canvas **Record additions**: B1–B5 on the page *Components · Collections*, B8 on *Components · Display*. Each has a wide card (1280) and the same card in dark; B4 and B5 also have a phone card (390 × 844).

**How to read this.** Every part that exists today is drawn as the running app draws it (measured on the showcase on 5 December 2026, and read from the recipes at `3e7d147`), and is marked *as built*. Everything new is marked *proposed*. For each addition: what was decided for every "Yours" line, every state with the words it prints, the measures, the literal styles in the recipes' own terms, and numbered requirements a developer can test against. Styles name the semantic tokens the recipes use; `Record-additions.style-changes.md` maps them to the design-system variables on the cards and lists every engineer change as current → target.

Two rules hold throughout: no dialogs and no toasts; and no text is ever cut inside a word — a line shows its full text, then a shorter form, then drops a part whole.

**Four known defects are designed out here**, each listed as an engineer change in the style-changes file: a Trace step with no number prints "NaN" (B8); a conflict inside a by-day family rings no cell (B3); the conflicts card names such a place by its stored field and key (B3); one cell pasted over a range writes one cell (B2).

---

## B1 · A column held at the left

**Cards:** *B1 · Held column* (`collections-record-held-column`), *· dark*. The pane it uses is A6's.

### Decisions

| "Yours" line | Decision |
|---|---|
| How held columns are told from those that scroll | **Nothing until something is under them, then an edge.** The edge is the one a phone's pinned title has today — a 1px `border.strong` rule at the held columns' inner side, through the group row, the header and every row — now on every frame. It is drawn only while a column is scrolled under it. No shadow. |
| What a group's label does when its columns scroll under | It stands over the part of its group still in view, clear of the held columns, as a phone's does today. Once that part is narrower than the label, **the label is dropped whole** and the group's rule runs on under the columns left. It comes back whole as the group returns. (Today's phone cuts it with an ellipsis; that is an engineer change.) |
| Where a viewer holds and lets go a column | **In the Columns pane (A6), and only there.** A column's row takes a Hold button before its eye (`fa-thumbtack`), shown on the row under the pointer or the focus and always while the column is held. The header takes no control for it: one place. |
| How a range from a held cell into the scrolled ones reads | A range is its cells under the range wash (B2). The wash stops at the held edge on the held cell and starts again on the first column in view, so it reads as running on underneath. The ring stays on the range's anchor. **The toolbar's status line says what is out of view:** the range's size and the columns under the held ones — by name while they are three or fewer, by their count past that. |

By default the select column and the title are held. The app may name others (`hold.start`); a viewer may let any go, the title too, and that is kept with what they hide. Held columns keep their order and stand together at the left, the edge after the last.

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| Wide table, unscrolled | As today. No edge. | — | B1 · 1 |
| Scrolled sideways | Select column and title stay; the edge at the title's right side, through the group row, header and rows. | — | B1 · 2 |
| A group's label | Over the part of its group in view; then dropped whole. | `PROCESS INKS · KG` | B1 · 3 |
| Ring, range, note, lock, conflict on held cells | Each as on any cell. | strip `PRESS · PRESS 1` · `Hall 1 · A. Morgan · Running` · note `relined Dec 10` · lock `owned upstream` | B1 · 4 |
| A range across the edge | The wash on both sides of the edge; the status line. | `3 × 6 selected · Hall, Crew lead and Status are under the held columns` | B1 · 5 |
| Where a viewer holds | Hold on the rows of held columns, and on the row under the pointer. | Hold named `Hold Cyan` / `Status · held at the left` | B1 · 6 |

### Measures

Edge: 1px `border.strong`, on the inner side of the last held column, from the top of the group row to the foot of the last row; drawn only while a column is under it. Held cells: sticky at their offset, above the cells that scroll (`z-index` 5, as the select column's cell today), on their row's own paper. Hold button: a 9px thumbtack in a 24 × 24 target; held, `brand.solid` on `brandTint`. Group label: mono 9.5 / 600 at 0.14em (*as built*), never with an ellipsis.

### Styles

```ts
// east-ui-components/src/theme/slot-recipes/record.ts
/** A held column's edge at the start side: as built for a phone's pinned title (PINNED_EDGE), now on every frame. */
const HELD_EDGE_START = PINNED_EDGE;   // borderInlineEnd 1px solid border.strong
/** …and at the end side (B4). */
const HELD_EDGE_END = { borderInlineStartWidth: "1px", borderInlineStartStyle: "solid", borderInlineStartColor: "border.strong" } as const;

/* The same four rules on groupSeg, headerCell and cell. The renderer sets, on each held cell, `data-held`
   ("start" | "end"), its offset (`--record-held`, px from that side: the widths of the held columns before it),
   and `data-held-edge` on the last held column at the start and the first at the end; and on the grid,
   `data-under-start` / `data-under-end` while a column is scrolled under that side. */
"&[data-held=start]": { position: "sticky", left: "var(--record-held)", zIndex: "5", background: "inherit" },
"&[data-held=end]":   { position: "sticky", right: "var(--record-held)", zIndex: "5", background: "inherit" },
"[data-under-start] &[data-held-edge=start]": HELD_EDGE_START,
"[data-under-end] &[data-held-edge=end]": HELD_EDGE_END,
/* `background: inherit` is the row's paper, as the select column's cell takes it today: hover, selection and the
   draft wash run through a held cell, and the cell's own states ([data-dirty], [data-active], the conflict ring,
   the range wash) still draw over it. The header row's and the group row's held cells take bg.surface. */
headerCell: { "&[data-held]": { background: "bg.surface" } },
groupSeg:   { "&[data-held]": { background: "bg.surface" } },

groupLabel: {
    /* Over the part of its group in view, clear of the held columns — as a phone's is today — and, where that part
       is narrower than the label, not drawn at all: never cut. The renderer measures the label once
       (`--record-group-label`) and sets `data-dropped`; the rule under it still runs. */
    "&[data-dropped]": { visibility: "hidden" },
    /* Remove, for every frame: textOverflow "ellipsis" on this slot. */
},
```

```ts
// e3-ui-components/src/record/messages.ts
holdColumn: ({ name }) => `Hold ${name}`,                                  // the pane's Hold, off
heldColumn: ({ name, side }) => `${name} · held at the ${side}`,             // on; side: "left" | "right"
holdAtLeft: () => "Hold at the left",                                       // its menu (B4)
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

## B4 · Columns held at the right (in place of "a button in a row")

**Cards:** *B4 · Columns held at the right* (`collections-record-held-column-right`), *· dark*, *· phone*.

At the reviewer's direction this addition was reworked: rather than a new kind of column that draws one button a row, **a column may be held at the right end as well as the left**, and the row's control is the action cell the Record already draws. The brief's questions are answered by that cell.

### Decisions

| "Yours" line | Decision |
|---|---|
| A button, a link or an icon | The Sheet's **action cell**, *as built*: the row's state, its summary, then the offer's first case as a flush button in the cell (its icon and its verb), and ▾ for the rest. A Record already draws this cell in an action column; no new kind of column is needed. |
| Its rest, hover, pressed, focused and disabled states | The action cell's own, *as built*: at rest transparent inside the cell's rules; under the pointer and while held `bg.subtle`; the ring on its cell is the Record's ring, and Enter takes the next case; where the row may not act the button is drawn in `fg.faint` and takes no hover. |
| A row left without one | The state alone, with no next half and no ▾ (*as built* for an owned row or one offered nothing). |
| Where the column sits, and whether it may be held | Where the app declares it. **It may be held at the left (B1) or at the right**; an action column is the usual one at the right, so the row's button stays in view as the grid scrolls. |
| How it reads in a read-only Record | The state alone (*as built*). |
| A phone | Nothing is held at the right on a phone: the column pages with the others, its cell the state over its summary; a tap opens its cases in the bottom container, the Sheet's action bar (*as built*). |

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| Held at the right, unscrolled | The column at the frame's end; its edge on its left side, since columns are already under it. | header `DAY PLAN` · `PLANNED` `6 jobs` `Close day` · `OWNED` `upstream` · `CLOSED` `07:40` `Reopen` | B4 · 1 |
| Scrolled, held at both ends | Both edges. | — | B4 · 2 |
| Scrolled to the end | The right edge gone. | — | B4 · 3 |
| The ring; a range across the right edge | The ring on a right-held cell; the wash on both sides. | `3 × 9 selected · 6 columns are under the held columns` | B4 · 4 |
| Where a viewer holds | The pane's Hold button opens a menu of three. | `Hold at the left` · `Hold at the right` ✓ · `Let go` · button named `Day plan · held at the right` | B4 · 5 |
| Phone | The column pages last. | pager `Columns 16–17 of 17` | B4 · 6 |

### Measures

The held edge at the right: 1px `border.strong` on the inner (left) side of the first column held there, through the group row, the header and the rows; drawn only while a column is under it. Action cell, *as built*: state — an 8px dot and its word, mono 10.5 / 600 at 0.1em in capitals, in its tone; summary 12.5 in `fg.muted`; the next case 112 wide, the cell's full height, behind a `border.subtle` rule, 12.5 / 500 with a 14 icon slot; ▾ 24 wide. Menu: the theme's, hung bottom-start 8 under the Hold button.

### Styles

```ts
// the styles are B1's: [data-held=end], HELD_EDGE_END, [data-under-end]. Nothing more.

// e3-ui-components/src/record — the Record's option
/** Columns held as the grid scrolls sideways: at the start (the title, where left out) and at the end. */
hold?: { start?: readonly string[]; end?: readonly string[] };
```

```tsx
// The pane's Hold control (A6, B1), where the Record lets a column be held at either end: the theme's Menu,
// hung bottom-start, 8px under it — three menuitemradio lines, the one in force checked.
<Menu>
    <MenuItemRadio checked={side === "start"}>{m.holdAtLeft()}</MenuItemRadio>
    <MenuItemRadio checked={side === "end"}>{m.holdAtRight()}</MenuItemRadio>
    <MenuItemRadio checked={side === undefined}>{m.holdLetGo()}</MenuItemRadio>
</Menu>
```

### Requirements

1. **B4-1** The app may name columns to hold at the end (`hold.end`). Any column may be named, an action column among them.
2. **B4-2** Columns held at the end keep the grid's order among themselves and stand together at the right. The group row and the header hold with them.
3. **B4-3** While any column is scrolled under them — which, for a Record wider than its frame, is so at scroll 0 — the edge is drawn on the inner side of the first column held there. At the far end of the scroll it is not drawn.
4. **B4-4** Everything B1 requires of a held cell holds at the right: the row's paper, every cell state, nothing drawn over it (B1-5); a group's label clear of it, dropped whole when it does not fit (B1-6); a range across its edge (B1-7, B1-8).
5. **B4-5** An action column held at the right is the action cell unchanged: its states, its keys (Enter takes the next case), its menu and its form are the Sheet's.
6. **B4-6** Where a Record lets a viewer hold at either end, the pane's Hold button opens a menu of three radio items — `holdAtLeft`, `holdAtRight`, `holdLetGo` — with the one in force checked. The button is pressed while the column is held at either end. The choice is kept (B1-10).
7. **B4-7** A paste or a fill over a range that includes action cells skips them and says so in today's words.
8. **B4-8** On a phone's frame nothing is held at the right: the column pages with the others.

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

**Cards:** *B8 · Trace empty step* (`display-data-trace-empty-step`), *· dark*; *B8 · Trace empty step · in a Record* (`display-data-trace-empty-step-record`), *· dark*.

### Decisions

| "Yours" line | Decision |
|---|---|
| What an empty step draws | **The paper, inside the step's own edge.** No fill and no figure; the step's 1px edge — which every step has, transparent on a measured step and dashed on a predicted one — drawn solid in the strong rule. The same at every scale (brand, categorical, diverge) and every density (comfortable 46 × 34, compact 30 × 22, condensed 15 × 15), and in a Record's row (compact, 22 tall). |
| How it is told from a predicted step and from a low value | A low value has a fill (the ramp's first step) and no edge. A predicted step has a fill, a dashed edge in its ramp's last step, and an italic figure. An empty step has no fill, a solid neutral edge, and no figure. It is the same whether it falls among measured or predicted steps: it was neither. |
| Its hover's words | A step's hover is its title, as every step's is today. For an empty step: the step's label, the track's name, then **no value** — `Dec 6 · Press 2 · no value`; in a Record's row, where the track is unnamed, `Dec 5 · no value`. |

### States and words

| State | What draws | Words (the step's title) | Card |
|---|---|---|---|
| Measured (*as built*) | A fill by level; its figure. | `Dec 3 · Press 2 41.2 · measured` | B8 · each scale and density |
| Predicted (*as built*) | A lighter fill; a dashed edge; an italic figure. | `Dec 9 · Press 2 40.5 · predicted` | same |
| Empty | No fill; a solid 1px edge; no figure. | `Dec 6 · Press 2 · no value` | same; hover; measured and predicted |
| In a Record's row | The same, 22 tall, across the cell. | `Dec 5 · no value` | B8 · in a Record |
| A row with no series (*as built*) | The absent mark. | `—` | B8 · in a Record |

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
