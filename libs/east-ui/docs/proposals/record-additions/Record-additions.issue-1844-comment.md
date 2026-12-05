# Record additions — A5, A6, A7, A8 (design spec for #1844)

Four of the ten additions. The cards are on the Design canvas **Record additions**, page *Components · Collections*; each addition has a wide card (1280), the same card in dark, and a phone card (390 × 844).

**How to read this.** Every part that exists today is drawn as the running app draws it (measured on the showcase on 5 December 2026, and read from the recipes at `3e7d147`), and is marked *as built*. Everything new is marked *proposed*. For each addition: what was decided for every "Yours" line, every state with the words it prints, the measures, the literal styles in the recipes' own terms, and numbered requirements a developer can test against. Styles name the semantic tokens the recipes use; `Record-additions.style-changes.md` maps them to the design-system variables on the cards and lists every engineer change as current → target.

Two rules hold throughout: no dialogs and no toasts; and no text is ever cut inside a word — a line shows its full text, then a shorter form, then drops a part whole.

**Symbols.** Where a table here writes ≠, ⚠, ✓, ▾, ⌄, →, ←, ⏎, ⌘ or ⇧ it stands for what the app draws — a Font Awesome solid icon, or a key spelt out — never for a typed character. The list is in `Record-additions.style-changes.md` under *Symbols*.

---

## A5 · A day picker in the Record's toolbar

**Cards:** *A5 · Day picker in the toolbar* (`collections-record-day-picker`), *· dark*, *· phone*.

### Decisions

| "Yours" line | Decision |
|---|---|
| Where it sits | After the title and its count (and after an app's start items, A8), before the rail. It is the Plan's `TimeNavigator` unchanged: ‹, the trigger, ›. |
| When it folds | By the toolbar's ladder, after the rail (ranks 0–7), the count (10) and Add and Delete (11): the navigator's own **short label** at rank 12, then its **compact** form — the calendar icon alone, its arrows in the popover's foot — at rank 14. It never leaves the row. |
| How the label reads when the day is not today | The label is the day and nothing else, as the navigator words a day (`format.weekdayDate`: **Sat, Dec 12, 2026** in the showcase's locale). The *trigger* says it is not today: it wears what a set filter wears in the rail — the brand tint, a 1px brand edge, its words a step darker. No "in 8 days": a second wording of the same day would not read like the Plan's. |
| A phone's frame | The compact trigger (the calendar icon, 44 × 44) in the first row, before Filters and Add. Its popover is a view over the whole frame, as any toolbar item's is on a phone: ← and **Choose date** at its head, day cells 44, and in its foot the two arrows with Today across the rest. |
| Unsaved changes at a day not shown | *As built*, the rows that hold them keep their draft wash (the wash is the row's), the history's buttons are on, and a phone's session row counts them. *Proposed*, three places say where they are: the pending dot in the trigger; the footer's line, **3 unsaved at Sat, Dec 12, 2026, not shown · Go to Dec 12**; and in the Days panel a dot under each day that holds drafts, with the panel's legend line saying what the dot is. |

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| At rest on today | The navigator plain: ghost arrows, ghost trigger. | `Fri, Dec 4, 2026` · arrows named `Previous day`, `Next day` · trigger named `Choose date, Fri, Dec 4, 2026` | A5 · 1 |
| On another day | The trigger tinted (`data-away`). | `Sat, Dec 12, 2026` | A5 · 2 |
| Days panel open | The navigator's popover, 320 wide, centred 10 under the trigger: head, the month between ‹ and ›, weekdays, day cells, Today in the foot. No Choose by strip. | head `Choose date` · `December 2026` · `MON` … `SUN` · `Today` | A5 · 3 |
| Folded, 960 | Short label. | `Dec 12, 2026` | A5 · 4 |
| Folded, 640 | The calendar icon alone; the arrows move to the popover's foot. | trigger named as above | A5 · 4 |
| Drafts at a day not shown | Pending dot in the trigger; the footer's line; a dot under the day in the panel, and the legend. | `3 unsaved at Sat, Dec 12, 2026, not shown` · `Go to Dec 12` · short form `3 unsaved at Dec 12` · several days `5 unsaved at 2 days not shown` · legend `unsaved changes` · dot named `Unsaved changes at days not shown` | A5 · 5 |
| Phone, another day | Compact trigger, tinted. | — | A5 · 6 |
| Phone, panel | A view over the frame. | head `Choose date` · `Today` | A5 · 7 |
| Phone, drafts elsewhere | Session row `3 changes`; the band over main's foot. | `3 unsaved at Dec 12 · Go to` | A5 · 8 |

### Measures

*As built:* arrows — ghost `sm` buttons, 28 tall, 12 at each side, a 12.5 chevron. Trigger — ghost `sm` button, 28 tall, mono 11.5 / 500 in `fg.muted`, 6 to a 10 caret. 4 between the three. Popover — 320 wide, radius 4, a 1px `border.strong` edge, its arrow under the trigger's centre; head 43; body padded 12 14, 12 between its parts; month row 26; weekdays mono 11 / 600 capitals in `fg.subtle`; day cells at least 36 tall (44 on a touch screen), mono 11, radius 4, the day shown on the brand tint, today in the brand's ink at 600; foot 47 on `bg.canvas` with Today, a solid `xs` button 26 tall.

*Proposed:* trigger away from today — `brandTint` behind, an inset 1px `brand.solid` edge, words `fg.strong`. Pending dot — 8 × 8 `brandMark`, 6 after the label. Day mark — 4 × 4 `brand.solid`, 4 over the cell's foot (the navigator's own `dayMark` place).

### Styles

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

### Requirements

1. **A5-1** The toolbar draws the day picker only where the Record reads cells at a day *and* the page gives it a way to change the day (`onDayChange`). Without it, the toolbar is as today.
2. **A5-2** It picks one day: `period="day"`, a step of one day an arrow, `panels={["day"]}`. No Weeks panel, no Range, and the Choose by strip is not drawn.
3. **A5-3** Its place in the row is: title and count · app start items · **day** · rail · … It is a `ToolbarItem` of the Record's own with three forms (full, `shortLabel`, `compact`) at ranks 12 and 14.
4. **A5-4** The trigger's label is `format.weekdayDate(day)`; the short label is the navigator's own. No other wording of the day appears in the trigger.
5. **A5-5** While the day shown is not the viewer's today (as `clock.tsx` reads today), the trigger carries `data-away` and draws the tint above; on today it draws as the Plan's does. Its accessible name always includes the day.
6. **A5-6** Choosing a day, an arrow, or Today calls `onDayChange`. When the page hands back the new day, every cell from data and every age reads at it together; an editor open at that moment keeps the day it opened on until it closes (*as built*).
7. **A5-7** A change made at one day stays a draft when the picker moves. While any draft stands at a day other than the one shown: the trigger shows the pending dot and is named with `dayPending`; the footer's line shows `dayUnsaved` and its link `dayGoTo`; the Days panel marks each such day and shows the legend. When none stands, all three are gone.
8. **A5-8** The footer's line is the frame's own (`builderFooterLine`): it fits its full text, then its short form (`dayUnsavedShort` and the link), then the dot and the link alone. With drafts at more than one other day it counts the days (`dayUnsavedDays`) and its link goes to the earliest.
9. **A5-9** The link moves the picker to that day; it changes nothing else and is no step of the history.
10. **A5-10** Save writes every day's drafts; Discard discards every day's; Undo and Redo act on the last step whatever day it was made at and do not move the picker. The counts above follow.
11. **A5-11** On a phone's frame (560 or less) the item's form is the compact navigator, in the first row before Filters and Add; its popover is the frame's view with the arrows in its foot. Every target is at least 44 × 44. The drafts line is the band the frame lays over main's foot.
12. **A5-12** The Plan's navigator is unchanged unless it opts in: `panels`, `marksAway` and `pending` are off by default.

---

## A6 · Columns shown and hidden from a left-hand pane

**Cards:** *A6 · Columns pane* (`collections-record-columns-pane`), *· dark*, *· phone*. A6, A7, B1 and B3 share this pane and this grid.

### Decisions

| "Yours" line | Decision |
|---|---|
| The pane's rows | The pane is the Plan's Series tab — the **Pick panel** — unchanged where it can be: its search band, its 32 rows, its eye at the row's end, a hidden row at 50% with the slashed eye. **A column's row** is that row. **A group's row** (*proposed*) is the same row on the canvas: a disclosure, the group's label in the eyebrow voice, its count (`3 of 3`), Fold (A7) and one eye for the whole group. **A member** of a family from data is a column's row under the group its register makes. |
| A group with some columns hidden | Its count says how many show, `2 of 4`. Its eye is *mixed*: the open eye in `fg.muted`. A click on a mixed eye shows every column under it; on a whole group, hides them all. |
| A family of forty or more | A group of more than 12 members starts closed in the pane (its disclosure, not A7's Fold: the grid is unchanged). **The pane searches**: headers, members' labels and groups' labels, as typed. A match keeps its group's row; a group's eye then acts on its matches only and its count reads `6 match of 40`. |
| The pane's tab, name and icon | One tab, **Columns**, `fa-table-columns`. Its count is the columns in the Record — `17` — or, while any is hidden, how many show: `15 of 17`. It is the frame's `start` pane, 272 wide (the Plan library's), collapsed until a viewer opens it; open or collapsed is kept. |
| How the toolbar or the grid says columns are hidden, and the one step that shows them all | **The toolbar says it**, the grid says nothing: one more chip in the rail, after the app's slices — the slashed eye, `5 hidden`, and ×. A click on the chip opens the pane; **× shows them all**. The same step is in the pane's foot, the library's own footer: `5 hidden · SHOW ALL`. The grid closes up over a hidden column, with no gap and no marker. |
| A hidden column holding an issue or a conflict | It is still counted where it is counted today (the banner, the history's ≠ button, the Issues tab) and Save still waits. *Proposed:* the hidden chip adds it — `5 hidden · ≠ 1 conflict` — the pane's collapsed rail takes the dock's own mark, and in the open pane the column's row and its group's row carry ≠ (a conflict) or the triangle (an issue). **Go to** shows the column again and puts the ring on the cell. |
| A phone's frame | Columns is a tab of the pane strip on the frame's bottom edge, before Inspector, its meta the columns shown. A tap opens it over the whole frame, as Inspector opens. Inside is the Sheet's phone Columns view — its hint, a 44 row a column with its kind and →, its eye — with a group row for each group. |

The title column is never hidden: its eye is off, in `fg.faint`. Hiding is the viewer's own and no change to the record, so it is no step of the history.

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| Pane open, nothing hidden | Dock row (« · COLUMNS 17), search band, the title's row, then each group's row and its columns' rows. | tab `Columns` `17` · search `Search columns` · groups `3 of 3`, `4 of 4`, `2 of 2` | A6 · 1 |
| A group partly hidden | Hidden rows at 50%, slashed eye; the group's eye mixed; the chip in the toolbar; the foot. | tab `15 of 17` · group `2 of 4` · chip `2 hidden` · foot `2 hidden · SHOW ALL` | A6 · 2 |
| A family of forty | The big group closed, its count on its row. | `40 of 40` | A6 · 3 |
| Searched | The field focused; matching rows under their groups. | `6 match of 40` | A6 · 4 |
| Searched, nothing matches | The Pick panel's empty line. | `No columns match "cyann"` | A6 · 5 |
| Columns hidden, pane collapsed | The chip in the rail; the dock's rail (tile, badge, label, detail). | chip `5 hidden` · rail `12`, `COLUMNS`, `12 of 17 shown` · × named `Show all columns` | A6 · 6 |
| A hidden column holds a conflict | The chip's flag; the rail's mark. Then, gone to: the column shown, the ring on the cell, the chip one fewer. | `5 hidden · ≠ 1 conflict` → `4 hidden` · an issue: `5 hidden · ⚠ 1 issue` | A6 · 7 |
| Phone, the strip | Columns and Inspector as tabs. | `COLUMNS` `15 of 17` | A6 · 8 |
| Phone, open | The pane over the frame. | hint `Press stays pinned. Tap a column to go to it.` | A6 · 9 |

### Measures

*As built (the Pick panel, the dock):* pane 272 wide; dock row 44 with a rule under it — on a start pane the collapse control first (28 × 28), then the tab (mono 10.5 / 600 capitals, a 2px underline) and its count (mono 10.5 / 500 in `fg.subtle`); search band padded 8 14 with a rule under it, its field 28 tall, radius 4, mono 11; rows 32 tall, padded 8 14, 8 between parts, a rule under each; label 12.5 / 600; eye 9px in `link`; a hidden row at 50%; collapsed rail 44 wide — tile 30, badge 18, the label vertical.

*Proposed:* group row on `bg.canvas`, its label mono 10 / 600 at 0.14em in capitals, its count mono 10.5 / 500 in `fg.muted`; row controls (Fold, Hold) a 9px icon in a 24 × 24 target, on = `brand.solid` on `brandTint`; foot padded 10 14 over a rule — note mono 10 in `fg.subtle`, SHOW ALL mono 10 / 600 at 0.14em in `brand.solid`; hidden chip 28 tall, mono 11.5 / 500, its × 22 wide behind a rule.

### Styles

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

### Requirements

1. **A6-1** A Record has a `start` pane with one tab, Columns, unless its page turns it off (`columnsPane: "none"`). The Record's grid, toolbar and `end` pane are otherwise as today.
2. **A6-2** The pane lists, in the grid's order: the title; then each column group as a group row with its columns under it; then columns in no group. A family from data lists one row a member, under the groups its register makes.
3. **A6-3** A column's eye hides and shows that column. A group's eye is on when every column under it shows, off when none does, mixed otherwise; pressed while mixed or off it shows them all, pressed while on it hides them all. Each is a `switch` with `aria-checked` true, false or mixed, named `Show <label>`.
4. **A6-4** The title column cannot be hidden: its eye is `aria-disabled`.
5. **A6-5** A hidden column draws nothing in the grid — no header, no cell, no gap. A group with every column hidden draws no group segment.
6. **A6-6** The tab's count is the number of columns, or `<shown> of <total>` while any is hidden. A group row's count is `<shown> of <total>`; `hidden · <total>` when none shows; `folded · <total>` when folded (A7); `<matches> match of <total>` while a search is on.
7. **A6-7** The search matches headers, members' labels and group labels, ignoring case, as typed. A group with a match keeps its row and opens. With no match the list is the Pick panel's empty line. × in the field, or Esc, clears it.
8. **A6-8** A group of more than 12 columns starts closed in the pane. Opening and closing a group in the pane never changes the grid.
9. **A6-9** While any column is hidden: the rail shows the hidden chip after the app's slices; the pane shows its foot. With none hidden, neither is drawn (the foot is also drawn while a hold waits: B1-25).
10. **A6-10** A click on the chip's body opens the pane. A click on its ×, or on SHOW ALL, shows every hidden column in one step. Neither unfolds a folded group (A7).
11. **A6-11** The chip folds with the rail into Filters, by the rail's own ranks; folded, the Filters editor lists it as one line with the same ×.
12. **A6-12** What a viewer hides is kept under the Record's storage key, with what they fold (A7) and hold (B1), and comes back on a reload. It is not part of the record, is not saved by Save, and is no step of the history.
13. **A6-13** A conflict or an issue in a hidden column is still counted by the banner, the history's ≠ and issues buttons and the Issues tab, and Save still waits on a conflict. In addition: the chip adds `· ≠ <n> conflict(s)` or `· ⚠ <n> issue(s)`; the collapsed pane's rail shows the dock's mark; the column's row and its group's row show the flag.
14. **A6-14** Go to — from the conflicts card, the banner's Choose, or an issue — on a place in a hidden column shows that column, scrolls it into view and puts the ring on the cell. The column stays shown until the viewer hides it.
15. **A6-15** On a phone's frame the pane is a tab of the pane strip (`phoneTabs`) before Inspector, its detail `<shown> of <total>`; it opens as the frame's view. The pager counts only the columns shown.

---

## A7 · A column group folded

**Cards:** *A7 · Column group folded* (`collections-record-group-fold`), *· dark*, *· phone*.

### Decisions

| "Yours" line | Decision |
|---|---|
| What stands in a folded group's place | One column, the **stand-in**, under the group's label: on the canvas, between two subtle rules, so it reads as a place where columns are and not as a column of values. |
| Its width | 140, fixed, whatever the group held. |
| Whether it says its columns hold values | Yes. Each row's stand-in cell says how many of that row's cells in the group hold a value — `4 of 4`, `0 of 4` — in a number cell's voice. Its header says how many columns are folded: the fold icon and `4`. |
| Whether a group also folds from its own label | Yes. A group's label in the grid is a button: it folds an open group and unfolds a folded one. Folded, a small chevron follows its words. The stand-in's header unfolds too. The pane's Fold button (A6) does both. |
| How folded reads apart from hidden in the pane | **Folded:** the group's row is at full strength, its eye still on, its Fold button on (`brand.solid` on the brand tint), its count `folded · 4`. **Hidden:** the row at 50%, the slashed eye, its count `hidden · 3`. A folded group is in the grid; a hidden one is not. Hiding a folded group hides it; showing it again brings it back folded. |
| A folded group holding the ring, an unsaved change, an issue or a conflict | The stand-in's cell wears exactly what a cell wears, with no new mark: **the ring** — `bg.subtle` and the inset focus ring; **an unsaved change** — the brand tint, on the row's draft wash; **an issue** (a value outside its bounds, a field still missing) — the 17% warn wash; **a conflict** — the conflict ring. The group's label and the stand-in's header show nothing more: the banner, the history's buttons and Go to already point there, and Go to unfolds. |

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| One group folded between two open | The stand-in under its group's label; its header; a count in every row. | label `PROCESS INKS ›` · header `⤢ 4`, named `Process inks · 4 columns folded — unfold` · cells `4 of 4`, `0 of 4` | A7 · 1 |
| Folded and hidden in the pane | The folded group's row with Fold on; the hidden group's row at 50%. | `folded · 4` · `hidden · 3` · Fold named `Unfold Process inks` / `Fold Setup` | A7 · 2 |
| Holding the ring | The cell `bg.subtle` + focus ring; the strip describes it. | strip label `PROCESS INKS · 4 OF 4` · text `Press 1 · folded: Cyan, Magenta, Yellow, Black` · keys `⏎ unfold` | A7 · 3 |
| Holding an unsaved change | The cell on the brand tint; its row on the draft wash. | title `Process inks · 2 unsaved` | A7 · 3 |
| Holding an issue | The cell on the 17% warn wash. | title `Process inks · Black is outside its bounds` | A7 · 3 |
| Holding a conflict | The conflict ring on the cell. | title `Process inks · 1 conflict` | A7 · 3 |
| Phone | The stand-in pages as one column of the pager's window. | pager `Columns 3–4 of 13` | A7 · 4 |

### Measures

Stand-in 140 wide; `bg.canvas`; a 1px `border.subtle` rule at each side, through the header and every row. Header: the fold icon 9px, 4, the count, in the header's own voice (mono 10 / 600 at 0.1em, `fg.subtle`). Cell: mono 12 / 400, tabular, `fg.muted`, centred. Group label button: its words as built, then a 7px chevron 6 away; under the pointer `bg.canvas` and `fg.strong` at radius 4.

### Styles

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

### Requirements

1. **A7-1** A folded group keeps its place in the grid: its segment of the group row, with its label, over exactly one column, the stand-in, 140 wide. None of its columns is drawn.
2. **A7-2** The stand-in's header shows the fold icon and the number of columns folded. Each row's stand-in cell shows `<filled> of <total>`: how many of the row's cells in the group hold a value (not blank, not absent).
3. **A7-3** A group folds and unfolds from three places, all the same action: its label in the grid, the stand-in's header (unfold only), and the Fold button on its row in the Columns pane. Each is a button with `aria-pressed` or `aria-expanded` and the names above.
4. **A7-4** The ring may rest on a stand-in cell; arrows step onto it and past it as onto one column. Enter unfolds the group and puts the ring on the group's first column in that row. The strip shows the label, text and keys above.
5. **A7-5** A stand-in cell carries the states of the cells it stands for, by these rules: `data-dirty` if any is dirty; `data-bounds` / `data-required` if any is; `data-conflict` if any holds an unchosen conflict; `data-active` if it holds the ring. Where several hold, each draws as on a cell (the conflict ring over the tint, and so on). No icon is drawn in the cell, on the header or on the group's label.
6. **A7-6** A stand-in cell edits nothing: it takes no typing, no paste, no fill and no step. A range may run across it; a paste or a fill skips the folded columns and says so in the notice's own words.
7. **A7-7** Go to on a place inside a folded group unfolds it and puts the ring on the cell.
8. **A7-8** Which groups are folded is kept with what is hidden (A6-12). Show all does not unfold. A group that is both folded and hidden is hidden; shown again it is folded.
9. **A7-9** In the pane a folded group's row reads `folded · <total>`, its Fold button pressed; its eye is unchanged.
10. **A7-10** On a phone's frame the stand-in is one column of the pager's window at its own width, and the pager counts it as one. Its header and its group's label are 44 targets.

---

## A8 · The app's own items in a builder's toolbar

**Cards:** *A8 · App items in the toolbar* (`collections-record-app-items`), *· dark*, *· phone*.

### Decisions

| "Yours" line | Decision |
|---|---|
| How an app's item is told from the builder's own | It is not. An app's item is drawn with the builder's own parts — the outline `sm` button Add and Delete are, the Plan's segmented control, its menu chip — at the same 12 between items. A person reads what a control does, not who made it. |
| What it folds to, and in what order | Each item gives its forms, widest first, and a rank: it is the toolbar's own `ToolbarItem`. **A button** folds to its icon, its label the tooltip (a button with no icon has one form and skips this step). **A segmented control** folds to the menu chip the Plan's Levels is: the chosen value and a caret. Unranked, an app's item folds at the ladder's default, 100 — after every step of the builder's own (the rail 0–7, the builder's 10–14) — so the builder gives way first and the app's commands stay longest. **At the ladder's floor** every app item that still does not fit leaves the row for one **More** menu, a ghost icon button (`fa-ellipsis`) before the history. The history never folds. |
| How many a toolbar takes | As many as fit. There is no count: the ladder decides by width, and what does not fit is in More. |
| A phone's toolbar | Every app item is a line of **More**, which stands in the first row before Filters and Add (44 × 44). Its menu is a view over the whole frame, as any menu is on a phone, its lines 44. |

Where they stand: **start** items after the builder's title (they lead the row where a builder has none), before the builder's own; **end** items after the builder's own, before the history.

### States and words

| State | What draws | Words | Card |
|---|---|---|---|
| Two items on the Record | A segmented control at the start; an outline button at the end. | `EARLY` `LATE` `NIGHT` · `Publish plan` | A8 · 1 |
| Folded, 960 | The segment as a menu chip; the button as its icon. | chip `Late ▾`, named `Shift: Late` · icon named `Publish plan` | A8 · 2 |
| Folded, 640 | More, open: the start side's items, a separator, the end side's. | More named `More` · group `SHIFT` · `Early`, `Late` ✓, `Night` · `Publish plan` | A8 · 2 |
| On the Plan | The same two items in the Plan's toolbar. | as above | A8 · 3 |
| Phone | More in the first row. | — | A8 · 4 |
| Phone, More open | A view over the frame. | head `More` | A8 · 5 |

### Measures

All *as built*: outline `sm` button 28 tall, 12.5 / 500, 12 at each side, 8 to its icon, radius 6; icon button 28 × 28, radius 4; the Plan's segmented control 28 tall, mono 10 / 600 capitals at 0.06em, 11 at each side of an option, the chosen one on the brand tint; menu chip 28 tall, mono 11.5 / 500, a caret; 12 between toolbar items. Menu: at least 220 wide, radius 6, padded 4, items about 31 tall at 12.5, hung 8 under its control (bottom-end for More), no arrow.

### Styles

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

### Requirements

1. **A8-1** Every builder in the shared frame accepts `toolbarItems`, a list of the toolbar's own `ToolbarItem`. The same option, with the same behaviour, on all of them.
2. **A8-2** A start item is placed after the builder's title item and before the builder's own start items; an end item after the builder's own end items and before the optimise eye and the history. Among themselves they keep the order given.
3. **A8-3** An item with no `rank` folds at `DEFAULT_RANK` (100), after every step of the rail and of the builder's own items. An item may give its own ranks.
4. **A8-4** `toolbarButton` and `toolbarSegment` draw an item with the builder's own parts and give it the forms above. An app may still give any small component as a form; it must fit the row's 28px controls.
5. **A8-5** Nothing marks an item as the app's: no divider, no tint, no different gap.
6. **A8-6** Once the whole ladder has applied and the row still does not fit, every app item leaves the row and one More menu takes them, before the history. Its menu lists the start side's items, then the end side's; a segment as a labelled group of radio items, a button as an item with its icon. Choosing a line does what the control does. When the row has room again, the items return to it.
7. **A8-7** The history never folds and is always last. The builder's own items fold by their own ranks, unchanged.
8. **A8-8** An item's disabled state, and its tooltip, are the same in every form and in More.
9. **A8-9** On a phone's frame each app item's phone form is nothing, and More stands in the first row before Filters and Add. An app may instead give one item a phone form of its own (an icon, 44 × 44), which then stands in place of More when it is the only item.
