# Record additions — style changes

The change list for the ten Record additions (A5–A8 for #1844; B1–B5 and B8 for #1915). The decisions, states, words and requirements for each are in `Record-additions.issue-1844-comment.md` and `Record-additions.issue-1915-comment.md`; this file is what changes in the code's styles, why, and what does not agree yet.

## How the cards relate to the app

**Everything on the cards that exists today is drawn as the running app draws it.** Each existing part was measured on the showcase (`learning.elaraai.com`, 5 December 2026) and checked against the recipes at commit `3e7d147`: the toolbar and its buttons, the rail's chips, the history, the grid's rows and every cell state, the strip, the footer, the panes and their rails, the banner, the conflicts card, the day navigator and its popover, menus, tooltips, the action cell and its form, the Trace, and a phone's frame. A difference between a card and the app in any of those is a mistake in the card, not a proposal — please report it rather than build it.

**Everything new is marked `PROPOSED` on its card** and is listed below, under *Engineer changes* and *Proposed parts*. New parts are built from the app's own: where a part of the right kind already exists (the Pick panel, the library's footer, the dock's rail mark, the footer's line, the Sheet's range wash, the toolbar's `ChipMenu`), it is used, value for value.

**A card's height is the taller of two renderings.** A browser that places glyphs at fractions of a pixel (Chrome and Safari on a desktop: the canvas) and one that snaps each glyph to whole pixels (Chromium on Linux with its default hinting: a card opened alone and screenshotted) wrap a few captions differently — 9.5px Chivo Mono is 5.7px a glyph in the first and 6 in the second — so the second draws some cards 9 to 45px taller. Each card's three numbers (its `viewport`, its `min-height`, its preview) are the taller figure, so neither rendering runs past the card. Nothing inside a Record's frame differs between the two.

The cards are drawn with the design system's variables; the code uses semantic tokens. They are the same colours:

| In the code (semantic token) | On the cards (design-system variable) |
|---|---|
| `bg.surface` | `--paper` |
| `bg.canvas` | `--paper-2` |
| `bg.subtle` | `--paper-3` |
| `fg` | `--ink` |
| `fg.strong` | `--ink-2` |
| `fg.muted` | `--ink-3` |
| `fg.subtle` | `--ink-4` |
| `fg.faint` | `--ink-5` |
| `border.subtle` | `--rule` |
| `border.strong` | `--rule-strong` |
| `brand.solid`, `link` | `--brand-d` |
| `brandPressed` | `--brand-dd` |
| `brandTint` | `--brand-tint` |
| `brandMark` | `--brand` |
| `status.warn` / `fg.warning` | `--warn` / `--warn-text` |
| `status.pos` / `fg.success` | `--pos` / `--pos-text` |
| radii `sm` · `md` | 4px · 6px |
| font sizes `label.xs` · `label.sm` · `label.md` · `label.lg` · `body.sm` · `body` | 9.5 · 10 · 10.5 · 11 · 12.5 · 13px |

## Engineer changes

Current → target, with the reason. The first four are the known defects.

| # | Addition | Where | Current | Target | Reason |
|---|---|---|---|---|---|
| E1 | B8 | `display/trace/index.tsx`, `trace.ts` | A step whose value is no finite number prints "NaN" on a filled step; one such value makes the track's range NaN, so every step's level is wrong. | The step draws empty (`data-empty`): no fill, no figure, a solid 1px `border.strong` edge; the range is taken over finite values only; its title ends `· no value`. | Defect 1. "NaN" reads as a value; a missing reading must not look like a low one, nor move the steps after it. |
| E2 | B3 | `record/grid.tsx` | A conflict inside a family from data whose field holds its values by day sets `data-conflict` on no cell. | It sets `data-conflict` on every cell from data whose value it changes at the Record's day. | Defect 2. The banner says there is a conflict and nothing in the grid shows where. |
| E3 | B3 | `editing/conflict-view.ts`, `editing/messages.ts` | The card's label for such a place is the field's stored name and the key. | The label's steps are the group's label, the member's label and the day (`format.weekdayDate`); at a day not shown it ends `NOT SHOWN` and the link reads `Go to Dec 12`. | Defect 3. A person knows the place by what the grid heads it with, not by how it is stored. |
| E4 | B2 | `sheet/clipboard.ts`, `sheet/use-effects.ts`, `sheet/messages.ts` | One cell pasted over a range writes one cell and its notice says nothing of the rest. | It writes every cell of the range (one row over several rows writes each row); ⌘D fills from the first row; the notice is `Filled 8×1 from clipboard` / `Filled down 5×4 from Press 1`, with what it skipped and why. | Defect 4. The commonest bulk edit took one paste a cell. |
| E5 | A5 | `shared/time/navigation.tsx` | The Choose by strip (Days · Weeks) is always drawn on the day and week panels. | A `panels` prop; with one panel the strip is not drawn. | The Record picks one day: no Weeks, no Range. |
| E6 | A5 | `navigation.tsx`, `timeNavigator.ts` | The trigger looks the same on any day. | `marksAway` → `data-away` (brand tint, inset 1px brand edge, `fg.strong`); `pending` → the pending dot. Both off by default. | A page that is not on today, or holds drafts at another day, must say so where the day is chosen. |
| E7 | A5 | `record/toolbar.tsx` | The Record draws nothing for its day. | A `record-day` toolbar item after the title: full, short label (rank 12), compact (rank 14); compact on a phone. | #1844 item 5. |
| E8 | A5 | `record/footer.tsx`, `record/index.tsx`, `builder-footer.ts` | Drafts at a day not shown are said nowhere but the history's buttons. | The footer's line says how many, at which day, with a link to it; the Days panel marks those days (`record.dayDraft`) with a legend. | A change made at the 12th must stay findable once the picker is on the 13th. |
| E9 | A6 | `record/index.tsx`, new `record/columns.tsx`, `pickPanel.ts` | The Record has no `start` pane. | A `start` dock, 272, one tab Columns: the Pick panel with a group's row, a row control, a mixed and a disabled eye, a flag and a foot. | #1844 item 6. |
| E10 | A6 | `record/toolbar.tsx`, `record.ts` | Nothing says columns are hidden. | A chip in the rail after the app's slices — `5 hidden` and × — which opens the pane and shows them all; it adds `· ≠ 1 conflict` or `· ⚠ 1 issue` for what the hidden columns hold. | A table with columns out of sight must say so, and give one step back. |
| E11 | A6, A7, B1 | `record/index.tsx` (storage) | No viewer state of the Record's columns is kept. | Hidden columns, folded groups and held columns (start and end) are kept under the Record's storage key; none is part of the record or of the history. | Fixed by the brief: "kept with what they hide". |
| E12 | A6, A7, B3 | conflicts card, Issues tab, banner (Go to) | Go to puts the ring on a cell that is drawn. | Go to first shows a hidden column, or unfolds a folded group, or moves the day, then puts the ring on the cell. | A conflict out of sight must be reachable in one step. |
| E13 | A7 | `record/grid.tsx`, `record.ts` | A column group cannot be folded. | A folded group draws one stand-in column, 140 wide (`data-fold` on its header cell and its cells); a group's label is a button (`data-fold-toggle`). | #1844 item 7. |
| E14 | A8 | every builder; `toolbar/index.tsx` | A builder's toolbar holds only the builder's own items. | Each builder takes `toolbarItems` (the toolbar's own `ToolbarItem`); at the ladder's floor the app's items gather in one More `ChipMenu` before the history. | #1844 item 8. |
| E15 | B1 | `record/grid.tsx`, `record.ts` | Only the select column's box stays as the grid scrolls sideways; the title is pinned on a phone alone (`data-pinned`). | The select column and the title — and any column the app or the viewer holds — are sticky on every frame (`data-held`), with the phone's pinned edge drawn only while a column is under it. | #1915 item 1. |
| E16 | B1 | `record.ts` `groupLabel` | A group's label is centred over its whole group and, on a phone, cut with an ellipsis. | Centred over the part of its group in view, clear of held columns; not drawn where it does not fit. No ellipsis on any frame. | House rule: text never cuts a word. |
| E17 | B1, B2 | `record/grid.tsx`, `record.ts`, `record/status.ts` | A range selects its rows and rings its anchor; its own cells look like the rest of their rows. | The range's cells draw the Sheet's range wash under their words; the status line says the range's size and what of it is under held columns. | A fill must show what it will write; a range across a held edge must say what is out of view. |
| E18 | B1 | `record/grid.tsx`, `record.ts` | Columns can be held nowhere. | `hold.end`: columns sticky at the right, their edge on their inner side while a column is under it; the pane's Hold opens Hold at the left · Hold at the right · Let go. | Beyond #1915 item 1, which asks for the left: the review's direction, kept by the follow-up of 5 December as part of B1. An action column or a button column (B4) stays in view at the frame's end. |
| E19 | B5 | `record/toolbar.tsx`, `record/ticks.ts`, `record/index.tsx` | With rows ticked the toolbar offers Delete alone; the select column shows only for Delete or `onTick`; a ⇧ click ticks one box. | The action column's cases every ticked row is offered stand before Add and Delete (rank 13); the select column also shows where there is an action column; ⇧ click ticks the run from the last box ticked. | #1915 item 5. |
| E20 | B5 | `record/status.ts`, `record/footer.tsx` | The status line says `6 selected of 10`. | It adds `· 2 can't act`, or `· nothing is offered to every ticked press`; the footer's line names the rows that can't act, why, and offers `Untick these 2`. | "Which rows and why" must be said before anything is taken. |
| E21 | B5 | `sheet/use-actions.tsx`, `sheet/messages.ts` | An action over several rows is announced `Closed 4 rows selected`; a form's head names one row. | Over ticked rows: `Closed 4 presses`; the head reads `HOLD · 6 PRESSES`. | The notice should say what was done to how many, in the Record's word for its rows. |
| E22 | B1 | `record/grid.tsx`, `record.ts` `groupSeg` | A group is one segment of the group row. | A held column's part of its group is a segment of its own, sticky with it, with the group's label over it and its rule; the part that scrolls is another. | Follow-up, point 4. A held column's header must still say which group it is of once the rest has scrolled under. |
| E23 | B1 | `record/grid.tsx` (`holdsInForce`), `record.ts` `HELD_MIN_SCROLL`, new `record/columns.tsx`, `pickPanel.ts`, `record/messages.ts` | — (nothing is held but a phone's title). | The scrolling columns keep 240px: holds go out of force right side first from its inside out, then the left from its inside out, the title last, the select column never, and come back in reverse. A waiting hold stays stored and stays pressed in the pane, hollow, with `waits`; the pane's foot and its rail count them. | Follow-up, point 3. Two held sides can otherwise leave nothing to scroll; and a hold that silently stopped would look like a lost setting. |
| E24 | B4 | column kinds (`SheetColumnKindValue`), `record/cells.tsx`, `record.ts` `press`, `record/strip.tsx`, `record/messages.ts`, `sheet/clipboard.ts`, `sheet/messages.ts` | A row's only call into the app is `onRowClick`, which any cell makes and nothing draws; an action column calls nothing in the app. | A column kind `button`: one ghost `xs` button a row in the link's ink (or the ghost `xs` icon button), which calls `onPress(key)`; no draft, no history; `when(row)` leaves a row without one, `disabled(row)` turns one off with its reason; skipped and counted by a paste or a fill. | #1915 item 4. A row that opens another page needs something drawn to press. |
| E25 | all | `sheet/Strip.tsx`, `record/strip.tsx` (`stripKeys`), the `…Keys` and tooltip messages | A key or a mark with no glyph in the three faces is typed into a string: `⏎ takes the next`, `⌘Z removes the row`, `space next · ⌫ …`, `click → 2 · ⇧-click → 0`, `Undo · Ctrl+Z / ⌘Z`. The machine's own font draws it, differently on each. | A mark that has a Font Awesome solid icon is that icon (the strip's keys take nodes, not a string); a key that has none is spelt. The list is under *Symbols*. | Follow-up, point 6, and the build's own rule that an icon is never a text glyph (#1263; `⏎` and `⌫` are on its `ICON_GLYPHS` list). The new words (A7's, B4's strip keys) are written this way; the as-built strings are the engineers' call — see Conflicts. |

## Styles, by addition

Each block names the file it belongs to. Nothing outside these blocks changes.

### A5 · day picker

```ts
// east-ui-components/src/theme/slot-recipes/timeNavigator.ts
slots: [/* …as built… */ "pending"],

trigger: {
    /* …as built: gap 6px, mono 11.5px, tabular figures, caret 10px, icon alone 14px… */

    /* Away from the viewer's today, where the host asks for it (`marksAway`): what a set filter wears in the
       rail. The edge is an inset shadow, not a border, so the arrows beside the trigger never move. */
    "&[data-away]": {
        background: "brandTint",
        color: "fg.strong",
        boxShadow: "inset 0 0 0 1px {colors.brand.solid}",
        _hover: { background: "brandTint" },
        _expanded: { background: "brandTint" },
    },
},

/* Drafts at dates the host is not showing (`pending`): the pending dot, after the label, before the caret. */
pending: { width: "8px", height: "8px", flex: "none", borderRadius: "full", background: "brandMark" },
```

```ts
// east-ui-components/src/theme/slot-recipes/record.ts
slots: [/* …as built… */ "dayDraft"],

/* The mark under a day that holds drafts, in the navigator's Days panel (its `dayMarker`, which the navigator
   places 4px over the cell's foot), and before the words of its legend. */
dayDraft: { width: "4px", height: "4px", flex: "none", borderRadius: "full", background: "brand.solid" },
```

```ts
// east-ui-components/src/theme/slot-recipes/builder-footer.ts — builderFooterLineSlotRecipe
dot: {
    /* …as built: 8px, brandMark, the live pulse… */
    /* A line that reports, and loads nothing: its dot still. `drafts` keeps the brand's dot (A5);
       `note`, as built, is the neutral one (B5 uses it). */
    "[data-loading-line=drafts] &": { "&::after": { display: "none" } },
},
/* `retry` is the footer's link as built (font inherit, 500, brand.solid). The line's action — Go to, Untick
   these — is that slot under a truer name; no value changes. */
```

```tsx
// e3-ui-components/src/shared/time/navigation.tsx — three props, each off unless given
/** The panels the popover offers. With one, the Choose by strip is not drawn. Days and Weeks where left out. */
panels?: ReadonlyArray<"day" | "week">;
/** Mark the trigger while `date` is not the viewer's today: `data-away` on the trigger. */
marksAway?: boolean;
/** Drafts stand at dates not shown: the pending dot in the trigger, and these words for a screen reader. */
pending?: string | undefined;

// e3-ui-components/src/record/toolbar.tsx
const RECORD_RANK = {
    count: HOST_RANK,            // 10, as built
    actions: HOST_RANK + 1,      // 11, as built
    dayShort: HOST_RANK + 2,     // 12  the navigator's short label
    cases: HOST_RANK + 3,        // 13  B5: a ticked rows' case folds to its icon
    dayCompact: HOST_RANK + 4,   // 14  the navigator's icon alone
} as const;

const nav = (form: { shortLabel?: boolean; compact?: boolean }) => (
    <TimeNavigator date={day} period="day" sunday={sunday} scope={`${storageKey}.day`} panels={DAYS_ONLY}
        marksAway pending={draftDays.size > 0 ? m.dayPending() : undefined}
        dayMarker={(d) => draftDays.has(dayKey(d)) ? <Box css={styles.dayDraft} /> : null}
        legend={draftDays.size > 0 ? <><Box as="span" css={styles.dayDraft} />{m.dayLegendDrafts()}</> : undefined}
        onChange={onDayChange} {...form} />
);
const dayItem: ToolbarItem | undefined = onDayChange === undefined ? undefined : {
    key: "record-day",
    forms: [nav({}), nav({ shortLabel: true }), nav({ compact: true })],
    rank: [RECORD_RANK.dayShort, RECORD_RANK.dayCompact],
    phone: { form: nav({ compact: true }), order: 0 },       // before Filters (1) and Add (2)
};
// the row: title · app start items (A8) · day · rail · hidden chip (A6) · status · cases (B5) · Add, Delete ·
//          app end items (A8) · optimise · history
```

```ts
// e3-ui-components/src/record/messages.ts
dayPending: () => "Unsaved changes at days not shown",
dayLegendDrafts: () => "unsaved changes",
dayUnsaved: ({ count, day }) => `${count} unsaved at ${day}, not shown`,                // day: format.weekdayDate
dayUnsavedShort: ({ count, day }) => `${count} unsaved at ${day}`,                      // day: the short label's
dayUnsavedDays: ({ count, days }) => `${count} unsaved at ${days} days not shown`,
dayGoTo: ({ day }) => `Go to ${day}`,                                                   // day: month and day
```

### A6 · columns pane

```ts
// east-ui-components/src/theme/slot-recipes/pickPanel.ts — the Columns tab is the Pick panel (surface "editor")
slots: [/* …as built… */ "control", "flag", "foot", "footNote", "footAction"],

row: {
    /* …as built: 8px gap, padding 8px 14px, rule under it, bg.subtle under the pointer, 50% once off… */
    /* A group's row: on the canvas, so a group reads apart from its columns. */
    "&[data-group]": { background: "bg.canvas", _hover: { background: "bg.subtle" } },
},
label: {
    /* …as built: 12.5px / 600, one line… */
    /* A group's label: the eyebrow voice, as the grid's group row says it. */
    "[data-group] > &": { fontFamily: "mono", fontSize: "label.sm", fontWeight: 600, letterSpacing: "label", textTransform: "uppercase" },
},
/* A group's count — `3 of 3` — is `count` as built: mono 10.5px / 500 in fg.muted. */

/* A row's control before its eye — Fold on a group, Hold on a column: a 9px icon in a 24px target. */
control: {
    flex: "none", width: "24px", height: "24px", marginInline: "-6px",
    display: "inline-flex", alignItems: "center", justifyContent: "center",
    borderRadius: "sm", fontSize: "9px", color: "fg.subtle", cursor: "pointer",
    _hover: { background: "bg.subtle", color: "fg" },
    _focusVisible: { outline: "none", boxShadow: "focus" },
    "&[aria-pressed=true]": { background: "brandTint", color: "brand.solid" },
    /* Hold is quiet: on the row under the pointer or the focus, and always while it is on. */
    "&[data-quiet]:not([aria-pressed=true])": { visibility: "hidden" },
    "[data-slot=pickRow]:is(:hover, :focus-within) > &[data-quiet]": { visibility: "visible" },
},
eye: {
    /* …as built: 9px, link; fg.muted once off… */
    "&[aria-checked=mixed]": { color: "fg.muted" },                       // a group with some columns hidden
    "&[aria-disabled=true]": { color: "fg.faint", cursor: "default" },    // the title: never hidden
},
/* What a row out of sight holds: ≠ for a conflict, the triangle for an issue — after the label. */
flag: { flex: "none", display: "inline-flex", fontSize: "10px", "&[data-tone=warning]": { color: "status.warn" } },

/* The foot, only while a column is hidden: the library's footer, value for value (library.ts footer ·
   hiddenNote · showAll). */
foot: { display: "flex", alignItems: "center", gap: "{spacing.4}", paddingX: "14px", paddingY: "10px", borderTopWidth: "1px", borderTopColor: "border.subtle" },
footNote: { fontFamily: "mono", fontSize: "10px", color: "fg.subtle" },
footAction: {
    fontFamily: "mono", fontSize: "10px", fontWeight: "600", letterSpacing: "0.14em", textTransform: "uppercase",
    color: "brand.solid", cursor: "pointer", background: "transparent", border: "none", padding: "0",
    _hover: { color: "brand.fg" },
},
```

```ts
// east-ui-components/src/theme/slot-recipes/record.ts — the toolbar's hidden chip
slots: [/* …as built… */ "hidden", "hiddenFlag", "hiddenClear"],

/* The rail's chip, value for value (28px, mono 11.5px / 500, fg.strong on the paper, a border.strong edge at
   radius sm, 10px at each side), after the app's slices; before it the rail's 14px icon slot, fa-eye-slash 10px
   in fg.subtle, 6px away. */
hidden: {
    height: "28px", boxSizing: "border-box", flex: "none", display: "inline-flex", alignItems: "center", gap: "6px",
    paddingInlineStart: "10px", borderWidth: "1px", borderStyle: "solid", borderColor: "border.strong", borderRadius: "sm",
    background: "bg.surface", fontFamily: "mono", fontSize: "11.5px", fontWeight: 500, fontVariantNumeric: "tabular-nums",
    color: "fg.strong", whiteSpace: "nowrap", cursor: "pointer",
    _hover: { background: "bg.canvas" },
},
/* What the hidden columns hold: `· ≠ 1 conflict`, the ≠ 10px in status.warn. */
hiddenFlag: { display: "inline-flex", alignItems: "center", gap: "6px", "& svg": { fontSize: "10px", color: "status.warn" } },
/* × — show them all: the chip's end, behind a subtle rule. */
hiddenClear: {
    alignSelf: "stretch", width: "22px", display: "inline-flex", alignItems: "center", justifyContent: "center",
    borderInlineStartWidth: "1px", borderInlineStartStyle: "solid", borderInlineStartColor: "border.subtle",
    fontSize: "10px", color: "fg.muted", cursor: "pointer",
    _hover: { background: "bg.subtle", color: "fg" },
},
```

```tsx
// e3-ui-components/src/record/index.tsx — the frame's start pane: a BuilderFrameDock, as the Plan's library is
const start: BuilderFrameDock | undefined = columnsPane === "none" ? undefined : {
    label: m.columnsTab(),                                   // the rail's label
    icon: "table-columns",                                   // the rail's tile
    size: "272px",                                           // the Plan library's width
    defaultCollapsed: true, persist: "local",                // collapsed until a viewer opens it; their choice kept
    tabs: [{ key: "columns", label: m.columnsTab(),
             count: hidden.size === 0 ? total : m.columnsShown({ shown, total }),       // 17 · 15 of 17
             body: <RecordColumns … /> }],                   // the Pick panel, surface "editor"
    badge: shown,                                            // the rail: how many columns show
    detail: hidden.size === 0 ? undefined : m.columnsRailDetail({ shown, total }),     // 12 of 17 shown
    mark: conflictsOutOfSight > 0 ? { icon: "not-equal", tone: "warning", label: m.columnsHiddenConflicts(…) }
        : issuesOutOfSight > 0 ? { icon: "triangle-exclamation", tone: "warning", label: m.columnsHiddenIssues(…) }
        : undefined,                                         // the dock's rail mark, as built
    phoneTabs: [{ key: "columns", label: m.columnsTab(), icon: "table-columns", detail: m.columnsShown({ shown, total }) }],
};
<BuilderFrame start={start} end={end} … />
```

```ts
// e3-ui-components/src/record/messages.ts
columnsTab: () => "Columns",
columnsSearch: () => "Search columns",
columnsShown: ({ shown, total }) => `${shown} of ${total}`,
columnsRailDetail: ({ shown, total }) => `${shown} of ${total} shown`,
columnsGroupCount: ({ shown, total }) => `${shown} of ${total}`,
columnsGroupFolded: ({ total }) => `folded · ${total}`,
columnsGroupHidden: ({ total }) => `hidden · ${total}`,
columnsGroupMatches: ({ matches, total }) => `${matches} match of ${total}`,
columnsHiddenChip: ({ count }) => `${count} hidden`,
columnsHiddenConflicts: ({ n, count }) => `${count} ${plural(n, "conflict", "conflicts")}`,
columnsHiddenIssues: ({ n, count }) => `${count} ${plural(n, "issue", "issues")}`,
columnsFoot: ({ count }) => `${count} hidden`,           // then ` · ` and Show all
columnsShowAll: () => "Show all",
columnsShowAllTip: () => "Show all columns",       // the chip's ×
// the Pick panel's own empty line, with the Record's noun: `No columns match "cyann"`
```

### A7 · column group folded

```ts
// east-ui-components/src/theme/slot-recipes/record.ts
/** A folded group's stand-in: one column, this wide. */
export const FOLD_WIDTH = 140;

groupLabel: {
    /* …as built: mono 9.5px / 600 at 0.14em, capitals, fg.subtle, centred… */
    /* A group's label is a button that folds and unfolds it. Folded, a 7px chevron follows its words. */
    "&[data-fold-toggle]": {
        display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "6px",
        cursor: "pointer", borderRadius: "sm",
        _hover: { background: "bg.canvas", color: "fg.strong" },
        _focusVisible: { outline: "none", boxShadow: "focus" },
        "& > svg": fontAwesomeSize("7px"),
    },
},
headerCell: {
    /* The stand-in's header: fa-up-right-and-down-left-from-center 9px, 4px, then the count of columns, in the
       header's own voice (headerLabel: mono 10px / 600 at 0.1em, fg.subtle). A button: it unfolds. */
    "&[data-fold]": {
        justifyContent: "center", gap: "4px", paddingInline: "4px", cursor: "pointer", background: "bg.canvas",
        borderInlineWidth: "1px", borderInlineStyle: "solid", borderInlineColor: "border.subtle",
        "& > svg": fontAwesomeSize("9px"),
        _hover: { color: "fg.strong" },
    },
},
cell: {
    /* The stand-in's cell — `4 of 4`: how many of the row's cells in the group hold a value, in a number
       cell's voice. Written BEFORE the cell's state rules, so each state still wins over this paper:
       [data-dirty] brandTint · [data-active] bg.subtle and the inset focus ring · [data-bounds] /
       [data-required] the 17% warn wash · [data-conflict] the conflict ring. No rule of its own for any. */
    "&[data-fold]": {
        justifyContent: "center", paddingInline: "4px", background: "bg.canvas",
        borderInlineWidth: "1px", borderInlineStyle: "solid", borderInlineColor: "border.subtle",
        fontFamily: "mono", fontSize: "12px", fontWeight: 400, fontVariantNumeric: "tabular-nums", color: "fg.muted",
        cursor: "pointer",
    },
    /* …then, as built: "&[data-dirty]", "&[data-active]", "&[data-required], &[data-bounds]", conflictRingInset… */
},
```

```ts
// e3-ui-components/src/record/messages.ts
foldCount: ({ filled, total }) => `${filled} of ${total}`,                    // the stand-in's cell
foldHeader: ({ group, total }) => `${group} · ${total} columns folded — unfold`,   // its header's name and title
foldToggle: ({ group, folded }) => `${folded ? "Unfold" : "Fold"} ${group}`,   // the group's label, the pane's Fold
foldStripLabel: ({ group, filled, total }) => `${group} · ${filled} of ${total}`,
foldStripText: ({ row, columns }) => `${row} · folded: ${columns.join(", ")}`,
foldStripKeys: () => "unfold",                                              // after the strip's Enter key (see Symbols)
```

### A8 · app items in a builder's toolbar

```tsx
// Every builder in the shared frame — Plan, Sheet, Record, Calendar, Roster, Allocation, Schematic, Flowchart —
// takes the shared toolbar's own item type; nothing new is styled.
/** Items of the app's own in the builder's toolbar. `side`, `forms`, `rank` and `phone` are the item's, as built. */
toolbarItems?: ReadonlyArray<ToolbarItem>;

// Two helpers, so an app's item is drawn with the builder's own parts:
toolbarButton({ key, side, icon, label, onClick, disabled, rank })
//  forms: [ <Button variant="outline" size="sm">{icon}{label}</Button>,           // 28px tall, as Add
//           <IconButton variant="outline" size="sm" aria-label={label}>{icon}</IconButton> ]   // only with an icon
toolbarSegment({ key, side, label, options, value, onChange, rank })
//  forms: [ <Seg label={label} items={options} active={value} onPick={onChange} />,           // the Plan's, 28px
//           <ChipMenu label={valueLabel} caret>{options as menuitemradio}</ChipMenu> ]          // the Plan's menu chip

// east-ui-components/src/toolbar/index.tsx — one rule for the row's floor
// Once the whole ladder has applied and the row still does not fit (FLOOR_RANK), every app item leaves the row
// and the toolbar draws ONE <ChipMenu bare icon={faEllipsis} label={words.more()}> — the design system's small
// ghost icon button — before the history. Its menu, the theme's Menu: the start side's items first, then a
// separator, then the end side's; a segment is a group label over menuitemradio lines, a button a line with
// its icon in the 14px slot.

// Where each builder places them
// start: [title item, ...app start items, ...the builder's own start items]
// end:   [...the builder's own end items, ...app end items, optimise, history]
// phone: { form: null } on each item, and the same More ChipMenu in the first row, order 0 — before Filters, Add.
```

```ts
// east-ui-components/src/toolbar — words
more: () => "More",
```

### B1 · columns held at the left and at the right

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

### B2 · fill down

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

### B3 · conflict on a cell from data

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

### B4 · the button cell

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

### B5 · action on ticked rows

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

### B8 · Trace step with no value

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

## Symbols

None of ⌘ ⇧ ⏎ ⌫ ≠ ⚠ ✓ → ← ▾ ⌄ reaches the page in DM Sans, Inter Tight or Chivo Mono: the app loads the three from `@fontsource-variable`, whose files are Google's subsets — Latin, Latin Extended and Vietnamese, with Cyrillic and Greek for Inter Tight — and no subset reaches any of them (Inter Tight's full file has some; the served slices do not). A typed one is drawn by whatever font the machine falls back to. So none is typed, on a card or in the app:

| Mark | Where it is, in these additions | Drawn as | In the build today |
|---|---|---|---|
| ≠ | A conflict: the hidden chip's flag, the pane's rail mark and a row's flag (A6), the history's button and the banner | `fa-not-equal` | Already the icon in the banner, the conflicts card and the history. |
| ⚠ | An issue: the same places | `fa-triangle-exclamation` | Already the icon in the history. |
| ▾ | A menu chip's caret (the rail's chips, A8's folded segment and More, the navigator's trigger) | `fa-caret-down` | Already the icon (`ChipMenu`, `data-chip-caret`). |
| ▾ | The action cell's "the rest" | `fa-angle-down` | Already the icon (`ActionCell`). |
| ⌄ | Close, on a phone's view; a pane's fold | `fa-chevron-down` · `fa-angles-down` | Already the icons. |
| ← | A phone view's back (A5, A6, A8) | `fa-arrow-left` | Already the icon. |
| → | "Becomes", in a card's caption only ("label → icon") | `fa-arrow-right` | A cell's strip types it: `click → 2`. |
| ⏎ | The strip's key: `takes the next`, `unfold` (A7), `presses it` (B4) | `fa-arrow-turn-down`, turned a quarter clockwise (`rotation={90}`), at the strip keys' own size, 6 before the words | Typed into the string: `⏎ takes the next`, `⏎ edits the wanted date`. |
| ⌫ | The strip's key on a cell that steps (no card here draws it) | `fa-delete-left` | Typed: `space next · ⌫ Idle`. |
| ⌘ ⇧ | A key with no icon: fill down (B2), a run of ticks (B5), tooltips | Spelt: `Cmd+D` (`Ctrl+D`), `Shift-click`, `Cmd+Z` | Typed: `⌘Z removes the row`, `Undo · Ctrl+Z / ⌘Z`, `⇧-click → 0`. |
| ✓ | A checked line of a menu (the Hold menu, A8's More) | `fa-check` | Already the icon. |
| ≤ | A caption on a card only | Spelt: "at most" | — |

On the cards every one of these is drawn as this table says, and the build of the cards fails on any character the served faces do not hold. In the two issue files a words table may still write ≠, ▾ or ⏎ for short; it stands for the icon.

## Proposed parts

Parts that do not exist today. Each is proposed here and drawn on its card; none was added to a Parts card.

| # | Part | Built on | Where it is styled | Cards |
|---|---|---|---|---|
| P1 | The navigator's trigger away from today, and its pending dot | `TimeNavigator`'s trigger | `timeNavigator.ts` — `trigger[data-away]`, `pending` | A5 · 2, 5 |
| P2 | A day's draft mark and its legend | the navigator's `dayMarker` and `legend` | `record.ts` — `dayDraft` | A5 · 5 |
| P3 | The footer's line as a report with an action (drafts at a day not shown; rows that can't act) | `builderFooterLine`: dot · text · strong · sep · link | `builder-footer.ts` — a still dot for `data-loading-line=drafts`; `note` as built | A5 · 5, B5 · 3 |
| P4 | A group's row in the Pick panel | the Pick panel's row | `pickPanel.ts` — `row[data-group]`, `label` under it | A6 · 1 |
| P5 | A row's control before its eye (Fold, Hold) | — | `pickPanel.ts` — `control` | A6 · 1, A7 · 2, B1 · 6 |
| P6 | The eye, mixed and disabled; a row's flag | the Pick panel's eye | `pickPanel.ts` — `eye[aria-checked=mixed]`, `eye[aria-disabled]`, `flag` | A6 · 2, 7 |
| P7 | The Pick panel's foot | the library's footer (`footer` · `hiddenNote` · `showAll`) | `pickPanel.ts` — `foot`, `footNote`, `footAction` | A6 · 2, B1 · 15 |
| P8 | The toolbar's hidden chip | the rail's chip, with a remove part | `record.ts` — `hidden`, `hiddenFlag`, `hiddenClear` | A6 · 2, 6, 7 |
| P9 | A folded group's stand-in: its header, its cell, and the group label as a button | the Record's header cell, cell and group label | `record.ts` — `headerCell[data-fold]`, `cell[data-fold]`, `groupLabel[data-fold-toggle]`, `FOLD_WIDTH` | A7 · 1, 3 |
| P10 | A held column and its edge, at either end; a held column's segment of the group row | a phone's pinned title (`PINNED_EDGE`) | `record.ts` — `[data-held]`, `[data-held-edge]`, `[data-under-start / -end]` | B1 · 2, B1 · 6, B1 · 7–9 |
| P11 | The Record's range wash | the Sheet's `rangeWash` | `record.ts` — `rangeWash`, `cell[data-in-range]` | B2 · 1, B1 · 5 |
| P12 | The toolbar's cases for ticked rows | Add's and Delete's buttons | no new style — `record-cases` toolbar item | B5 · 1 |
| P13 | A toolbar's More menu for an app's items, and the two item helpers | `ChipMenu` (bare), `Seg`, the outline button | no new style | A8 · 2 |
| P14 | The conflicts card's "not shown" part | the card's label | `editConflicts.ts` — `label [data-not-shown]` | B3 · 3 |
| P15 | A Trace step with no value | the step's own `::after` edge | `trace.ts` — `step[data-empty]` | B8 · 1–12 |
| P16 | The button cell's control | the ghost `xs` button and the ghost `xs` icon button, in the link's ink | `record.ts` — `press`, `cell[data-kind=button]` | B4 · 1–16 |
| P17 | A hold that waits: the Hold control pressed and hollow, with `waits` | P5's control; the Pick panel's `count` | `pickPanel.ts` — `control[data-waiting]` | B1 · 15 |
| P18 | The Hold control's menu | the theme's Menu, three radio lines | no new style | B1 · 11 |

## Conflicts

Where two sources disagree, or a decision here cuts across the brief. None of these was resolved by editing a shared file.

1. **The design system's Parts cards and the running app differ.** The cards here follow the app. The differences seen: the toolbar's content is inset 20 (not 16); a disabled button is `bg.subtle` behind `fg.muted` at 50%; the history is [conflicts] [issues slot, kept while empty] Undo Redo Discard [Save | a 16-wide chevron], and an enabled Save is an ink outline, not a fill; the Record's toolbar has no search field — its rail is the slices' chips (an icon, then a 28 chip with a caret); numbers in a cell are mono 12 / 400 in `fg.muted` (mono 13 / 500 in `fg` on a phone); the banner is 49 tall with a 32 button; popovers have radius 4, a 43 head and a 47 foot; menus have radius 6, 4 of padding and about 31 a line; tooltips are ink with white mono 11; a pane's collapsed rail is 44 wide. The Parts cards want reconciling with the build, or the build with them; this work did neither.
2. **The designer's mobile specs and the build differ.** The cards follow the build: a 44 first row; a 56 session row ("No changes", then five 44 squares); a 44 pager; the title pinned 150 wide behind a strong rule; rows 45 on a touch screen (36 under a mouse); the strip; then a 44 pane strip of tabs on the frame's bottom edge, each pane opening as a view over the whole frame. `Mobile Sheet Spec.md` and `Mobile Builder Frame Spec.md` draw several of these differently.
3. **"Choose 2 conflicts to save" is not a status line.** The brief gives it as how Save's waiting is said. In the build it is Save's tooltip; the status line is empty while a conflict waits. The cards follow the build.
4. **The Inspector is drawn collapsed; in the app it is open.** At these widths the app pins the Inspector open, 320 wide, by default. The cards draw it collapsed to its rail so the grid has room to show the additions. This is not a proposal to change the default.
5. **Text that is cut today.** The house rule is that text never cuts a word. As built, three things do: the strip's words on a phone, a lock's Tag in a narrow column, and a group's label on a phone. E16 removes the third. The first two are outside these additions and are left as built; on the cards a lock's Tag is always given room. A phone's strip at rest is drawn as the build cuts it on the phone cards of A5–A8, B1 and B5; the two phone states of B4 are drawn with the ring on a button cell, whose strip fits, so no new card shows a cut word.
6. **B5 keeps the toolbar.** An earlier draft of these cards replaced the toolbar with a batch bar while rows were ticked. The app does not do that today — it keeps the toolbar and says `2 selected of 4` — so the cases now stand in the toolbar itself.
7. **B2 proposes no fill handle.** The brief leaves it open ("whether the range also takes a handle"); the answer here is no, for the reason given on the card.
8. **Dates.** Days are worded by `format.weekdayDate` and so follow the viewer's locale. The cards show the showcase's (`Sat, Dec 12, 2026`), as the app's own footer and the Plan's navigator do there.
9. **A Trace step's hover is the browser's.** A step says what it holds through its `title`, so the browser draws the tooltip. The card draws it plain for that reason; it is not the design system's Tooltip and no change to that is proposed.
10. **`main` has moved.** The brief names commit `3e7d147`; `main` is 59 commits on (v1.0.122). Two changes there touch these parts — `HistoryBar` gained `saves` (no Save for a reader's query) and `builderFrame` gained a `mainLayer` slot — and neither changes anything here. `record.ts` is unchanged.
11. **Group labels and units.** The Record's quantity cells may carry a unit after the figure (mono 9.5 in `fg.subtle`). The cards put the unit in the group's label instead (`PROCESS INKS · KG`), which is the app's data to choose, not a style.
12. **B1 goes past the issue's item 1.** Item 1 of #1915, as it reads today, asks for columns held at the left: the title on every frame, the app's own, a viewer's letting go. Holding at the right (E18), the Hold menu, and the rule for a frame too narrow for both sides (E23) come from the review and the follow-up of 5 December. They are in B1 as the follow-up directs and are marked *beyond item 1* there.
13. **The button cell's disabled state goes past item 4's "Asked".** The item asks for a function that leaves a row without the button; its lines for the designer ask for a disabled state. The spec gives both: `when(row)` and `disabled(row)`, the second with the reason the strip prints. If only the first is wanted, B4-7 and the `disabled` field go and nothing else changes.
14. **"Takes no copy" is read as: carries nothing.** A copy of a range that crosses a button column keeps the block's shape with an empty field in the button cell's place; a copy of a button cell alone copies nothing and says nothing (B4-9).
15. **The build types the marks this file draws as icons.** E25 asks for the strip's keys and words and the history's two tooltips to change. Until it is taken, the app's as-built strips read `⏎ takes the next`, `space next · ⌫ Idle`, `click → 2 · ⇧-click → 0` and `⌘Z removes the row` in a fallback font, and the cards — which draw the icon or spell the key — differ from the app in those strings and nowhere else. The new strings (A7's `unfold`, B4's `presses it`) are specified without a typed key either way.
16. **The follow-up asked for nothing to change on A5–A8, B2, B3, B5 and B8 beyond their heights.** Two of its own points reach them: point 6 (symbols) replaced typed marks with icons or words on every card that had one, and the rule that every caption starts with its id and number numbered B8's states (B8 · 1–12). No frame, word or measure on those cards changed otherwise; each was compared with its version before the follow-up.
