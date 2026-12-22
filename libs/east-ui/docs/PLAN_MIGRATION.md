# Plan migration — retiring `<Gantt>`, `<Planner>` and `<AlignedStack>` (#571)

The `Plan` composite temporal canvas (epic #567) subsumes the three
single-surface components. As of #571 they are **deleted end-to-end**:
JSX tags, factories (`Gantt.*`, `Planner.*`, `AlignedStack`), East types
(`collections/gantt/types.ts`, `collections/planner/types.ts`,
`layout/aligned-stack/types.ts`), renderers, slot recipes
(`gantt` / `planner`), runtime tags, examples, and showcase goldens.

## The wire break — read this first

`UIComponentType` lost three **mid-list variant arms** (`AlignedStack`,
`Gantt`, `Planner`). beast2 variant arms are POSITIONAL tags
(`libs/east/src/serialization/beast2/v5/codec.ts`), and `decodeBeast2For`
ignores the embedded root type — so a `UIComponentType` value serialized by
an older release does **not fail loudly** against the new type: every arm
after the removed positions decodes as the WRONG component (silent
mis-decode). The arm positions were deliberately NOT reserved: this PR
(#562) already breaks the UI wire (`TableRootType.rows`, #576), and every
serialized `UIComponentType` from before it must be **re-emitted** by
rebuilding the producing package — there is no mixed-version compatibility
for stored UI values across this release.

**#631 breaks the Plan wire once more**, by the same rule: `PlanAxisType`
is now a VARIANT (`{ time | number | ordinal }`) and every element instant
(`PlanRunType.start` / `end`, every `at`, `PlanChipType.from` / `to`, chart
points, the cell-click payload) is `PlanInstantType` — a `Plan` value
serialized before #631 does not decode against it. Positions are not
reserved; stored `UIComponentType` values re-emit.

**#821 breaks the paged arm the same way**: `PagedSourceType(c)` — the
`paged` arm of a `Plan`, `Table` or `Sheet`'s rows — gains
`revision: () → Option<String>` and `refresh: (Option<String>) → Null` after
`seek`. A paged value serialized before #821 does not decode against it;
re-emit. Authoring is unaffected: `Data.bindPaged` produces both fields, and
a source of the shape before them — `{ id, page, total, seek }`, which a UI
exported then carries — still builds, as the `paged` arm, which names no
snapshot. (`Paged.of`, the in-memory producer, is gone since #849 — see
[Paged data is bound-only (#849)](#paged-data-is-bound-only-849).)

**#822 breaks the Plan wire again**, and its authoring API with it — the
rows become an ordered stream with typed ids, and hierarchy comes only from
the data's nesting. The wire changes and every removal, each with its
replacement, are in [Rows as a stream (#822)](#rows-as-a-stream-822) below.
Positions are not reserved; stored `UIComponentType` values re-emit.

**#823 breaks it once more**: a canvas's rows are its series' BLOCKS —
`PlanBlockType` (`{ fixed, parent, rows }`) — and a series derives a list of
them, so the inline arm, every paged window and every `derive` are
`Array<PlanBlock>` rather than `Array<PlanRow>`. The wire and what it changes
for a paged canvas are in [Blocks (#823)](#blocks-823) below. Authoring is
unaffected. Stored `UIComponentType` values re-emit.

**#824 breaks it again**, with its authoring API: a run's and a link's
numbers are one `PlanQuantityType`, cells, table series and chart layers
declare how a coarser bucket folds them, the five element callbacks are one
`onElementClick`, the root gains a bound `ui` state, and the `Option<Boolean>`
flags are Booleans. The wire and every removal are in
[Values, folds, one element callback and a bound ui (#824)](#values-folds-one-element-callback-and-a-bound-ui-824)
below. Stored `UIComponentType` values re-emit.

**#879 moves the Sheet's transactions into a shared editing contract** that
the Plan's editing session (#880) speaks too. The gesture origin gains the
Plan's gestures, so a patch event's wire type changes, and a Sheet's editing
declaration reorders its fields around the shared ones. See
[One editing session (#879)](#one-editing-session-879) below. Stored
`UIComponentType` values re-emit; no Sheet author changes a line.

**#880 breaks the Plan wire again**, with its authoring API: every change on
the canvas is a draft of that editing session. The review verbs and `onDrag`
leave the root for `editing`, a series carries its writer, and a row says
which gestures it takes. The shared session's `keyed` flag becomes the key
type, so a Sheet's editing declaration changes on the wire too, though no
Sheet author changes a line. See
[Every change is a draft (#880)](#every-change-is-a-draft-880) below. Stored
`UIComponentType` values re-emit.

**#825 breaks it again**: a run, chip, tile or mark moves and resizes as a
gesture of that session. The gesture gains a `move` arm, a row says whether
its elements move, and every series writer takes the item a cross-row move
carries. See [Moves and resizes (#825)](#moves-and-resizes-825) below. Stored
`UIComponentType` values re-emit; a series that declares no move changes no
line.

**#849 makes paged data bound-only**: `Paged.of`, `PagedOfOptions` and
`Paged.pinned` are gone, and a component recognises a paged source by its
East type. The wire does not change. See
[Paged data is bound-only (#849)](#paged-data-is-bound-only-849) below.

**#1260 takes review off the Plan**: a Plan approves and rejects nothing. Its
changes are drafts its editing session undoes, redoes, discards or saves
together, so the decision column, Approve all and Reject all and the verdict
on each element go. `PlanReviewType` and the root's `review`, a row's
`approval`, the gesture's `verdict` arm and a row's `verdict` edit leave the
Plan's payload, and an event kind's `review` role and its events' `verdict`
leave e3-ui's `Schedule`. The payload is a UI task's output, carried by its
package: no repository upgrade step. See
[Review removed (#1260)](#review-removed-1260) below.

**#1541 gives the Plan one save door and one series list**: the rows save
through `record`, the record they are read from, and `editing` goes;
`series` is the list, `hidden` names the series off to start, and `pick` and
`Plan.pick` go. The wire does not change, so no stored value re-emits. See
[One save door, one series list (#1541)](#one-save-door-one-series-list-1541)
below.

**#1541 breaks the Plan wire for an item's status**, with its authoring API:
a run, a tile, a chip and a mark each carry `status`, what
`Plan.status(words, tone, { ring? })` builds, where a run carried a tone, a
tile a `tone`, and a chip and a mark none. See
[An item's status, from its map (#1541)](#an-items-status-from-its-map-1541)
below. Stored `UIComponentType` values re-emit.

The public API break alongside it: the `Gantt` / `Planner` / `AlignedStack`
exports (tags, factories, `*.Types`) are gone from `@elaraai/east-ui` and
`@elaraai/east-ui/internal`, as are `EastChakraGantt` / `EastChakraPlanner`
from `@elaraai/east-ui-components`. `AlignedGutterType` is gone from
`shared/plot-gutter.js` (`PlotGutterType` and the per-component `plotGutter`
prop remain).

## Rows as a stream (#822)

Before #822 a canvas sat in canonical KEY order, and one String was a row's
identity, its position, its seek anchor and its link end at once: authors
numbered their keys to get a layout, spelled views of one entity with key
affixes, and lost a row silently when two series emitted the same key.
Hierarchy was synthesized from field values (`groupBy`), which is only exact
over data that is all in hand — so a paged canvas could not behave like an
inline one. Now the series list is the layout, hierarchy comes from the data's
own nesting, every row has a typed identity, and the same canvas renders the
same rows whether its data is inline or paged.

### The wire

| Type | Before | After |
|---|---|---|
| `PlanRowsCollectionType` | `Dict<String, PlanRow>` (key order) | `Array<PlanRow>` — the stream IS the render order |
| `PlanRowType.key` | `String` | removed — `id: PlanRowIdType` |
| `PlanRowType.parent` | `Option<String>` | `Option<PlanRowIdType>` |
| `PlanRowType.collapsed` | on the `group` kind only | on the row — any row with children may start collapsed; the `group` kind is `{ summary, summaryAggregate }` |
| `PlanRowIdType` | — | `Variant { entry: { series, path: Array<String> }, section: { series, path } }` |
| click payloads (`Run` / `Event` / `Mark` / `Chip` / `Cell` — since #824 the arms of `ElementRef`), `GroupToggleEvent` | `row: String` | `row: PlanRowIdType` |
| `onSelect`, review `onApprove` / `onReject`, `expandRender`, `expandGutter` | `PlanRowRefType` (`{ key }`) | `PlanRowIdType` — `PlanRowRefType` / `Plan.Types.RowRef` are removed; since #880 review has no per-row callbacks (a verdict is a draft) |
| `PlanLinkType.fromRow` / `toRow` | `String` | `PlanRowIdType` — since #824 the `row` of the link's `from` / `to` (`PlanRunRefType`) |
| `Plan.Types.Series(R)` | 9 arms; `derive: Fn(Dict<String, R>) → Dict<String, PlanRow>` | 11 arms (`+ section`, `views`); `derive: Fn(Dict<K, R>) → Array<PlanRow>`; `Plan.Types.Series(R, K)` for a key type other than String |
| drag `CellRef.row` | the row key | still a `String` — the row id's canonical `.east` text (`East.print(Plan.ref(…))`), so the shared drag grammar is unchanged in shape |

A path segment is an entry's key: at the top the source key — the String
itself, or its `.east` text for any other key type (`3`, `(hall="H1", bin=3)`)
— and below that a `Dict` child's key or an `Array` child's index. A section
header adds no segment: its id is `section { series, path }` at its parent's
path.

### Removals and their replacements

| Removed | Replacement | Example |
|---|---|---|
| `groupBy: [r => r.top, r => r.contract]` on span / heat / table | reshape first — `rows.groupToDicts(($, r) => r.top, ($, _r, k) => k).map(($, members) => ({ members }))` — and nest by field: `children: Plan.children("members", [series…])`; a recursive entry nests with `children: "children"`, to any depth (fields since #1436). A parent declares `rollup` (span), `aggregate` (heat, default `"mean"`; table, default `"sum"`) and `format` as before, and derives exactly, since its whole subtree rides in its entry. A paged source is grouped in its dataflow. | `planTargetState`, `planMeasures` |
| `Plan.series.group(R, { by, keyPrefix?, collapsed?, summaryAggregate? })` | `Plan.series.group(G, { key, title, label, children, summaryAggregate?, summary?, collapsed? })` over grouped entries — one strip PER ENTRY, its members the entry's children. The old form throws, naming this replacement. | `planTargetState` |
| `Plan.series.group(R, chrome, children)` — a static group over series | `Plan.series.section(R, { key, title, collapsed?, meta?, value?, status?, summary?, summaryAggregate? }, [series…])` | `planTargetState` |
| `keySuffix` (`"p03"` → `"p03/chart"`) and `keyPrefix` | `Plan.series.views(R, { key, title, match?, children?, collapsed? }, [series…])` — one row per member per entry, adjacent and in order; each row's id is its MEMBER's key and the entry's path, and a seek on the entry lands on its first view row | `planTargetState` |
| numbered keys to force a layout (`"10-hall1"`, `"40-crewA"`) | order the series list — each series is one block, top to bottom | `planTargetState` |
| `Plan.link({ from: "p03", to: "p04", … })` | `Plan.link({ from: Plan.ref("presses", "p03"), to: Plan.ref("presses", "p04"), … })` | `planTargetState` |
| `{ key }` / a row key String in a callback | the `Plan.Types.RowId`: compare with `East.equal(ev.row, Plan.ref(…))`, or read the entry's key with `id.unwrap("entry").path.get(0n)` | `planTargetState` |
| a drop's `into.row` equal to the data key | the id's text — key host tables by `East.print(Plan.ref(series, …path))` (an id is a variant, so it cannot be a `Dict` key itself), or read it back with `row.parse(Plan.Types.RowId)` | `planRowDrop` |
| `Plan.pick(key, all, { data, hidden })` — per-series row counts | `Plan.pick(key, all, { hidden })` — the library lists series by title, subtitle and kind icon; a count means something only with every entry in hand. Since #1541, `series` with `hidden` (below) | `planTargetState` |
| fit-to-data — an axis with no `window` and no bound slice fitted itself to the rows (inline only) | state `axis.window`, or bind a slice whose range supplies it. Written in place, the canvas is refused at build; a bound or stored axis draws the `NO WINDOW` diagnostic. A slice-bound canvas with no stated window takes its window from the slice's range — the Plan's own brush then cannot clear it (other slice chrome still can). | `planTargetState`, `planNumberAxis` |
| series keys unique per source; a repeat silently replaced rows (`LAST_WINS`) | series keys unique across the WHOLE series tree — a repeat is a build-time error naming both sites; a repeated run-time id (hand-built rows sharing a key) draws a `DUPLICATE ID` row diagnostic | — |
| `data: Dict<String, R>` only | `Dict<K, R>` for any `K`; accessors receive `(entry, key: K)`; a series whose accessors read a non-String key declares `keyType` (and a bound list types itself `Plan.Types.Series(R, K)`) | — |
| `seriesSignature` and the derived `#signature` paged id | the derived source keeps the handle's id — equivalence (#809) and revisions (#821) cover what the signature tried to | — |
| `shared/reify.ts`: `flatMapRowsBlock`, `foldEntriesToDict` | removed with the machinery they served; the series build (`series.ts`) reifies each function once and calls it | — |

### Behaviour that changed

- **Order.** A canvas's order is its series list's. Examples whose old order
  was accidental key order now follow their series (`planChartRows`,
  `planExpand`); `planGroupedRows` became one strip per hall (a
  `groupToDicts` group per entry); `planNarrow`'s on-time KPI is a hand-built
  row placed by `Plan.series.rows`.
- **Paged canvases.** A paged canvas reads its windows in window order, each
  window its entries' rows with their whole subtrees. (#823 lays several
  top-level series out as blocks that page on their own — see below.)
- **Partial marks.** While a paged source is not exhausted, only a TOP-LEVEL
  section's member count and strip print `~`-marked — its members are entries
  the windows share out. Every other parent's numbers are exact, so it draws
  exactly as it does inline.
- **e3-ui.** `dataBindPagedPlan` groups its ops dataset by hall
  (`Dict<String, OpsHall>`); the `Data.bindPaged` TypeDoc example follows it.

### Renderer (`@elaraai/east-ui-components`)

- DOM attributes that name a row (`data-plan-row`, `data-plan-group`,
  `data-plan-card`, `data-plan-item="r:…"`, …) carry the id's canonical text.
- The message table: `noWindowPaged` / `noWindowNumber` / `noWindowTime` are one
  `noWindow`; `duplicateRow({ id })` is new; `focusLinks` and `focusExpanded`
  take the focused row's `label` (was `key`); `PlanPart`'s `row` arm carries
  `label` beside `key`, and `partName` names a row by it; `rollupCaption` loses
  `partial` (a rollup is always exact).

## Blocks (#823)

A canvas is its series list's blocks, one after another — inline and paged
alike. Before #823 a paged canvas read each window as one stream, so two
top-level series over one source drew a window's jobs, then its loads, then
the next window's jobs: the layout depended on where the data came from. Now
each data series is a BLOCK of its entries' rows, a paged canvas pages every
block on its own over the same windows, and the canvas draws exactly as it
does inline.

### The wire

| Type | Before | After |
|---|---|---|
| `PlanBlockType` (`Plan.Types.Block`) | — | `{ fixed: Boolean, parent: Option<PlanRowIdType>, rows: Array<PlanRow> }` |
| the root's `rows` — inline arm | `Array<PlanRow>` | `Array<PlanBlock>`, block after block |
| the root's `rows` — paged arm (`PlanPagedSourceType`) | windows of `Array<PlanRow>` | windows of `Array<PlanBlock>` — each block's share of the window |
| `Plan.Types.Series(R).derive` | `Fn(Dict<K, R>) → Array<PlanRow>` | `Fn(Dict<K, R>) → Array<PlanBlock>` |

- A data series (`span`, `buckets`, `chart`, `heat`, `table`, `cards`,
  `events`, `group`, `views`) is ONE block of its entries' rows, each entry
  followed by its subtree (`fixed: false`) — the part a paged canvas pages.
- A section is its header's FIXED block, then its member series' blocks,
  each nested under the header (`parent`). A section inside an entry (a
  step-down's) stays rows of that entry.
- `Plan.series.rows` is a FIXED block: no entry produces hand-built rows, so
  every window serves them alike and the canvas draws them once.
- A host that hand-builds a Plan root serves blocks too — one
  `{ fixed: false, parent: none, rows }` block for a list of rows.

### Behaviour

- **Parents are the page unit.** A window is N top-level entries, each with
  its whole subtree, so a parent never straddles two windows: its bands,
  means, subtotals and member count are exact, and read on a partial canvas
  exactly as inline. Group a flat paged source in its dataflow, so a group is
  one entry holding its members; a parent is bounded by a page.
- **Blocks page apart.** Each paged block keeps its own ledger, bands and
  resident run; the viewport moves only the demand of the block it is in, and
  a far jump rebases the block it lands in. One read of a window serves every
  block (the window cache is shared), and a seek lands on the first block
  that shows the sought entry.
- **Bands follow the UI.** Every window a block has seen keeps its rows'
  height facts (never their content), so an evicted window's band follows a
  collapse, "collapse all", the grain, a chart toggle and an expand focus
  exactly; the rest rate a never-visited window is estimated at comes from
  the first window's height at rest. A links focus measures evicted windows as
  unfocused (its elision spans windows).
- **Nothing on screen moves.** The Plan anchors its bounded frame (#878): a
  window landing above the rows in view at a height its estimate missed moves
  the scroll by as much, not the rows.
- **Sticky parent.** A bounded frame pins the parent of the rows in view —
  and, on a deep tree, the path of its ancestors — under the header once the
  parent's own row has scrolled off; a click goes to it. Inline and paged.
- **Links into evicted windows.** A ribbon whose end sits in an evicted window
  is drawn to that window's place in its block's band, then clamps and stubs
  like any end out of view. A row never seen has no place, and its edges are
  not drawn.

### Renderer (`@elaraai/east-ui-components`)

- A band's grid item names its block: `data-plan-item="b:{block}:{head|tail}"`,
  a failed window's `f:{block}:{w}`.
- The persisted scroll anchor (#813) records the block it rests in; an anchor
  stored before #823 restores into every block's window.
- `buildRowSource` (east-ui `contracts/source.ts`) loses its `idSuffix`
  parameter: a derived source keeps the handle's id.

## Values, folds, one element callback and a bound ui (#824)

Before #824 a number on the canvas was a Float beside a display String — a
run's `qty` and `quantity`, a link's `quantity` and `label` — so a caption
could say something its sum did not. A coarser resolution stacked cells
instead of folding them: switch WEEK → MONTH over weekly cells and four heat
cells overlapped, a table cell printed four numerals and four columns
overdrew. Five callbacks reported five element kinds, a link reported
nothing, and selection, folds and focus lived only in the renderer. Now a
quantity is one value, every value folds to the axis's resolution, one
callback reports every element, and the interaction state can live with the
host.

### The wire

| Type | Before | After |
|---|---|---|
| `PlanQuantityType` (`Plan.Types.Quantity`) | — | `{ value: Float, unit: Option<String>, format: Option<TickFormat>, text: Option<String> }` |
| `PlanRunType` | `quantity: Option<String>`, `qty: Option<Float>` | `quantity: Option<PlanQuantity>` |
| `PlanLinkType` | `{ fromRow, fromRun, toRow, toRun, quantity: Float, label: String }` | `{ key: String, from: PlanRunRef, to: PlanRunRef, quantity: Option<PlanQuantity> }` |
| `PlanRunRefType` (`Plan.Types.RunRef`) | — | `{ row: PlanRowId, run: String }` — a run ref, and each end of a link |
| `PlanElementRefType` | five arms, one `Plan*ClickEventType` each | six arms: `run` (a `PlanRunRef`), `event`, `chip`, `mark`, `cell`, and `link { key, from, to }`. The five `*ClickEvent` types are removed |
| `PlanFoldType` (`Plan.Types.Fold`) | — | `sum \| mean \| min \| max \| last \| count` |
| `PlanHeatCellsType` | `heat { cells, min, max, warnAt }` \| `weight: Array<…>` \| `segments: Array<…>` | `heat { cells, scale: PlanHeatScale, fold, format }` \| `weight { cells, fold, format }` \| `segments { cells, fold, format }` |
| `PlanHeatScaleType` (`Plan.Types.HeatScale`) | — | `{ min, max, warnAt: Option<Float> }` |
| the `heat` row kind | `{ cells, aggregate }` — a parent's scale rode its empty cells | `{ cells, aggregate, scale: Option<PlanHeatScale> }` — the scale a parent's derived cells paint on |
| the `span` row kind | `unit: Option<String>` | removed — each quantity carries its unit |
| the `group` row kind | `summary: Option<PlanHeatCells>`, `summaryAggregate: Option<PlanAggregate>` | `summary: PlanGroupSummaryType` = `none \| cells(PlanHeatCells) \| aggregate(PlanAggregate)` (`Plan.Types.GroupSummary`) |
| `PlanTableSeriesType` | `strong`, `rollup: Option<Boolean>` | `strong`, `rollup: Boolean`, `fold: PlanFold` |
| chart layers `line` / `area` / `column` | — | `fold: PlanFold` |
| gutter `id` / `stacked`, row `collapsed` / `pinned`, chart `expandable`, footer `end` | `Option<Boolean>` (`none` meant `false`) | `Boolean` |
| root `onRunClick` / `onEventClick` / `onMarkClick` / `onChipClick` / `onCellClick` | five `Option<Fn>` | one `onElementClick: Option<Fn(PlanElementRef) → Null>` |
| root `ui` | — | `Option<PlanUiBindType>` — a `State.bind` handle `{ read, write, has }` (`Plan.Types.UiBind`) |
| `PlanUiStateType` (`Plan.Types.UiState`) | — | `{ selected: Option<RowId>, collapsed: Array<RowId>, expanded: Array<RowId>, charts: Array<RowId>, focus: Option<RowId> }` |
| root `id` | `String`, `""` for no drop target | `Option<String>` — `none` is no drop target |

### Removals and their replacements

| Removed | Replacement | Example |
|---|---|---|
| `Plan.run({ qty: 12, quantity: "12 k sheets" })` | `Plan.run({ quantity: Plan.quantity(12, { unit: "k sheets", format?, text? }) })`. The caption is `text`, or else the value printed through `format`, then the unit | `planTargetState` |
| `Plan.link({ from, fromRun, to, toRun, quantity: 34, label: "34 k sheets" })` | `Plan.link({ key: "l1", from, fromRun, to, toRun, quantity: Plan.quantity(34, { unit: "k sheets" }) })`. The `key` names the ribbon in its click ref. A ribbon with no quantity draws at the faintest weight, with no caption | `planTargetState` |
| `Plan.series.span(R, { unit })` / `Plan.span({ unit })` | each run's `Plan.quantity(v, { unit })` — a band sums unit by unit (`208 k sheets · 12 h`) | `planTargetState` |
| `onRunClick` / `onEventClick` / `onMarkClick` / `onChipClick` / `onCellClick` | `onElementClick` over `Plan.Types.ElementRef`: `$.match(ref, { run: …, cell: … })` answers only the arms it names, and a ribbon click is the `link` arm | `planVariants` |
| `Plan.Types.RunClickEvent` … `CellClickEvent` | the arms of `Plan.Types.ElementRef`; a run's is `Plan.Types.RunRef` | — |
| a group given both `summary` and `summaryAggregate` | one or the other; both is refused at build | `planTargetState` |
| cells stacking at a coarser resolution | `fold`: `Plan.heatCells(c, { min, max, warnAt, fold, format })`, `Plan.weightCells(c, { fold, format })`, `Plan.segmentCells(c, { fold, format })`, `Plan.table({ cells, fold })`, `Plan.tableSeries({ fold })`, `Plan.series.table(R, { fold })`, `Plan.layer(layer, { fold })` | `planMeasures` |

A heat parent's `scale` (`Plan.series.heat(R, { scale })`,
`Plan.heat({ rows, scale })`) is written as before; it is now the parent's own
scale on the wire, not its empty cells'.

### Behaviour

- **Folds.** A row's values in one bucket fold to one value. The defaults
  are: heat and weight `mean`; segments, table numerals and columns `sum`;
  lines and areas `mean`. A bucket holding one value keeps it whole, with its
  instant, label and text. A folded cell sits at the bucket's start, and its
  click ref names that instant. A parent derives from its children's folded
  cells, so it summarises what they show. Tone strips and the narrow cards
  read the same folded cells. Scatter and band layers draw every point.
- **Quantities.** A caption prints in the viewer's language. A rollup band
  sums its runs' quantities unit by unit, and only when every run carries one.
  A ribbon's weight is its quantity's value.
- **A bound `ui`.** The canvas draws the host's state from the first frame and
  writes the user's selection, folds, opens and chart toggles back. It
  writes in a microtask after the gesture, never when nothing changed, and
  never echoes a host write back.
  - `collapsed` and `expanded` override what a row declares. A row in
    neither list follows its declaration; a row in both is collapsed.
  - `focus` is a request. The canvas opens the row's folded ancestors, and
    switches the GROUP grain to RESOURCE if that grain folds the row (the
    host's selection is kept). It scrolls the row to the top of the view and
    makes it the tab stop without moving DOM focus, then writes
    `focus: none`. On a paged canvas it first opens a window the row was
    seen in, or seeks its entry.
  - A bound canvas keeps folds and charts out of `storageKey`; the scroll
    anchor is still kept.
  - Unbound, the canvas owns this state as before (#813).

### Renderer (`@elaraai/east-ui-components`)

- The message table gains `quantity({ value, unit })` (a value and its unit)
  and `quantities({ parts })` (a band's per-unit sums, joined ` · `).

## One editing session (#879)

The Sheet's transaction session (drafts, one undoable transaction per
gesture, and Apply as one checked, idempotent batch) is now every editable
collection's. The contract moved to `@elaraai/east-ui` as the `Editing`
namespace (`src/contracts/editing.ts`). The Sheet keeps its names for it,
and each is the same value: `Sheet.apply === Editing.apply`, and
`Sheet.Types.ChangeSet === Editing.Types.ChangeSet`.

### The wire

| Type | Before | After |
|---|---|---|
| `Sheet.Types.Origin` = `Editing.Types.Origin` (a patch event's `origin`) | `typed \| pasted \| fill \| row \| pattern \| insert \| move \| remove \| undo \| redo \| discard` | adds `resize`, `drop` and `verdict` — the Plan's gestures |
| `SheetEditingType` (a Sheet root's `editing`) | its fields in the Sheet's order | the shared session's fields first (`EditingSessionFields`), then the Sheet's own; the same set of fields |
| the inline adapter's request ledger | platform `sheet_requests_read` / `sheet_requests_write` | `editing_requests_read` / `editing_requests_write` (`EditingRequestStore`) |

### What is new

- **`Editing.apply` over a keyed `Dict`.** `Editing.apply(DictType(K, E))`
  applies a batch to a keyed source. Each change names its entry by key: a
  `String` key as it is, any other key by its `.east` text. A new entry's
  placement is `keyOrder`, and an ordered placement is refused.
  `Editing.Types.Base` / `ChangeSet` / `Applied` take the key type as a
  second argument (`ChangeSet(E, K)`).
- **Renderer (`@elaraai/east-ui-components`, `src/editing/`).** The session
  (`EditSession`, was `SheetTransactions`) carries its collection's own
  projection of an entry (`W`: the Sheet's wire row, the Plan's row).
  `useEditSession` holds the per-source registry, the gate, and the base and
  reconcile reads. `HistoryBar` (was `SheetHistory`) speaks its collection's
  words, with its slots in a shared `editHistory` slot recipe. The Sheet's
  message table carries the editing session's words (`EditingMessages`), so
  a `SheetMessagesProvider` still translates the Sheet's history bar.

## Every change is a draft (#880)

Before #880 the Plan handed every change straight to the host: a verdict
called the review callbacks, and a card dropped on a row called `onDrag`. The
canvas drew nothing where a change was made, could undo nothing, and checked
no batch before it reached the source. Now every verdict and every dropped
card is a draft in the Sheet's editing session (#879), over the source's
top-level entries. A draft is drawn where it was made, undone from the
history bar or the keyboard, and applied as one checked batch.

### The wire

| Type | Before | After |
|---|---|---|
| `PlanReviewType` (`Plan.Types.Review`) | the shared review contract at the row id: `{ columnLabel, summary, onApprove, onReject, onApproveAll, onRejectAll, onRerun, rerunLabel }` | `{ columnLabel, summary, onRerun, rerunLabel }`. Table, Roster and Board keep the shared contract's callbacks |
| root `onDrag` | `Option<Fn(DragEvent) → Null>` | removed — a drop is a gesture of `editing` |
| root `editing` | — | `Option<PlanEditingType>` (`Plan.Types.Editing`): the shared session's fields (`EditingSessionFields`), then the canvas's own — `derive`, `deriveEntry`, `write`, `entryIds`, `ready`. Entries cross as bytes, so the arm stays a closed type |
| `PlanRowType.edits` | — | `PlanRowEditsType` (`Plan.Types.RowEdits`) = `{ verdict: Boolean, drop: Boolean }` — the gestures a row takes |
| `Plan.Types.Series(R, K)`, every arm | `{ key, title, subtitle, icon, derive }` | adds `write: Fn(R, K, RowId, Gesture) → Option<R>` — a gesture on one of its rows, written into the entry — so a stored or picked list carries its writer |
| `PlanGestureType` (`Plan.Types.Gesture`) | — | `verdict(ApprovalState) \| drop(PlanDrop)` |
| `PlanDropType` (`Plan.Types.Drop`) | — | `{ from: LibraryRef, row: RowId, at: Instant, duplicate: Boolean }` |
| `Plan.Types.PatchEvent(R)` | — | the shared patch event over whole-entry drafts — what `editing.onPatch` receives |
| `EditingSessionFields` (a Sheet's and a Plan's `editing`) | `keyed: Boolean` | `keyType: Option<EastTypeType>` — the key type of a keyed source. A keyed paged Sheet's batches travel keyed and are restated as the author's `ChangeSet(R)` |

### Removals and their replacements

| Removed | Replacement | Example |
|---|---|---|
| `review={{ onApprove, onReject }}` | name the entry's `ApprovalStateType` field on the reviewed series — `review: { verdict: "approval" }` — and give the root `editing`. Approve / Reject draft the entry with the field set, and the row shows the field as its approval | `planReview` |
| `review={{ onApproveAll, onRejectAll }}` | nothing more: Approve all / Reject all is one gesture over every row the canvas holds that takes a verdict — on a paged canvas the loaded rows, and the foot says how many | `planReview` |
| `onDrag={fn(DragEvent)}` | `edit: { create }` on each series a card may land on (span / buckets / cards / events), its elements read with `Plan.items(field, …)`: `create` builds the item from the `Plan.Types.Drop`, the entry and its key, and it joins that field's `Dict` under the id the canvas mints (#1436; before it, `edit: { items, create }` named an `Array` field). `onPatch` observes the gesture; `onApply` / `onUpdate` commits it. `canDrop` vets it as before | `planRowDrop` |
| a callback writing the verdict or the dropped item into `State` | `editing={{ onUpdate: handle.write }}` with `data={handle}` — the inline adapter applies each batch over the handle's latest `Dict` — or `onApply` for a host transaction | `planReview`, `planRowDrop` |
| `approval: r => some(r.approval)` feeding the buttons of a verdict the canvas takes | `review: { verdict: "approval" }`; `approval` stays for a verdict the canvas only shows. Giving both fails the build | `planReview` |

Each removed callback throws at build, naming its replacement. Since #1260
there is no review at all: the rows above that name `review` or `approval`
give way to [Review removed (#1260)](#review-removed-1260).

### Behaviour

- **Drafts are drawn where they are made.** The canvas derives a drafted
  entry's rows again, exactly as Apply will leave them: a verdict repaints its
  buttons, bar and dot, and a dropped card appears where it landed. A row the
  draft changed carries the Sheet's mark (pending, incomplete or invalid), and
  so does its card in the narrow layout.
- **One gesture, one transaction.** The history bar (#879's `HistoryBar`) is
  at the end of the toolbar, and among the chips in the narrow layout. It
  holds issues, Undo, Redo, Discard, Apply (or Retry request / Retry refresh)
  and the status line. ⌘Z / Ctrl+Z undo; ⌘⇧Z / Ctrl+Shift+Z / Ctrl+Y redo.
- **The base is the source's state.** An inline `Dict` is checked by its
  snapshot, a paged source by its revision. A paged `onApply` needs the
  source's `revision` and `refresh`; without them the canvas is refused at
  build. Drafts the source moved under are carried over to it: a change made
  apart combines with them, and one both made waits as a conflict to choose
  before Save. An Apply that throws retries the same request. Drafts retire
  only once the source reads back with the Save in it.
- **The entries are the source's top-level entries.** A gesture on a row at
  any depth drafts the entry the row came from, and the series that made the
  row writes it. The write reaches a nested row through the series'
  `children`, which must read a field of the entry (`r => r.children`,
  `Plan.children(r => r.halls, …)`) or be the entry itself (`g => g`). A
  computed collection fails the build.
- **Without `editing` the canvas takes no gesture.** The decision buttons are
  disabled, the foot has no batch, no card lands, and there is no history bar.
  Rerun changes no data, so it stays a callback.
- **Each entry is marked for its own issues.** A batch's readiness holds
  every entry's issues under one kind. So an entry whose own check found it
  only incomplete used to read as invalid beside another entry's invalid
  issue. Now each issue carries the kind it was raised with. The fix is
  shared, so the Sheet has it too.

### Renderer (`@elaraai/east-ui-components`)

- `PlanMessages` extends `EditingMessages`, so a `PlanMessagesProvider`
  translates the canvas's history bar. It gains `approveLoaded` /
  `rejectLoaded` (`Approve 200 loaded`), the paged foot's words. A patch
  event's `label` stays in canonical English, as the Sheet's does.
- A drafted row, and its narrow card, carry `data-draft`, plus
  `data-incomplete` or `data-invalid`.
- `src/editing/draft.ts` gains `raiseIssue` / `kindOfIssue`: an issue raised
  with a kind is marked for that kind, whatever its batch's.

## Moves and resizes (#825)

Before #825 nothing on the canvas moved. The Plan took library cards and
nothing else, so a run's dates changed only in the host. Now an element on an
editable row can be picked up with the pointer, a touch or the keyboard:

- A run, chip, tile or mark moves along its row, or onto another row of the
  same item type.
- A run or chip resizes by either end.

Each move and each resize is one draft of the editing session (#880). It is
drawn where it was made, undone from the history bar, and applied in the same
checked batch as verdicts and drops.

### The wire

| Type | Before | After |
|---|---|---|
| `PlanGestureType` (`Plan.Types.Gesture`) | `verdict(ApprovalState) \| drop(PlanDrop)` | adds `move(PlanMove)` |
| `PlanMoveType` (`Plan.Types.Move`) | — | `{ key: String, from: RowId, to: RowId, start: Instant, end: Instant }`. `key` is the element's item key; `from` is the row it left and `to` the row it lands on (`from` again for a resize or a move along the row); `start` / `end` are its instants after the gesture. A tile's or a mark's `end` repeats `start` |
| `PlanRowEditsType` (`Plan.Types.RowEdits`) | `{ verdict: Boolean, drop: Boolean }` | adds `move: Option<PlanMoveEdits>` |
| `PlanMoveEditsType` (`Plan.Types.MoveEdits`) | — | `{ items: String, resize: Boolean }`. `items` is the row's item type as East prints it: an element changes rows only between rows whose items print the same. `resize` says whether its elements have two ends |
| `Plan.Types.Series(R, K)`, every arm's `write` | `Fn(R, K, RowId, Gesture) → Option<R>` | `Fn(R, K, RowId, Gesture, Ref<Option<Blob>>) → Option<R>`. The ref carries a moved item from the source row's write to the target row's, within one batch |
| `edit.create` | required | optional: a series may take moves and no cards |

### Authoring

> Superseded by #1436 (Collections read by name, below): a series reads the
> items its elements draw with `Plan.items(field, times, draw)`, from a `Dict`
> keyed by the item's id, and declares `edit: true` (or `edit: { create }`).
> The `items` / `key` / `start` / `end` form this section shows is removed;
> what it says of keys and instant fields holds for the `Dict`'s ids and the
> fields `times` names.

A series whose elements move names, beside `items`, the item's key field and
the instant fields a gesture writes:

```ts
Plan.series.span(Press, {
    key: "presses", title: "Presses", label: (p) => p.name,
    runs: (p) => p.jobs.map(($, j) => Plan.run({ key: j.key, start: j.start, end: j.end, label: j.name, state: j.state })),
    edit: { items: "jobs", key: "key", start: "start", end: "end", create },
})
```

- `key` names the item's `String` key field. An element's key must be its
  item's key, since the write finds the item by it. A move whose key names
  no item refuses the batch.
- With `key` declared, a row's list keeps its keys unique. A card whose item
  repeats a key the list holds is refused, and so is a move onto a row whose
  list already holds the moved item's key; the drag shows the ⊘ stage there.
  So `key` is the item's identity across every row it can move to: a job's
  own id, not its place in one press's list.
- `start` and `end` (span, cards), or `at` (buckets, events), name the
  instant fields the move writes. A field may be one of:
  - a `DateTime`;
  - a `Float` or an `Integer` on a number axis (an `Integer` rounds half
    away from zero);
  - a `String` on an ordinal axis;
  - a `Plan.Types.Instant`.
- The build refuses a declaration a move could not write, naming the field:
  - `at` on a span or cards series, or `start` / `end` on buckets or events;
  - one of `start` / `end` without the other, or both naming one field;
  - no `key`, or a `key` that is not a `String` field;
  - an instant field of another type, or one naming the key field;
  - items that are not structs;
  - neither `create` nor instant fields.

### Behaviour

- **Snapping.** A drag moves in whole buckets of the axis's resolution. With
  Shift held it moves by one finer unit: a day under a week, month, quarter
  or year; an hour under a day; 15 minutes under an hour. A number or
  ordinal axis has no finer unit. A resize keeps at least one unit.
- **Pointer and touch.** Drag an element's body to move it, or a run's or a
  chip's start or end handle to resize it. A touch drag starts on a long
  press (#608's sensor).
- **Where it lands.** The row under the pointer draws a landing band across
  the proposed span, with the span printed in it. The ghost under the pointer
  carries the element's label and the span.
- **The veto.** `canDrop` vets the candidate before it becomes a draft. The
  candidate is a `Plan.Types.Candidate` (#1541): a `move`, the item and the
  row and instants it would take, or a `resize`, by the end that moved. A
  refusal is said on the ghost and announced, and no draft is made.
- **Keyboard.** Focus an element and press Space to pick it up. Then:
  - ←/→ move it one bucket;
  - Shift+←/→ move its end, and Alt+←/→ its start;
  - ↑/↓ carry it to the nearest row above or below that takes it;
  - Space or Enter drops it, and Esc or Tab cancels.

  Every step is announced in the canvas's own live region. A refused place is
  announced, and the carry goes on.
- **One gesture.** A move along its row, or a resize, drafts the item's
  instants in place. A move to another row takes the item out of its list and
  appends it, with its new instants, to the target row's list. That is one
  gesture and one undo step, over two entries when the rows come from two. A
  batch that takes an item and places it nowhere, because the target refuses
  it, is refused whole.
- **Discard.** Discard drops every draft and clears the history, as on the
  Sheet; it is not itself undone.
- **No `id` needed.** The canvas's own elements move whether or not the root
  declares an `id`; a Library's card beside the Plan still lands only on a
  canvas that does (its own library panel's cards need none, #1259).
- **Narrow layout.** The card layout takes no moves. Drops and verdicts are
  unchanged.

### Renderer (`@elaraai/east-ui-components`)

- `PlanMessages` gains `moveHelp`, `movePickedUp`, `moveOver`,
  `moveRefused`, `moveDropped`, `moveFailed` and `moveCancelled`.
- A movable element carries `data-draggable`, and `data-dragging` while it
  is carried. The landing band's text is `data-plan-drop-preview-text`, and
  the carry's live region is `data-plan-carry-announce`.
- The shared drag layer (#608) takes a payload-aware drop cell:
  `useDropCell`'s options gain `accepts(payload)`, and `resolveCoord`,
  `onHover` and `name` receive the payload.

## Review removed (#1260)

Before #1260 a Plan's changes were drafts of its editing session (#880), and a
verdict sat on top of them: a decision column, Approve all and Reject all, and
Approve and Reject on each event. It was a second way to say yes or no to what
the history item already commits. Now the history item is the one way: Undo,
Redo, Discard and Save.

### The wire

| Type | Before | After |
|---|---|---|
| `PlanReviewType` (`Plan.Types.Review`) | `{ columnLabel, summary, onRerun, rerunLabel }` | removed |
| the root's `review` | `Option<PlanReviewType>` | removed |
| `PlanRowType.approval` | `Option<ApprovalState>` | removed |
| `PlanGestureType` (`Plan.Types.Gesture`) | `verdict(ApprovalState) \| drop(PlanDrop) \| move(PlanMove)` | `drop(PlanDrop) \| move(PlanMove)` |
| `PlanRowEditsType` (`Plan.Types.RowEdits`) | `{ verdict: Boolean, drop: Boolean, move: Option<PlanMoveEdits> }` | `{ drop: Boolean, move: Option<PlanMoveEdits> }` |
| an event kind's roles (e3-ui `Schedule`) | `{ state, quantity, lane, review }` | `{ state, quantity, lane }` |
| an event as a Plan draws it | its roles' values and `verdict: Option<ApprovalState>` | its roles' values |

`Editing.Types.Origin` keeps its `verdict` case. Nothing makes one now; the
case stays so a journal of earlier patch events still reads.

### Removals

| Removed | What to do |
|---|---|
| `<Plan review={…}>` | leave it out: the history item saves the drafts. A sign-off an app keeps is a field of its own record, edited like any other |
| a series' `review` and `approval` | leave them out; a row's `status` still shows its dot |
| a hand-built row's `approval` | leave it out |
| `Schedule.events(record, { review })` | leave it out; the inspector edits the field through the kind's `fields`, like any other |
| the `planReview` example | `planRowDrop`: every change a draft, saved together |

Each is refused at build, naming the removal.

### Renderer (`@elaraai/e3-ui-components`)

- `PlanMessages` loses the review's words: `approve`, `reject`, `approveAll`,
  `rejectAll`, `approveLoaded`, `rejectLoaded`, `reviewMenu`,
  `inspectorVerdict` and `footerToReview`.
- The toolbar loses the review item, the inspector its verdict, and the
  footer its count of the events to review.
- The history item's commit reads Save (`EditingMessages.apply`), as it does
  in every builder: the Plan, the Sheet, the SnapGrid's editing canvas and the
  query builder.

## The library panel is the palette (#1259)

An author's tab (`Plan.library.tab`) is a palette: its cards drag onto the
rows of `data` whose series makes an item of a card (`edit.create`), by the
pointer or carried from the keyboard, as a `<Library>`'s card beside the Plan
does. The drop is the same `add` — `from.library` the tab's
(`plan.library:tab:<name>`, or `plan.library.<id>:tab:<name>` under an `id`)
and `from.key` the card's row key as text — so `canDrop` and `create` read it
unchanged. The Plan takes
its own panel's cards with no `id` or `sources`; a Library beside it still
reaches it by both. A tab's cards drag while a row of the canvas takes one,
outside the narrow layout, which draws no row to drop on. The wire does not
change.

| Before | Now | Example |
|---|---|---|
| a `<Library>` above the Plan, its cards reaching it by `id` and `sources` | `library={[Plan.library.tab(cards, { name, label, meta?, group? })]}` — the Plan's own panel | `planRowDrop` |
| the `planEditing` example | `planRowDrop`: the panel's cards, moves and resizes, a hall's presses drafting the hall, `ready` and the gesture journal in the footer | `planRowDrop` |
| the `planEventRefs` example | `planEventLinks`: links between events, beside a read-only table over a dataset | `planEventLinks` |

## Paged data is bound-only (#849)

Before #849, `Paged.of` was the one paged producer that was not a platform
bind. It windowed a collection already in hand, so the paged examples showed a
producer no application uses, and a component took any struct with `page` and
`total` as a paged source by those names. Now a component's `data` is local or
bound:

- **Local** — a collection value or expression, or a whole-value `Data.bind` /
  `State.bind` handle: the inline arm.
- **Bound** — a paged source from the platform that owns the data, e3-ui's
  `Data.bindPaged`: the `pinned` arm.

The wire does not change.

### Recognised by its type

`resolveRowSource` (east-ui `contracts/source.ts`) recognises a windowed
source through East's subtype relation, at the collection `C` its `page`
serves:

- a subtype of `Paged.Types.PinnedSource(C)` — `{ id, page, total, seek,
  revision, refresh }`, the contract `Data.bindPaged` returns — builds the
  `pinned` arm;
- a subtype of `Paged.Types.Source(C)` — `{ id, page, total, seek }`, the
  handle a UI exported before `revision` / `refresh` — builds the `paged` arm,
  which names no snapshot.

A struct with `page` and `total` that is neither — a field at another type,
one missing, out of order or extra — is refused at build, naming the
contract's fields, on the Plan, the Table and the Sheet alike.

### Removals and their replacements

| Removed | Replacement | Example |
|---|---|---|
| `Paged.of(id, collection, options?)` and `PagedOfOptions`, from `@elaraai/east-ui` and `/internal` | bind the dataset: `Data.bindPaged(def)` over an `e3.input`, an `e3.record` or an `e3.task`. A large dataset is a task's output, generated or loaded where data is made. A collection already in hand is local data: pass it inline | `dataBindPagedPlan`, `dataBindPagedBlocks` (e3-ui) |
| `Paged.pinned(id, collection)` | `Data.bindPaged`, whose revision is the dataset's content hash | `dataBindPagedRevision` (e3-ui) |
| `Paged.of`'s `pageLimit`, which served short windows | none: a component's derived `page` re-requests what a trimmed window left out, as before | — |
| a struct read by its field names, `buildRowSource` giving it an id of its own and `seek: none` | a struct of the contract's type, or of the shape before `revision` / `refresh` | — |

No package exports a replacement. A spec that needs a paged source builds one
by hand at module scope: an East struct of `Paged.Types.PinnedSource(C)` (or
`Paged.Types.Source(C)`) over a fixture collection, its `page`, `total` and
`seek` module-scope East functions.

### Example map

| Removed example | Bound replacement (e3-ui `bind/data/data`) |
|---|---|
| `pagedSourceCanvas` | `dataBindPagedPlan` |
| `pagedSourceBlocks` | `dataBindPagedBlocks` — 3,000 units an `e3.task` generates from a count |
| `pagedTableSource`, `tableTreePaged` | `dataBindPagedTable` |
| `indexWindowQueue` | `dataBindPagedIndex` |
| `pagedSnapshotRevision` | `dataBindPagedRevision` |
| `sheetPaged` | `dataBindPagedSheet` — 600 jobs an `e3.task` generates; its `onApply` over a paged source is `recordSheetApply` (e3-ui `bind/record/record`) |
| `pagedSourceTrimmed`, `pagedSourceWindows` | none: they showed `Paged.of`'s own options. What they showed of the components — whole windows read through a trimmed source, walked, evicted and sought — stays covered by `paged-trim.dom.test.tsx` and e3's page tests |

## Collections read by name (#1436)

A row's collections are `Dict`s, and a series reads them by name. Things
people drag — a press's jobs, a van's drops, a crew's shifts — are keyed by
an id, their times fields of the item; values — a press's load, a line's
output — are keyed by their instant; child rows are keyed by an id. A series
names the field and draws each item or value, so the canvas knows which
collection every element came from, and a gesture writes back into it by id.

### The wire

`PlanDropType` (`Plan.Types.Drop`) gains `id: String`: the key the canvas
mints for a dropped card's item, unique among every element it holds.
`PlanGestureType` (`Plan.Types.Gesture`) gains `value(PlanValueEditType)`: a
number typed into a table cell, `{ row, position, at, value }`, `value`
`none` when the cell is cleared. `PlanRowEditsType` (`Plan.Types.RowEdits`)
gains `values: Array<Integer>`, the table positions whose values take typed
numbers. A `Plan` value serialized before them does not decode against them;
stored `UIComponentType` values re-emit.

### Removals and their replacements

| Removed | Replacement | Example |
|---|---|---|
| a collection as an `Array` of items carrying a key field (`jobs: Array<{ key, start, end, … }>`) | a `Dict` keyed by the item's id (`jobs: Dict<String, { start, end, … }>`); values a `Dict` keyed by their instant (`load: Dict<DateTime, Float>`); child rows a `Dict` keyed by an id | `planTargetState` |
| `runs: (r) => r.jobs.map(($, j) => Plan.run({ key: j.key, start: j.start, end: j.end, label: j.ticket, state: j.state }))`, and likewise `decisions`, `events`, `chips`, `marks` | `runs: Plan.items("jobs", { from: "start", to: "end" }, (job, id, row) => ({ label: job.ticket, state: job.state }))`: `{ from, to }` for a run or a chip, `{ at }` for a decision, a tile or a mark; `draw` gives everything the element takes but its key and instants | `planTargetState` |
| `cells: (r) => Plan.heatCells(r.load)`, and likewise `weightCells`, `segmentCells`, `tableCells` and a `tableSeries`' cells | `cells: Plan.heatCells(Plan.values("load", (pct, at, row) => ({ value: some(pct) })))` | `planTargetState`, `planMeasures` |
| `layers: (r) => [Plan.layer(Chart.Line(points, { x, y }), { breach })]` over the row's own readings | `layers: [Plan.line(Plan.values("ontime", (pct) => ({ y: pct })), { breach })]`; `Plan.area`, `Plan.column`, `Plan.scatter` and `Plan.band` (`{ lo, hi }`) likewise, `Chart.ref*` beside them | `planMeasures` |
| `ports: (r) => [Plan.port({ at, label })]`, `markers: (r) => r.markers` | `ports: Plan.values("ports", (port) => ({ label: some(port.label) }))`, `markers: Plan.values("alerts", (alert) => ({ message: alert.message }))` | `planTargetState` |
| `children: (r) => r.children` | `children: "children"`: a `Dict` field of the row holding more of its own entries | `planMeasures` |
| `Plan.children((r) => r.presses, [series…])`, `Plan.children((g) => g, [series…])` | `Plan.children("presses", [series…])`: a `Dict` field of child rows; a group's members are a field of its entry (`groupToDicts(…).map(($, members) => ({ members }))`) | `planTargetState` |
| `edit: { items, key, start, end }`, `edit: { items, key, at }` (`PlanEditInput`, `PlanPointEditInput`) | `edit: true` beside `Plan.items(field, times, draw)` (`PlanItemsEdit`) | `planRowDrop` |
| `edit: { items, create: (drop, entry, key) => ({ key: …, … }) }` | `edit: { create: (drop, entry, key) => ({ … }) }`: the item goes in under `drop.id`, which the canvas mints | `planRowDrop` |

A function of the row stays for anything that reads no collection, and inline
rows may still map a collection in one; `edit` needs the named read.

### Behaviour that changed

- **A dropped card's id is minted.** The item `create` builds joins the row's
  collection under `drop.id`, unique among every element the canvas holds,
  where it took whatever key `create` gave it.
- **A table's values take typed numbers.** `edit: true` on
  `Plan.series.table` (its `cells`) or on a `Plan.tableSeries` position, its
  cells a `Plan.values` read drawing each value as stored (`value: some(v)`):
  at the Plan's finest zoom, a number typed into a cell replaces the one value
  its bucket holds, at that value's date, adds one at the bucket's start where
  none is, and cleared deletes it; at a coarser zoom a cell is a summary and
  takes none. Which cells take typing, and how, is the renderer's.
- **Moves by id.** A move along a row writes the item's named times. A move to
  another row takes the item out of the first row's collection under its id
  and puts it in the second's under the same id. A move onto a row holding the
  id is refused.
- **A parent's `count`** counts the leaf rows beneath it that draw a value in
  the bucket, a parent child adding its own count. It counted its children's
  cells, so a grandparent counted its parents.
- **A table row draws its own values per position**: its own cells where its
  collection holds any for the row, its children's subtotal otherwise. A row
  with values in one position and none in another draws both.
- **Refusals at build**, each in words naming the field: `Plan.items` over a
  collection keyed by a DateTime, which is values over time; `Plan.values`
  over one keyed by `String` off an ordinal axis; a read of a field that is
  no `Dict`; a read outside a series; `edit` beside elements given as a
  function, over a read of values, or over items keyed by another id than a
  String, since a drop mints its id as text; a tree's `children` naming a
  field of another type than the row's, or keyed by a DateTime; a table's
  `edit` beside cells given as a function, or over a draw giving another
  number than each value.
- **Any id keys them (#1540).** Items and a tree's children are keyed by an
  id of any type but a DateTime, as child rows are: a String's element key is
  the id, any other's the id as East prints it.

## A cell at a time (#1438)

A Plan over a record's paged rows, beside their nested series index, reads
the rows lean and each collection a cell at a time through the index: only
the cells in view, at the resolution shown. Its root carries what it reads of
the index, and the record's binding carries what the reader needs of e3.

### The wire

`PlanRootType` (`Plan.Types.Root`) gains `nested: Option<PlanNestedType>`:
none, except over a record's rows paged beside their nested series index.
`PlanNestedType` carries the index by name, the binding it is read through by
its id (the record's, whatever a Slice narrows of it), the index's tile and
the periods it keeps its totals at (`summary` and `totals`, a list each since
#1739, below; one summary tile before it), what each series reads of it
(`PlanNestedUseType`: the
collection's place, the levels its items are filed at, how its rows shade past
the cap, how its parents read) and `rows`, the function that draws a window of
lean rows filled with the cells read, the drafted rows in their places, and the
rows' shading past the cap (`PlanNestedShadingType`).

A record's indexed binding (`Data.bindPaged(record, { indexes })`, east-ui's
`IndexedSourceType`) gains `maintenance` (#1437), each nested series and
summary index's maintenance for one row, and `fill`, e3's fill of a page of
lean rows with the items of a cell read. A record Slice's handle
(`RecordSliceHandleType`) gains `source`, the binding it narrows.

A `Plan` value serialized before them does not decode against them; stored
`UIComponentType` values re-emit. No author changes a line.

## One save door, one series list (#1541)

Before #1541 a Plan's rows were saved through an `editing` object taking a
commit of the host's own (`onApply`), an adapter over rows held in page state
(`onUpdate`), an observer and a check, and its series were picked through a
handle the author bound beside the Plan (`Plan.pick`) and passed in place of
`series`. Now the rows save through the record they are read from, and the
series are one list the Plan picks from itself.

The wire does not change: the root's `editing` and `pick` are what they were.

### Removals and their replacements

| Removed | Replacement | Example |
|---|---|---|
| `editing={{ onApply: Record.onApply(record, { keyed: true }) }}` | `record={Record.bind(record)}`: the record the rows are read from — `data`'s, or the `slice`'s `rows` source's — its record declaring `patch: mutation.patch()`. Save commits the drafts to it by key, as one checked batch | `planRowDrop`, `planNestedAll` |
| `editing.onPatch`, `editing.ready` | the props `onPatch` and `ready`, each beside `record` | `planRowDrop` |
| `editing.onUpdate`, and an `onApply` of the host's own | none: `record` is the Plan's one save door, so a Plan over data that is no record does not edit. Keep the rows in a record | `planRowDrop` |
| `Plan.pick(key, all, { hidden })`, passed as `pick` | `series={all}` and `hidden={[…]}`, the keys off to start. Where `library` lists `Plan.library.series()` the Series tab switches each series on and off, kept under the Plan's `id`; without it nothing is bound, and `hidden` names the series the Plan does not draw | `planTargetState`, `planNestedAll` |

Each is refused at build, naming its replacement: `editing` by each of its
parts, `pick` by `series` and `hidden`. `Plan.pick` itself is gone, so a
TypeScript build stops at it before the Plan is built: give the list it was
given to `series`.

### Behaviour that changed

- **Every series is listed, a `views` as its members.** The Series tab lists
  every series of the tree, each followed by the series nested in it — one
  switched off takes them with it — and each member of a `views` and each
  case of a `kinds` alone, since neither block draws a row of its own. A
  member switched off takes its rows alone, and the entry's children nest
  under the first member left, which carries the fold. With every member off
  the entry draws no row, and none beneath one. A resources series or a case
  switched off takes the events landing on its rows with it: they draw
  nowhere, never on an Unassigned row.
- **What `hidden` may name.** Any series of `series`, nested or not, or a
  member of a `views` or a case of a `kinds`, by its key. A key naming no
  series, or a `views` or a `kinds` block itself, is refused at build,
  listing the keys it may name. A list known only as it runs (an East
  expression) is listed whole, a series a line, and a key naming none of them
  is ignored.
- **The pick is the Plan's.** Its state is kept under `plan.<id>.pick`
  (`plan.pick` with no `id`), and what the tab switches is kept for the viewer
  under that key. A viewer's choice made through an earlier `Plan.pick` key is
  not carried over.
- **A draft draws as the canvas does.** The editing session makes a drafted
  entry's rows with the same series left out. A gesture still writes the data
  whichever series show.
- **A canvas's series are written out once.** Every window, every window with
  the drafts in place and every drafted entry is made by one function the root
  holds, so a Plan's program no longer grows with the places its rows are made.

### Renderer (`@elaraai/e3-ui-components`)

Nothing changes: the tab's lines are the pick's items, as before.

## An item's status, from its map (#1541)

Before #1541 a run's map returned a tone alone as `status` (`"warning"` drew
the over-dwell ring), a tile's returned one as `tone`, and a chip and a mark
had no status. Now the map of any data series item — a run, a tile, a chip or
a mark — returns `status: Plan.status(words, tone, { ring? })`: its words,
its tone (success, warning, danger, info or neutral), and whether it draws as
an open ring. It is what an event kind's status case gives an event
(`Schedule.events`' `status: { field, cases }`, unchanged), and the same type:
`Plan.Types.Status` is `Schedule.Types.Status`.

### The wire

- `Plan.Types.Run.status` is `Option<Plan.Types.Status>`
  (`{ label, tone, ring }`), where it was an `Option` of a tone.
- `Plan.Types.BucketEvent.tone` is gone, and `status`, the same `Option`,
  stands in its place.
- `Plan.Types.Chip` gains `status` after `state`, and `Plan.Types.EventMark`
  after `kind`.

A stored `UIComponentType` value re-emits (`WIRE_MIGRATION.md`).

### Removals and their replacements

| Removed | Replacement | Example |
|---|---|---|
| a run map's `status: "warning"` (a tone, or an `Option` of one) | `status: Plan.status("Over dwell", "warning")`; an `Option` of a status passes as it is | `planTargetState`, `planStatuses` |
| a tile map's `tone: "warning"` | `status: Plan.status("Late", "warning")` | `planTargetState`, `planStatuses` |
| `Plan.run({ status: "warning" })`, `Plan.event({ tone: "warning" })` | the same `status` | `planStatuses` |

Each is refused at build, naming `Plan.status`: a bare tone given as
`status`, or an `Option` of one, and a tile's `tone`.

### Behaviour that changed

- **Every tone draws.** A bar, a tile and a chip wear a 1.5px ring in the
  tone's colour, just outside the box, whatever their lifecycle look. A bar
  drew a warning's alone before, and a chip none. A mark draws its glyph in
  the tone: a milestone's dot, a decision's diamond, an exception's triangle
  and an icon.
- **`ring: true` draws the item open.** A bar, a tile and a chip lose their
  fill and wear the ring just inside their edge; a milestone's dot is an open
  dot; a decision's diamond is open, applied or not; an icon wears the ring
  round it. An exception's triangle has no inside to open and draws as any
  other. An item its drafts changed keeps the drafted look.
- **A danger outranks an overlap.** An item in an overlap pair wears the warn
  ring in its status's place, but a danger status keeps its own, as a tile's
  did.
- **Its name says its words.** An item's accessible name ends in its status's
  words (`…, actual, Over dwell`), where a run's and a tile's said the tone's
  name (`…, actual, warning`).
- **An event kind's chips take the warning ring.** An event whose status case
  has the warning tone rings its bar and its tile, as before, and now its
  chip; its mark is an exception, as before. A case of any other tone draws
  nothing on the Plan, and a warning case with `ring: true` draws the ring,
  not the open form: an event kind's events draw as they did.

### Renderer (`@elaraai/e3-ui-components`)

Each of the four elements sets `data-tone` and `data-ring` from its status
(`shared/status.ts`), and the recipes draw them (`planElementStatus`,
`planStatusTones`). A bar's `data-stuck` is gone: it is `data-tone="warning"`.
`PlanMessages.tileName` takes `status` where it took `tone`, and `chipName`
and `markName` gain it: a host's translation of those three takes the
status's words.

## The rows are the resources (#1541)

Before #1541 a Plan drew its event kinds on resources it was handed beside its
rows: a dataset per resource kind (`resources`, each
`Schedule.resources(rows, { … })`), whose rows the Plan made apart from its
own. Now the rows are the resources. An event kind lands on a series of the
Plan's own rows — `Plan.series.resources(Row, { key, title, icon, label, … })`,
or a case of `Plan.series.kinds(Row, field, cases)` — and its
`resource: { field, of }` names that series by its key. The record the rows
are read from, through `data` or the rail's `rows` source, holds the
resources, and everything the Plan does with its rows — nesting, tables,
paging through a nested series index, the editing session, the Series tab —
it does with them.

```tsx
// Before: a resource kind beside the rows.
<Plan axis={axis} resources={{ presses: Schedule.resources(presses.read(), { name: "Press", icon: "print", label: (p) => p.name }) }}
  events={{ job: Schedule.events(jobs, { …, resource: { field: "press", of: "presses" } }) }} />

// Now: the presses are the rows, and the jobs land on their series.
<Plan axis={axis} data={presses.read()}
  series={[Plan.series.resources(PrintPress, { key: "presses", title: "Presses", icon: "print", label: (p) => p.name })]}
  events={{ job: Schedule.events(jobs, { …, resource: { field: "press", of: "presses" } }) }} />
```

### The wire

The payload loses `resources` and `blocks`, its `paged` becomes a Boolean,
and it gains `landings` and `seam`; the root gains `unnarrowed`; a series
value gains the arms `resources` and `kinds` (`WIRE_MIGRATION.md`). A stored
`UIComponentType` value re-emits.

### Removals and their replacements

| Removed | Replacement | Example |
|---|---|---|
| `resources={{ <slot>: Schedule.resources(rows, { … }) }}` | the rows themselves, `data` or the rail's `rows` source, and a resources series of them, its key what `of` names | `planEvents`, `planWording`, `planConflicts`, `planOptimise` |
| a resource kind for each kind of row | one record of rows, and `Plan.series.kinds(Row, field, cases)`: a case for each case of the variant `field`, each a resources series' config or `false`, its key the case's name unless it gives `key` | `planPrintWorks`, `planEventLinks` |
| `Schedule.resources`' `group` | a group row the resources nest in: `Plan.series.group` with `children` | `planPrintWorks` |
| `Schedule.resources`' `parent`, `rollup` and `collapsed` | a tree: `children: "field"` with `rollup`, and `collapsed` | |
| `Schedule.resources`' `sub`, `value` and `status` | the series' or the case's own | `planEventLinks` |
| `Schedule.resources`' `measures: [series]` | the series' or the case's `series`, drawn beneath its row | `planPrintWorks` |
| a paged resource kind | the rows paged (`data={Data.bindPaged(record)}`, or the rail's `rows` source), each event kind read a cell at a time through its own source of the rail | `planWindows`, `planOptimiseWindows` |
| a rail source named after a resource kind | the rail's `rows` source | `planSeriesByHall`, `planRecordIndexes` |

A Plan given `resources` is refused at build, naming the series that replace
it. `Schedule.resources` keeps what the Calendar, the Roster and the
Allocation read; the options only a Plan read are refused, each naming
`Plan.series.resources`' own, and `Schedule.Types.PlanResources` and
`Schedule.Types.PlanResourceRow` are gone.

### Behaviour that changed

- **What a kind lands on.** `of` names a resources series or a `kinds` case
  by its key, or one for each case of a variant field
  (`{ bay: "bay", van: "van" }`). A name that is neither is refused at
  build, and so is a field that does not hold the series' key type, naming
  the field and both types. A resource's key is a `String`; the rows beneath
  a resource, which a kind's `child` lands on, are keyed by any type (*Rows
  beneath a resource*, below), and so is an event kind's own record.
- **How a resource's row draws.** It draws a row for each way the kinds
  landing on it draw: the first on the row itself, each other a row after it,
  labelled by its kinds' names. Then come its `series`, then its `children`, as
  a resource kind's did. With no kind landing on it, it is the resource's own
  empty lane.
- **A series beneath a resource may leave out `label`**, in a resources
  series' or a case's `series`: its row is named by the resource's. Anywhere
  else a series with no `label` is refused at build, naming where it sits.
- **The cases are exhaustive.** A `kinds` lists every case of its field,
  `false` for one not drawn, so a case the variant gains fails to compile until
  it is listed. Its callbacks are handed the case's value after the row and its
  key: `(row, key, value)`.
- **One case, on one series.** `case: [field, tag]` does the same for a
  single series: a span, buckets, chart, heat, table, cards or events series,
  a group, a `views` or a resources series. It draws the rows whose `field`
  holds the case `tag`, and each of its functions of the row is handed the
  case's value after the row and its key:
  `Plan.series.chart(Row, { case: ["kind", "kpi"], label: (row, key, kpi) => kpi.name, … })`,
  where a series wrote `match: (r) => r.kind.hasTag("kpi")` and
  `r.kind.unwrap("kpi")` in each accessor. Its own `match` stays, for a test of
  the case's value, which it is handed too. A member of a `views` is built
  before the views are, so one that reads the value names the `case` itself.
  A field that holds no variant, or a tag that is no case of it, fails to
  compile, and is refused at build naming the field and its cases
  (`planTargetState`).
- **Every kind over paged rows is read a cell at a time**, through its source
  of the rail, over the resources the rows in view hold. One with no source,
  or whose source lists no series or no summary index, is refused at build,
  naming the indexes to declare. Over rows read whole nothing changes: a kind
  with no source is read whole within the cap, and an event on no resource
  draws on the Unassigned row.
- **The rail counts the `rows` source in the Plan's word for its rows**
  (`vocabulary.rows`), and the footer's line names it so. A resource kind's
  source was counted in its kind's name.
- **A resource the page does not hold is still named.** Over rows read a page
  at a time, and outside the rail's narrowing, the inspector, a bulk edit's
  choices and the Backlog's cards name a resource by its row, read by its key.
- **A paged canvas reads its rows again when the data they read moves.** A
  new value of a dataset its rows read draws again. Before, it waited for the
  paged source's revision to move.
- **A series of a row that fails fails the Plan,** over rows read whole, until
  the next good commit. A paged window's read, and an event kind's own, still
  fail on the footer's line.
- **`inspector` no longer needs `events`.** A Plan of rows alone is given its
  pane too, where it was refused at build: a selected row shows its own
  fields, as a resource's row does. Over a row, with or without event kinds,
  the pane shows the refusals holding Save while `ready` refuses the entry
  the row came from, each naming its field, as it does over an event's form.
  With no event kinds, Nothing selected leaves out the hint about clicking an
  event.

### Renderer (`@elaraai/e3-ui-components`)

The events join the canvas's rows through the payload's `seam` wherever the
canvas makes them, a whole canvas, a page's window or a nested window:
`placed` files the events read over a window, and `place` fills that window's
landing rows with them. A kind's cells are read for the landing rows in view.
A row of a landing's own series shows in the inspector as its resource. The
refusals over a row are its canvas's to read (`PlanCanvasInspect.refusals`),
from the session its rows save through, by the shared
`sessionEntryRefusals`.

## One `canDrop`, over what a drop would do (#1541)

Before #1541 a Plan took one of two checks, told apart by its East type: a
drag's, `Fn(DragEvent) → Boolean`, over `data`'s rows, and an event kind's,
`Fn(Schedule.Types.Candidate) → Option<String>`. Now it takes one,
`Fn(Plan.Types.Candidate) → Option<String>`, asked of every drop — an event
kind's and one on `data`'s rows alike — where the drag rests and again before
the drop becomes an unsaved edit. `some(message)` refuses it, and the message
is what the ghost says; `none` lets it land.

A candidate says:

| Field | What it says |
|---|---|
| `gesture` | `add` (`duplicate`, an alt-drag copy), `move`, `remove` (to the trash, or back to its library) or `resize` (the end that moved) |
| `into` | the event kind, by its slot, or the data series, by its key |
| `from` | a `template` (its key), a library tab's `card`, a `backlog` event, an `event`, or a data series' `item` (`{ row, key }`, the row's id as text) |
| `onto` | the event or the item it lands on, where it lands on one |
| `row` | the row it would land on, a `Plan.Types.RowId`; `none` for a `remove` |
| `lane` | the lane it would sit in, where its row has lanes |
| `start`, `end` | its instants there, on the axis's arm; `none` for a `remove`, and `end` for a card whose item its series makes as it lands |

For an event kind's drop, `row` is the resource's own row: the landing row of
the series its kind lands on, whichever row beside it the kind draws on. So a
check reads the series' key and the path's last step, the resource's key. On
no resource it is the kind's Unassigned row.

### The wire

The root's `canDrop` changes type, and the payload loses its own
(`WIRE_MIGRATION.md`). A stored `UIComponentType` value re-emits.

### Removals and their replacements

| Removed | Replacement |
|---|---|
| `canDrop={fn(DragEvent) => Boolean}` over `data`'s rows | `canDrop={fn(Plan.Types.Candidate) => Option<String>}`: `add.into.row` is `candidate.row`, typed (`East.print(row)` is the text a drag named it by); `add.from` is `candidate.from`'s `card`; a moved element is `candidate.from`'s `item`; answer `some(message)` to refuse |
| `canDrop={fn(Schedule.Types.Candidate) => Option<String>}` | the same check over `Plan.Types.Candidate`: `kind` is `into`'s `kind`; `from`'s `backlog` and `event` name the event by its kind and key; `resource` is `row`; `start` and `end` are Options of the axis's instants |

A check of either older type is refused at build, naming what it is rewritten
against.

### Behaviour that changed

- A refusal on one of `data`'s rows says why on the ghost, as an event kind's
  does, and a keyboard carry announces it.
- An author's card landing on an event, and an event returned to the Backlog
  tab, are asked of `canDrop` too.

### Renderer (`@elaraai/e3-ui-components`)

One module makes the candidate (`plan/edit/candidate.ts`), for an event kind's
gesture and for one on a data series' row, and one veto asks it, its answers
kept while the check is the same function.

## A lock on one event or item (#1541)

Before #1541 a whole event kind was editable or not, by its record's binding,
and a whole data series by its `edit`. Now one event, or one item, can be held
where it is by the application's own rule:

```tsx
job: Schedule.events(jobs, {
    name: "Print job", icon: "file-lines", title: "title", start: "start", end: "end",
    resource: { field: "press", of: "presses" }, state: "state",
    // A job under way is locked.
    locked: (job, key) => job.state.hasTag("in-progress"),
}),
```

and on a data series, in the item's map:

```tsx
runs: Plan.items("jobs", { from: "start", to: "end" }, (job, id) => ({ label: job.label, state: "confirmed", locked: job.shipped })),
```

A locked event or item:

- is drawn as any other and says why on hover, and its accessible name ends
  `locked`;
- is not moved or resized, by the pointer or the keyboard, and takes no card;
- is not removed: a drag to the Backlog tab, Delete and the Delete key leave it;
- shows its form read only in the inspector, under a banner that says it is
  locked; among several selected, the bulk edit, a shift, Duplicate and Delete
  reach the others alone, and the pane says how many are locked;
- is not changed by an optimiser's answer: an answer that changes or removes
  it is refused whole, naming it.

A drop that would change it is refused where the drag rests, the ghost saying
`<its title> is locked`. A selection it is part of moves together or not at
all, so it holds the others where they are.

The rule is read with the event's drafts in place, so an unsaved change that
makes an event locked locks it at once, and Undo takes that back.

### The wire

`Plan.Types` items gain `locked` (`WIRE_MIGRATION.md`). A stored
`UIComponentType` value re-emits.

### Renderer (`@elaraai/e3-ui-components`)

One rule holds a locked event against every gesture: the Plan's event editing
(`plan/edit/events.ts`) records nothing of a gesture that changes or removes
one, whatever asked. What draws a locked event says why before a gesture
gets there.

## A library tab's cards make events (#1541)

Before #1541 a card of an author's tab did one thing on an event kind's row:
dropped on an event, it set what the tab's `drop` patch sets. A new event came
only from a template of its kind, in the Events tab. Now a tab's cards can
make events too, with `create`:

```tsx
Plan.library.tab(orders.read(), {
    name: "Orders", icon: "inbox", label: (o) => o.title, group: (o) => o.customer,
    // A card dropped on a press makes a job there, as a template does.
    create: {
        kind: "job",
        duration: (o) => variant("hours", o.sheets.divide(8000.0)),
        values: (o) => ({ title: o.title, customer: o.customer, sheets: o.sheets, state: variant("proposed", variant("added", null)), stock: variant("coated", null), due: none }),
    },
}),
```

| Field | What it says |
|---|---|
| `kind` | the event kind its cards make an event of, by its slot in `events` |
| `duration` | how long the event runs: a span kind's cards give it, an instant kind's give none |
| `at` | when it starts, where it is dropped on a whole day; left out, the day's start |
| `values` | the new event's own fields: every field of the kind's row but its start, its end and its resource |

A card lands as a template of the kind does: on a row the kind draws on, at
the bucket under the pointer, the ghost saying what lands where, the Plan's
`canDrop` asked with `from` the card. The new event's key is made from the
card's. A tab may take `drop` beside `create`: over an event of the patch's
kind a card sets what the patch sets, and anywhere else on a row of
`create`'s kind it makes an event.

The Plan refuses at build a `kind` it has no event kind for, a span kind's
`create` with no `duration`, an instant kind's with one, and `values` that
are not the kind's.

### The wire

A Plan's author's tab gains `create` (`WIRE_MIGRATION.md`). A stored
`UIComponentType` value re-emits.

### Renderer (`@elaraai/e3-ui-components`)

One path makes an event from a template, a kind's own or a card's
(`plan/edit/event-drag.ts`), and the kind's own `write` makes its row.

## Links kept in a record (#1541)

Before #1541 a Plan's links were a list built in code: `Plan.link` values,
each end a run (`Plan.ref`) or an event (`Plan.eventRef`). Nothing on the
canvas selected, changed or removed one. Now `links` also takes **link kinds**
by slot, each a kind of link over the app's own record, as the Schematic's
are:

```tsx
const flows = $.let(Record.bind(planLinkFlows));
<Plan
    …
    links={{
        flow: Plan.links(flows, {
            name: "Flow", icon: "arrow-right-long",
            from: { field: "from", of: { plate: "plate", job: "job", binding: "binding" } },
            to: { field: "to", of: { job: "job", binding: "binding", delivery: "delivery" } },
            quantity: { field: "sheets", unit: "k sheets" },
        }),
    }}
/>
```

| Option | What it says |
|---|---|
| `name`, `icon` | the kind's name and its Font Awesome solid icon: in the inspector, the notices and the history |
| `from`, `to` | each end, `{ field, of }`: the field holding the key of the event the link runs from, or to. With `of` an event kind's slot, the field holds a key of that kind, in the kind's own key type; with `of` a slot for each case, the field is a variant, each case holding a key of the kind it names |
| `quantity` | `{ field, unit?, format? }`: what the link moves, a Float or an Option of one. It weighs the ribbon and prints its caption; a link holding none draws at the thinnest weight, with no caption |
| `fields` | the inspector's form over the fields no end is (`Fields`); every such field unless given |
| `templates` | its presets, a templates record's: `Schedule.templates(rows, { name, group?, values })`, `values` every field of a link but its two ends. The library's Events tab lists them under the kind's name; a click holds one, and a link Connect draws takes its values |
| `rowKey` | a new link's key, built from its row: for a record keyed by another type than String or Integer |

A link kind's link is a row of the record, its key the link's identity. The
record is bound whole, with `Record.bind` and its patch door to edit it or
`Data.bind` to read it: a link has no times and its ends are keys, so the
rail narrows no link kind. The binding reads the record whole; its links are
decoded and drawn within the 10,000 an event kind's events are drawn under,
and past it none is drawn, the frame saying how many the kind holds, and
Connect draws none of it. A kind bound with `Data.bind` draws its links as a
link built in code is drawn: none is selected.

**Today's list stays.** `links={[Plan.link(…), …]}` is taken as it was, and a
slot may hold a list beside the kinds.

The Plan refuses at build, naming the option: a record that is not bound
whole; an end that is no `{ field, of }`, a field its row lacks, an Option,
or both ends naming one field; an `of` naming no event kind of the Plan,
naming the kinds it has; an end whose field does not hold its event kind's
key type, naming the field and both types; a quantity field that is neither
a Float nor an Option of one; templates written as a list in the code,
giving a time (`at` or `duration`) or a `source`, or whose `values` are not
the link's fields but its ends; and
a link kind under a slot an event kind has.

`canConnect={fn(Plan.Types.ConnectCandidate) => Option<String>}` is the veto
over a link the Connect tool would draw, on a Plan with a link kind: the
candidate is the link kind's slot and the two events, each by its kind's slot
and its key's text, and `some(message)` refuses it.

### Behaviour that changed

- **A link kind's links draw as a list's do**, in the links focus, from each
  link's `from` event to its `to` event wherever they draw, in their
  record's order. A far end the cells do not hold is read by its key.
- **A link kind's link is keyed on the canvas by its kind's slot and its
  row's key**, as East prints a reference (`(kind="flow", key="plates")`). A
  host or a test that named a link by the key a list gave it names it so.
- **A link kind's link selects.** A click on it selects it, Shift, Ctrl or
  Cmd adding it to the selection or taking it out; selected, it draws in the
  ink, its caption outlined. The Delete key removes it, as it removes a
  selected event, and so does the × beside its caption, where it has one. A
  link built in code selects nothing, as before.
- **A selected link shows in the inspector:** its kind, the two events it
  joins by their titles, what it moves, its form and Delete; several links,
  how many, and Delete. Events selected with links show as the events they
  are.
- **Every change is a draft** of the link kind's record, a step of the Plan's
  one history, saved through the record's patch door with the Plan's other
  drafts.
- **A kind holding more links than are read draws none**, and a notice says
  how many it holds.
- **Connect draws a link by hand.** While a link kind is bound with its patch
  door, the toolbar has the Schematic's tools for the same job: Select, and
  Connect. With Connect held, a drag from one event to another draws a link
  of the kind in place of moving the event. A line runs from the event to
  the pointer and into the start of an event the link may end at; the ghost
  names the link (`Flow · Catalogue covers → Menu cards`), or says why not:
  the kind's end holds no event of that kind (`Flow can't end at Catalogue
  plates`), or `canConnect`'s message. The drop makes the link a draft,
  selected, with its form in the inspector. With several link kinds
  editable, a menu beside the tools picks the kind Connect draws. The tool
  held is the viewer's, kept under the Plan's `id`. With Select held, the
  canvas's gestures are as they were.
- **An event kind a link kind's end names keeps the key made for a new
  event** where another Save took the same key: the two are a conflict to
  choose, as on a Schematic, where every other kind's new event goes on
  under the next key its session makes. A drafted link may name the event by
  that key.

### The wire

The Plan's payload gains `linkKinds` and `canConnect`, last
(`WIRE_MIGRATION.md`). The canvas's own `links` hold the links built in
code, as before. A stored `UIComponentType` value re-emits.

### Renderer (`@elaraai/e3-ui-components`)

A link kind's links join the canvas's own before anything reads them
(`plan/links/kinds.ts`), their drafts in place by the rule every kind held
whole shares (`shared/schedule/drafted-rows.ts`), so the links focus, the
ribbons and a far end's read take them as they are. Each editable kind is a
record of the Plan's shared editing, its session named by its slot.

## Rows beneath a resource, and a kind landing on them (#1541)

A resource's own child rows — the kinds of task a press takes, the bays of a
hall — are rows of the Plan beneath it, and an event kind lands a step down,
on the child row its event names.

| What | How it is written | Example |
|---|---|---|
| a case's child rows | `children: Plan.children("kinds", [series…])` on a `Plan.series.kinds` case, drawn after the case's `series` | `planPressTasks` |
| the same rows beneath every resource, from a list of the app's own | `Plan.children.of(() => kinds.read(), [series…])`: the rows a function of the row and its key returns, read with the row | `planPressKinds` |
| a case whose own row is not drawn | `row: false` on the case: its `series` and its `children` stand where its row would | `planOnePress` |
| a kind landing on a child row | `child: { field, of }` beside `resource`: `of` names a resources series among the resource's `children`, `field` the event's field holding the child row's key | `planPressTasks` |
| a lane for each case of a variant | `lane: "half"`, a variant field: every case draws its lane, event or none, in the order the landing series' `lanes` lists them, or by case name | `planPressTasks` |

- **Keys of any type.** A child row's Dict may be keyed by any type but a
  DateTime, which is a values collection: a variant, a number, a String. A
  resources series over it names the type (`keyType`), and a kind's `child`
  field holds a value of it. Beside a nested series index the record declares
  the rows, `index.nestedSeries.rows({ … })` — `rows({})` for rows that nest nothing
  of their own — and e3 holds each key in its own type (e3's
  `reference/record-indexes.md`).
- **Where a kind with `child` lands.** Only on the rows `child.of` names: its
  resource's own row draws none of its events and takes no drop of one. A
  drop on a child row writes the resource's field, the child's and, where the
  row has lanes, the lane's, as one draft. A carry by keyboard names no lane,
  so it keeps the event's own.
- **What is refused at build,** each in words naming the fix: a kind landing
  on a `row: false` case with no `child`; a `child.of` that names no
  resources series, or one not beneath the kind's resource, or one another
  kind lands on as its resource; a `child` field of another type than the
  rows' key; a series under `Plan.children.of` that declares `edit`, since a
  list's rows are read only; and child rows keyed by a DateTime, which are
  read with `Plan.values`.
- **Read a page at a time,** a kind's events are read by its resource,
  whichever of the resource's rows the view shows: a page that draws no row
  of the resource's own reads them by the rows beneath it. A pinned row's
  nested series are read wherever the view rests.
- **Past the event cap,** a paged kind's shading is filed by its resource, as
  its summary index files its events: each row beneath a resource draws its
  resource's shading, which no index splits by the row beneath.
- **One step beneath.** `child.of` names a series whose rows are the step
  beneath each resource's: one nested further down, beneath another series'
  rows, is refused at build, naming how many steps down it stands.

The Plan's payload gains an event kind's `child` and a landing's `under`
(`WIRE_MIGRATION.md`). A stored `UIComponentType` value re-emits.

## One templates record for every kind (#1544)

An app kept a templates record for each event kind, and a source of the rail
for each. It may now keep one: a record whose rows hold a variant field with
a case for each kind, and one source of the rail.

| Before | Now | Example |
|---|---|---|
| a templates record a kind, `Schedule.templates(jobTemplates.read(), { name, values: (t) => t.values, source: "jobTemplates" })` | one record, each kind reading its case: `Schedule.templates(presets.read(), { case: ["values", "job"], name, values: (_preset, _key, job) => job, source: "templates" })` | `planPrintWorksRecords` |

- `case: [field, tag]` is written as a series' `case` is: `field` a variant
  field of the rows, `tag` the kind's case of it. The kind's templates are the
  rows holding the case, and every accessor (`name`, `group`, `at`,
  `duration`, `values`) is handed the case's value after the row and its key.
- A field that holds no variant, or a tag that is no case of it, is refused at
  build, naming the field and its cases.
- A record a kind keeps for itself reads as before: `case` is left out.

Nothing of the Plan's payload changes.

## Totals a period each (#1739)

Before #1739 a nested series index kept each row's totals at one tile, its
`summary`, and the record's totals a month at a time. Past the cap a Plan
shaded its rows only at a zoom that tile divided, and drew them hatched at any
other with nothing on the page to say why; and the horizon added the months up
into a quarter's or a year's bar, counting an item once for each month it
touched. Now the index names the periods it keeps each at, and the Plan reads
the period it draws.

| Before | Now | Example |
|---|---|---|
| `index.nestedSeries({ collections, tile: "week", summary: "month" })` | `summary: ["week", "month"]`: each row's totals at every period listed. A list of one keeps what the one tile kept | `planNestedAll` |
| the record's totals, a month at a time | `totals: ["month", "quarter", "year"]`: the periods the record's totals are kept at across its rows — these three where it is left out | `planNestedAll` |

`summary` given as one tile is refused as the record is built, naming the
list it takes. Both are the record's declaration, which is e3's
(`reference/record-indexes.md`): none of the Plan's own props changes.

### Behaviour that changed

- **Past the cap, a row shades at the zoom's own period** where `summary`
  lists it: from the week's totals at a week's zoom, from the month's at a
  month's. At a zoom `summary` does not list, it shades from the coarsest
  period listed that divides the column, as a quarter does from its months.
- **Where no period listed divides the column, the Plan says so.** The rows
  past the cap are hatched, and the frame draws the notice a Plan of event
  kinds draws past its own cap: how many items are in view, and the
  resolution to switch to, the finest `summary` lists.
- **A horizon's bar counts an item once.** The bars are a period `totals`
  lists, the finest that leaves each bar room on the track, read as the index
  keeps it: a job over a month's end is in both months' bars and once in
  their quarter's, where a quarter's bar was its months' added up.

### The wire

`PlanNestedType`'s `summary` is those periods, finest first, where it was one
tile or none, and it gains `totals` after it; a record's indexed binding
carries the same two in its nested part (`WIRE_MIGRATION.md`). A stored
`UIComponentType` value re-emits.

## Extracted contracts (do this first when migrating imports)

The shared audit vocabulary outlived the Planner and moved to `contracts/`:

| Old import (planner/types.js) | New home |
|---|---|
| `PlannerStateType`, `PlannerFlavourType` | `contracts/states.ts` (same names, wire-identical) |
| `PlannerApprovalType` | use `ApprovalStateType` (`contracts/review.ts` / `approval.ts`) — structural twin, wire-identical |
| `PlannerApproveEventType` | use `RowRefType` (`contracts/review.ts` / `approval.ts`) — structural twin, wire-identical |

`Blend.Types.State` still resolves to `PlannerStateType` and its data round-trips
unchanged. The old east-ui `Roster` and `Board` are retired by #1160 / #1174;
weekly staffing uses e3-ui `Roster` and its record-backed week model. See
[Roster Spec](./proposals/Roster%20Spec.md) for the replacement API.

## 1:1 recipes

Every Plan is defined ONE way: keyed `data` (`Dict<K, R>` — key it at the
call site with `rows.toDict((_$, r) => r.id)`) + `series` (`Plan.series.*`
per row series, the list the layout) + root resolvers. **Re-keying is real
migration work**: the chosen key is the path segment of every row the entry
makes — what `Plan.ref` names in `links`, what `onSelect` / review callbacks
report inside the row id, and what `seek` lands on. Pick the row's stable
domain id, never an index.

### `<Gantt>` → `<Plan>` with a span series

```tsx
// Before                                         // After
<Gantt data={rows} columns={["task","owner"]}     <Plan axis={Plan.axis({ window, resolution: "week", now })}
  rowSpec={r => ({ tasks: [Gantt.Task({            data={rows.toDict((_$, r) => r.task, (_$, r) => r)}
    start: r.start, end: r.end })] })} />           series={[Plan.series.span(Row, {
                                                      key: "jobs", title: "Jobs",
                                                      label: r => r.task, sub: r => some(r.owner),
                                                      runs: (r, k) => [Plan.run({ key: k,
                                                        start: r.start, end: r.end,
                                                        label: r.task, state: variant("confirmed", null) })],
                                                    })]} />
```

- **Lifecycle**: `Gantt.Task.state` (`PlannerStateType` shorthands) maps
  onto the richer `EventStateType` — `"committed"` → `"confirmed"` (or
  `"actual"` for observed history), `"added"` → `proposed(added)`,
  `"model"` → `proposed(recommended)`, `"removed"` → `proposed(removed)`,
  `"rejected"` → `"rejected"`. `Plan.run` accepts the same string
  shorthands plus `"estimated"` / `"in-progress"` / `"actual"`.
- **Milestones** → an `events` series (`Plan.mark({ kind: "milestone" })`);
  the interim/release distinction becomes `icon` / `label`.
- **Columns pane**: the Plan gutter carries `label` + `sub` + `value` per
  row (widen with `style.gutterWidth`). A multi-column data pane has no
  Plan equivalent by design — put extra measures in a `Plan.series.table`
  row series or a paired `<Table>`.
- **Progress fills**: `Plan.run` has no progress fraction — carry it in
  its `quantity` (`Plan.quantity(62, { unit: "%" })`) or a paired heat/table
  series.
- **axis.tier / striped / showToday**: resolution ≙ tier; `now` draws the
  divider (omit for none); striping is not part of the Plan language.
- **Task move/resize drags**: the tasks a row moves are a `Dict` of it, keyed
  by the task's id and read with `Plan.items("tasks", { from: "start", to:
  "end" }, draw)`; the series declares `edit: true`, and a run moves and
  resizes (#825, #1436). Library `add` drops (snapped bucket instants) are
  drafts of the editing session: `edit: { create }` builds the item, which
  joins the row's tasks under the id the canvas mints (#880).
  `onTaskProgressChange` has no equivalent.
- **Review**: none (#1260). A Plan's changes are drafts its history item
  saves together; a sign-off an app keeps is a field of its own record.

### `<Planner.Point>` → `<Plan>` with a buckets series

```tsx
Plan.series.buckets(Row, {
  key: "vans", title: "Vans", label: r => r.name,
  lanes: r => [{ key: "am", label: some("AM") }, { key: "pm", label: some("PM") }],
  // A van's slots by id, its markers by the instant each flags (#1436).
  events: Plan.items("slots", { at: "at" }, (slot) => ({ lane: some(slot.lane), state: slot.state })),
  markers: Plan.values("markers", (marker) => ({ message: marker.message })),
})
```

- `Planner.event` tiles → `Plan.event` (same `color` / `colorPalette` /
  `stretch` / `content` / `animation` channels; its `tone` is a `status`,
  `Plan.status(words, tone)`, since #1541);
  AM/PM buckets → `lanes`; `Planner.marker` → `Plan.marker`.
- `popover` / `hovercard` move OFF the tile onto the root's generalized
  `popover` / `hover` resolvers over `Plan.Types.ElementRef`.
- **Number / ordinal axes ARE carried over (#631 — reversing the call
  #571 recorded here).** A Plan's axis is `{ time | number | ordinal }`,
  declared once and carried by every element instant (`Plan.Types.Instant`
  — the Planner's slot type, verbatim):
  - `Planner.axis.time({ resolution })` → `Plan.axis({ resolution, … })`
    (the time shorthand; `Plan.axis.time` spells it);
  - `Planner.axis.number({ range, buckets })` → `Plan.axis.number({ window:
    { min, max }, step, now?, format? })` — window ÷ step = buckets, edges on
    whole steps; the horizon brush and the window keys ride the bound
    slice's `float` / `integer` range exactly as they ride `datetime`;
  - `Planner.axis.ordinal({ … })` → `Plan.axis.ordinal({ values, now? })` —
    the values are the buckets; no slice arm, no brush; an interval END
    names its LAST bucket (inclusive);
  - `Planner.at.time / .number / .ordinal` → `Plan.at.time / .number /
    .ordinal` — needed only for element RECORDS written as data (a
    `Plan.Types.HeatCell` array, a stored `Plan.Types.Run`). The element
    builders (`Plan.run` / `event` / `chip` / `mark` / `marker` / `decision`
    / `port`, `Plan.tableCells`) and the chart x accessors wrap a `Date` /
    number / string, or a `DateTime` / `Float` / `Integer` / `String`
    expression, by its type — `Plan.run({ start: j.start })` over a
    `start: FloatType` field lands on the number arm with nothing written.
  - The Planner's single-axis-kind rule holds TWICE: the kind is a TYPE —
    `Plan.axis.number(…)` fixes the tag's `K`, builders brand their results
    with the kind their instants' static types imply, series collect their
    elements' kinds, and a series on another arm fails to compile at the
    `<Plan>` tag (the brand is phantom: no wire change) — and kind-erased
    values (stored records, `$.let`-bound axes / `$.const`-bound series
    lists, East-mapped element lists, chart rows) are held to the axis at
    render by a diagnostic naming the row and the arm.
  A "day 1..8" Planner canvas is `planNumberAxis`; a workflow-phase one
  `planOrdinalAxis`.
- **DnD**: drops report the bucket START INSTANT as the slot, per the axis
  arm — time: Z-less ISO (`add.into.slot.parse(DateTimeType)`); number: a
  decimal (`parse(FloatType)`); ordinal: the value — no composite `"5:pm"`
  keys; the receiving series decides the lane. Temporal vetoes ("no drops
  left of now") are a `canDrop` check over the candidate's `start`.

### `<Planner.Span>` → `<Plan>` with a span series

Same as the Gantt recipe; `endSlot` spans become `Plan.run` start/end.

### `<AlignedStack>` → ONE `<Plan>`

The alignment contract is the Plan's whole premise: a Chart lane is a
`Plan.series.chart` row (Chart.Line/Column/Area/Scatter/Band layers AS DATA
on the shared scale), a Matrix/Trace/Calendar lane is a `heat` row, a Table
lane a `table` row, a Gantt lane a `span` row, a Planner lane a `buckets` /
`cards` row. `planTargetState` is the worked flagship. The standalone
components keep their per-component `plotGutter` prop and the renderer-side
`PlotGutterProvider` context for hand-built layouts, but there is no
gutter-imposing stack container any more.

## Example map (what guards what now)

Updated for #1200: the consolidated examples live in e3-ui. Historical example
names in the historical narrative describe the earlier migration;
the tables point to the current corpus. The separate 200-row `planFill` stress
example was retired; `planWindows` and `planRecordIndexes` cover paged scale.

| Retired example | Plan equivalent |
|---|---|
| `ganttBasic` | `planTargetState` |
| `ganttVariants` (presets/axis/fill/stress/callbacks) | `planVariants` (configurator + aside), `planTargetState` (lifecycle flavours and bounded fill), `planWindows` (paged scale) |
| `ganttReactiveDrag` | `planRowDrop` (a drop is a draft, and runs move and resize, #825; Save commits them) |
| `ganttReview` | none: review is removed (#1260) |
| `ganttLibraryDnd` | `planRowDrop` |
| `plannerPoint` | `planTargetState`; its `number` axis → `planNumberAxis` (#631) |
| `plannerVariants` (states/stretch/tones/colors/markers/buckets/mixed/percell/popover/hovercard) | `planTargetState` (colour channels, cards and root resolvers); day/hour axes → `planVariants` sprint preset; number ranges → `planNumberAxis`, ordinal phases → `planOrdinalAxis` (#631) |
| `plannerReview` | none: review is removed (#1260) |
| `plannerLibraryDnd` (add + veto + review loop) | `planRowDrop` (drops from the Plan's library panel, moves and resizes in one session) |
| `plannerSpan` | `planTargetState` |
| `plannerFill` | `planTargetState` |
| `alignedStackAll` | `planTargetState` (all kinds, one axis), `planMeasures` (chart compositions) |
| `alignedStackLibraryDnd` | `planRowDrop` |

`sliceGanttChrome` → `slicePlanChrome`. `dockBesidePlanner`, a `<Dock>` beside the
canvas, became `dockBesidePlan` and is removed (#1258): the Plan renders in its
frame, whose panes it holds.
