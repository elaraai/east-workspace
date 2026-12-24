# e3-ui

The author-facing bridge between e3 and east-ui. `ui()` declares a UI task;
`Data`, `Record` and `Func` bind workspace data and operations into its
reactive UI. Component tags and their typed payloads live here. React
renderers live in `e3-ui-components`.

Follow [STANDARDS.md](STANDARDS.md), the canonical
[UI prop patterns](../../../../docs/conventions/EAST_UI_PROP_PATTERNS.md)
and [East interop conventions](../../../../docs/conventions/EAST_TS_INTEROP.md).
This guide adds builder-specific decisions; it does not replace those standards.

## Developing a component that uses BuilderFrame

### Establish the API and reuse before implementation

Read Plan, Studio and Query on the actual dependency branch. Search the tested
example index for the intended capabilities, then inspect the matching example
and implementation. A mock is evidence for domain layout and workflow; it is
not the authority for shared component behavior or typography. Do not treat
another unfinished component, including Calendar, as the standard merely
because it is the most recent implementation.

Before building a new API, present a concrete minimal example and a full bound
example, including Slice, editing and the narrow layout. List the existing
components, hooks and recipes to reuse. Record mock conflicts as mock behavior,
existing behavior, proposed behavior and consequence. Resolve domain choices
with the user, and update the issue/spec with accepted decisions.

| Concern | Owner |
| --- | --- |
| Public JSX tag, domain types, validation and accessor adaptation | This package |
| Internal frame composition, interaction and rendering | `e3-ui-components` |
| BuilderFrame, Toolbar, Slice controls, editing, Library, FieldForm and theme recipes | `east-ui-components` and its shared contracts |
| Pure domain calculations used in tasks and UI | Reusable, tested East functions |

**BuilderFrame is hidden from application developers.** The public component
owns its frame; authors supply domain data and configuration. Do not expose
frame assembly or invent parallel framed/frameless APIs without a requirement.
Keep tag factories to validation, typed accessor adapters and payload assembly.
Do not emit an East program implementing layout, sessions or gestures there.

A builder that saves takes `autosave` (ruled 11 Nov 2026): where the Autosave
switch in Save's menu begins, a `SubtypeExprOrValue<BooleanType>` — a literal,
or an expression the app's data drives — off when left out. Its payload carries
the Boolean beside its other settings, and the viewer's own flick, kept in
their browser, stands over it. The switch is within reach at every width — on a
phone too narrow for Save's chevron, in the More square that stands in
Discard's place — so an author's on is never one nobody can turn off. The
Allocation, the Calendar, the Flowchart, the Plan, the Record, the Roster, the
Schematic and the Sheet take it; the Calendar's `calendarAutosave` example
reads it from an input.

The Plan, the Sheet, the Calendar, the Roster, the Allocation, the Schematic
and the Flowchart take `searchRecords` (#1885, #1889): whether the toolbar
holds Search Records — the Sheet's jump box, the Schematic's Find, the
Flowchart's Find state — taken as `autosave` is, a
`SubtypeExprOrValue<BooleanType>` (the Schematic's and the Flowchart's a plain
boolean too), on when left out, so every page built before reads as it did.
The Record's toolbar holds no Search Records — its row is its title, the rail,
its status, Add and Delete, the Elara eye and the history — so the Record
takes no `searchRecords`.
Its payload carries the Boolean beside `autosave`: in the settings of the
Plan, the Calendar, the Roster and the Allocation, beside it at the top of the
Sheet's, the Schematic's and the Flowchart's. Off, the box is drawn at no
width, a phone's included, nothing of the search is read or asked of e3, and
every other item of the toolbar stands where it stands with nothing to search.
The Plan's toolbar then holds no key search at all, over its rail's `rows`
source or over rows paged straight from `data`, and the Sheet's none over its
rail's `rows` source or over rows paged from `record` or `data`; the seeks a
builder makes itself — Issues' Go to issue, a row revealed, a card's row read
by its key — stay, and so do the Sheet's pager and its jump menu, its rail and
its lens.
Each of the seven has an example that leaves it out
(`allocationNoSearchRecords`, `calendarNoSearchRecords`,
`flowchartNoSearchRecords`, `planNoSearchRecords`, `rosterNoSearchRecords`,
`schematicNoSearchRecords`, `sheetNoSearchRecords`), a copy of the example it
is left out of — the Plan's two, `planWindowsNoSearchRecords` its rows paged
from `data`.

### Bind data and Slice as Plan does

Bind editable records with their mutation doors inside `Reactive`. Resources,
templates, backlog and configuration accept reactive records, inputs or tasks;
backlog remains part of the authoritative event record.

A builder's tag checks its `slice` with `utils/record-sources.ts`'
`recordSources`, a Library tab's `source` with `tabSource`, and a templates
list's source with `templatesSource` (#1340): every builder takes only
`Slice.bindRecords`, its sources named after what they narrow — the
Allocation, the Roster, the Calendar, the Plan, the Sheet, the Flowchart and
the Schematic.
Templates are records: each list names its source of the one
`Slice.bindRecords`, and a list written in the code is refused, naming the
change to make.

A builder reads its sources only through `recordSources(…).bind($)` (#1356),
the first thing its payload's block does: it binds each source's part, its
narrowed data and its keys once. A function captures what it reads, so one
reading a source through what `bind` returns holds that source alone; one that
read through the slice would capture every source's methods, and beast2 writes
a captured value wherever a function holding it is written (#1343: an
eight-source Calendar once held 350 MB a mount). An event kind reads its
part's members inside its own functions. `test/utils/record-sources-captures.spec.ts`
holds every example to it: no function captures the whole slice.

A record's Save is held the same way (#1620). `Record.onApply` answers one
East struct, the Save and its draft form (`RecordSaveTypeFor`), built in a
block that binds the plan of the write and the record's doors once
(`inWriteBlock`, `bind/record.ts`): the two call one plan, and neither holds
the handle. A collection takes its `onApply` through east-ui's
`withEditingSave`, which binds a Save once where the session is made and
hands the collection its apply and its draft form; a plain function goes
through as it is, with no draft form. Never read `.apply` or `.toDraft` off
what an author passed: each read would write the Save out again.

A builder's `optimise` is held to one contract (east-workspace#1622,
`utils/optimise.ts`' `optimiseBinding`): `Func.bind` of an `e3.function` from
the builder's request — the period in view, the run's number and the rail's
narrowing, and no row — to a patch of each record the builder edits. The tag
checks the handle's types where the page is built, naming what the function
asks or answers; and, as the page is evaluated, that the function lists in
`drafts` each record it reads that the builder edits (the binding's `reads`
and `drafts`): a handle is a variable while a page is built, so a record is
told by its name there. A builder is handed each record it edits, bound with
`Record.bind`, and reads the record's name and its types from the handle,
never from a Save handed in a record's place: a Sheet and a Record over a
rail take `record` beside `slice`, and a Sheet over `data` takes no
optimiser. Never add a row, or anything the page read or worked out, to a
request: the function reads it on e3, with the page's unsaved edits laid over
the records as drafts. The Allocation's may be several (`src/allocation/optimise-runs.ts`):
a run by name for each decision, each its function, held to the same contract, and
what it may change of each booking kind; one function may take several, asked an
`Allocation.Types.OptimiseDecisionRequest`, which the tag tells from its type, as the
Roster's tells `edges`. The example is `allocationPanelsDecisions`.

A source's narrowing is read where its rows are read, never where the builder
is built (#1354). The bind reads no state and returns one handle per binding,
whatever its narrowing: its narrowed data is a live source
(`Paged.Types.LiveSource`), whose id names the source alone and whose reads
read the narrowing when they run, `query()` naming it. A choice re-renders the
readers of the source — its rows, counts, tabs and the rail — and builds no
builder again: the payload is not encoded, decoded or compiled again. A
builder's payload block never reads a source's state (`read()`): that read
would build it again at every choice. Each builder's narrowing spec holds it
(`a filter change rebuilds no builder`): a choice runs the builder's body no
more and decodes no payload.

A record a builder reads whole beside its pages — a templates list, the
resources a check reads — binds with `Data.bind`. A UI task's manifest preloads
a record `Data.bind` reads, but not one `Record.bind` reads beside
`Data.bindPaged`: its `read()` fails on the real e3 ("record state not
loaded"), though the in-memory test harness answers it (#1343). `Record.bind`
stays the mutation door a Save commits through.

The Sheet (#1345) takes `slice={{ slice: Slice.bindRecords(key, { rows, … })
}}`. Its `rows` source gives the record's rows, every one in the record's
order, paged from it, and its narrowing is drawn over them as the lens (#1349).
The sheet is handed the record beside the rail, `record={Record.bind(record)}`,
as every builder is handed the records it edits, and saves through it by key;
`onApply` beside the `rows` source is refused, naming `record`
(east-workspace#1622). The lens is a filtered
spreadsheet: only the rows the narrowing keeps, one after another, each at its
row number, e3 placing the narrowing's rows from the source's index alone and
the renderer reading only the segments that hold them near the view. A sheet
over `record` or `data` takes a slice of templates sources alone. Each list is
`Sheet.templates(templates.read(), { name, group?, values, source })`, its
record bound with `Data.bind`, a grouped sheet's row templates and group
templates two records and two sources. A saved view is a
`Sheet.Types.RecordView`, every source's narrowing by name and the folds left
on it.

The Flowchart (#1346, #1502) takes `slice={{ slice: Slice.bindRecords(key, {
states, transitions, … }) }}`. Its `states` and `transitions` sources — each
`Data.bindPaged(record, { indexes })` over that kind's own record — narrow
those two kinds, each read complete through its source; a preset may narrow
both at once, over a field both records share. Its lanes and decisions are
small records, read whole, which no source narrows, and a kind's details are
read by the keys of its rows drawn, through no source of their own. Each cards list is
`Flowchart.templates(cards.read(), { name, group?, values, source })` on its
kind — the states', the transitions' or the lanes' — over a keyed record bound
with `Data.bind`, each card keyed by the record's key, so a list takes no
`key`; an app's tab that names a `source` follows it by the key its `key` gives.

The Plan (#1344) takes `slice={{ slice: Slice.bindRecords(key, { … }) }}`. Its
`rows` source gives the canvas its rows, paged from it in its index's order —
`data` is left out — saved through its record, `record={Record.bind(record)}`
over a record declaring `mutation.patch()`, with `onPatch` and `ready` beside
it (#1541); `editing` is refused, naming them. A source named after an event kind's slot reads that kind's
events and its backlog through its interval index, as the Calendar's sources
do. The Plan has no resource kinds (#1541): its rows are the resources — a
`Plan.series.resources` series, or a case of a `Plan.series.kinds` block, is
what an event kind's `resource.of` names — and `resources` is refused, naming
them. So the `rows` source narrows the resources with the rows: the canvas's
windows are paged from the narrowing's rows themselves in the source's index's
order (`Data.bindPaged(record, { indexes })` over the rows' own record), never
a window of every row filtered by key, so a choice reads the narrowed rows in
view and their cells alone (`planSeriesByHall`, `planRecordIndexes`, #1344).
Every source holding a `range` of the axis's arm
— an event kind's, a tab's that lists what is in the dates on screen — holds
the window with the others: the date navigator, the horizon brush, the keys
and the resolution write each of them. The canvas's rows never follow the
dates on screen: the `rows` source takes no `range` — the
tag refuses one as the Plan is evaluated, naming the change — and a date field
there is a field of the rail the viewer sets. A slice with no source holding
the window leaves the canvas its own, which the same controls move, reading no
row; a reload opens on it, kept for the viewer as the canvas's folds are. Each
templates list is `Schedule.templates(templates.read(), { …,
source })` over a record bound with `Data.bind`, an instant kind's giving no
`duration`, and each tab that names a `source` follows it. An event kind
over rows read a page at a time is read a cell at a time (#1039, #1541): its
source, named after its slot, lists a series index and a summary index beside
its interval index, and it shades from the summary zoomed out (`planWindows`,
`planRecordIndexes`); read any other way — no source, its record whole or the
days in view through a day index, a source listing its interval index alone
or a summary and no series — it is refused, naming both declarations over the
kind's own fields. A kind over rows read whole
is counted before one of its events is read — through its source's interval
index; through its day index, by the days its events run on (an event once a
day, so an upper bound, never their number: `countExact` false); or in
memory, its record read whole — and past 10,000 in the range the canvas reads
none is read or drawn: its rows shade from its source's summary, else they
are hatched and the banner says how many events there are, or, for a day
index's count, that they are not counted. A resource's row in the inspector
counts none of a kind past the cap, and says so, never 0; with nothing
selected the inspector counts such a kind's events where its count is exact,
never its hours — the hours those of the kinds read — and names it, one line
for all it does not count. A kind hidden in the Series tab is in none of the
footer's or the inspector's figures, and nothing says so.

A `rows` source (or `data`) listing a nested series index (#1438) is read a
cell at a time: its rows lean, each series reading its collections by name
(`Plan.items`, `Plan.values`, `Plan.children` over a field), and the canvas
reading the collections of the rows in view through the index. The root
carries what it reads as its `nested` seam (`src/plan/nested-read.ts`: the
index, the binding by its id, the tiles, each series' place, levels, shade and
parents, and the function that fills a window's lean rows with the cells read,
through e3's own fill); a parent's subtotals and bands come from e3, never its
children's cells. Where every series makes its rows by one walk (#1847,
`series.ts`' `seriesWalkFn`: no tree, `views`, `section` or hand-built rows in
the list), the canvas makes them by it, each series' row functions held once,
and the seam carries a window's rows a refill names and those under the page's
folds (`lazy`): a row made where the row above it shows, the page steps through
its path or a series that can pin a row stands beneath it, and a row deriving
from the rows beneath it with its whole subtree — and, for the toolbar's level
stepper, the series drawn at each depth by the series each nests under
(`lazy.levels`, `planSeriesDrawn`), so the canvas counts and names its levels
from no row. Each level says too how the walk makes its series beneath the
rows of the one above — whole, beneath a row deriving from it, and beneath a
row that does not descend, where a series that can pin a row stands among those
made with it — read off the records the walk itself reads (`series.ts`'
`derives` and `beneath`, through `derivesFrom` and `pinsIn`), so a page cuts the
rows it holds of an entry to new folds by the walk's own rule
(`nested-cut.ts`' `planNestedCut`): the same rows, or why the entry is made
again. `test/plan/plan-nested-walk.spec.ts` holds the cut to the walk over
every two fold states of each fixture. A drafted row is read
whole; Save restates each listed collection's change by key
(`src/plan/nested-patch.ts`). The Plan's
`plan-nested` example (#1439, `planNestedAll` in
`test/plan/plan-nested.examples.tsx`, on the Plan's page) shows them on e3
over the works: every series kind over ten years — span, heat, table and
group shown, chart, events, cards and buckets switched off to start — sparse
and spread evenly, its series picked from the library, a crew's hours typed
into. The records
the tests read besides — the machines (five collections, the cap), the halls
(strips by their members' mean), the assemblies (bands filed under parents)
and the ledgers (subtotals by two rollups, typed readings) — are fixtures
(`test/plan/plan-nested.fixtures.ts`, exported as `@elaraai/e3-ui/fixtures/*`),
on no page of the showcase.

Every accessor of a series is handed the path above its entry (#1831): one
more argument after the row and its key — after the case's value in a series
that names a case — holding the keys of the entries its row is nested under,
outermost first, each as text (a String key as it is, any other as East prints
it). It is empty at the top; a hall's line is handed `[hall]`, the line's press
`[hall, line]`, and a tree's entry its ancestors' keys. A `views`, a `section`
and a `kinds` block add no key, a resource's own `series` share its entry, and
a case drawn `row: false` still stands in the path beneath it. It is the row
id's path less the entry's own key, so every place a row is made — a window,
a draft, one entry's rows, the nested seam's fill, all by the functions the
series' emitters make rows with — and a dropped card's `create` see the same
path. The functions of
the row take it: the gutter's, `match`, `collapsed`, `lanes`, `pinned`, the
elements and cells given as functions and `edit.create`; a `Plan.items` or
`Plan.values` draw, `children` and `Plan.children.of` do not. Only an accessor
that declares a parameter for it is handed it (`series.ts`' `takesPath`: an
East function by its inputs, any other by the parameters JavaScript counts),
and one that declares none is called with exactly the arguments it was before
(`callOfRow`) — an East function given as an accessor throws on any other
count — so a page none of whose accessors declares one builds what it built
before, byte for byte (`test/plan/plan-accessor-path.spec.ts`). `Plan.children.of` is not this: its
rows are computed from their parent and read with it, never through the nested
series index, and are read only, where the path leaves the record's own child
rows as they are. The entries above, typed, are not handed on.

A field of the rail narrows the `rows` source's entries alone: a hall found by
one of its lines shows every line. The nested rows follow the same choice where
the page says so (#1830): it reads the rail's choices in its own block —
`slice.sources.rows.read().where`, each field's values the `.east` texts the
rail writes, parsed into a set bound with `$.const` — and hands them to the
nested series' `match` (`planNestedRail`, `test/plan/plan-nested-rail.examples.tsx`).
A field naming a nested row is a Set field — a hall holds several lines, so
the halls are filed under each (`index.keys`) — and the rail narrows a Set
field by one exact value: it offers no prefix or range there, and the Slice
refuses one, so `values` is the one choice the page reads.
It costs a build of the Plan at each choice: the block reads the rail's state,
so it runs again and the payload is decoded and compiled again — what a
builder's own block never does (#1354) — while the canvas reads the narrowed
rows' windows as it does for any choice. Over rows read a page at a time a
series' function may read such a value: the nested checks walk its expression
where it stands, never lowered alone (`utils/row-reads.ts`, #1864), and the
canvas draws each window with the latest root's seam, the one it holds kept
while East's equivalence calls the two the same (e3-ui-components'
`usePlanNestedRoot`, #1865), so a page evaluated again with nothing its series
read moved makes no window again. A value bound with `$.let` is a box, never
the same from one evaluation to the next: every window would be made again.

The Schematic (#1386) takes `slice={{ slice: Slice.bindRecords(key, { … })
}}`. Each of its kinds — `Schematic.items`, `zones`, `links` and `nets`, keyed
by its slot — is bound as it is read. Read whole, an editable kind binds
`Record.bind(record)` and a read-only one
`Data.bind(record)`. A source of the slice named after the kind's slot reads
it complete through that source instead, the kind giving `entries:
Data.bindPaged(record)` beside its `Record.bind`, or bound
`Data.bindPaged(record)` alone, read only. An indexed read is the source,
never the kind's record. Hidden — the default — a narrowed-out row is never
read; under `narrowed="dim"` (#1392) the kind reads every row through its
source, never its narrowing, so a choice reads no row again, and the renderer
draws what the narrowing leaves out as context, from the source's shown keys. A kind's details (`Schematic.details`) are bound as
their kind is read: whole beside a kind read whole, by key beside one read
through its source. Each templates list is `Schematic.templates(
templates.read(), { name, group?, values, source })` over a record bound with
`Data.bind`, and its layers are the app's rows too — `Schematic.layers(
systems.read(), { label, order?, tone?, color?, … })` over a record bound with
`Data.bind`, as the Roster's lists are (#1401). Its shapes are accessors over
the row's own fields (`footprint: (u) => some(Schematic.circle(u.radius))`),
so no record of the app's holds a type of the Schematic's. Its props are the
Plan's: `id`, an `inspector` opted into (a kind's own Details its kind's
`inspector`), `onSelect` over the whole selection and `canConnect` answering
a candidate with the refusal's words. The inspector (#1391) edits each kind's
fields no role writes — its `fields`, the `Fields` hints over its row — and
its details record's, bound with its patch door beside the kind, and a kind's
`ready` checks a drafted row; `fields`, `ready` and `inspector` are typed over
the kind's own row (`RecordSide<R>`). The library's tabs are
`Schematic.library`'s, each over every kind as the Calendar's are:
`templates()`, `backlog()` (every item kind's rows with no position), the
zones' `index()` and the `layers()`, drawn in the frame's start pane
(#1389), each card tab following its source of the rail; the Layers tab's
choices are the viewer's, kept under the `id`. Its cards drop on the canvas
(#1390): a template's `values` give a new item every field but its centre,
and a link or a net of its kind every field but its ends or sides; a backlog
row is placed; an author's tab's `drop`, a `Schematic.patch(R, { … })`, sets
those fields on an entity of `R`'s kind through the kind's `set`, a wire
function over the row's field setters — `schedule/fields.ts`' `fieldSetters`,
which the Schedule kinds' `field` gesture writes through too. Every gesture is one step of one history
over a session per record it writes (#1388): Move writes an item's centre,
Connect a new link under a key minted unique, a Shift session the net it grows
into, Retarget and Extend a link's end and a net's side, and Del the rows it
deletes — every link and net leg naming a deleted item among them — each
through its kind's own write, so only its roles' fields move; Save sends each
record's changes through its patch door as a request of its own. A kind bound
read only takes no gesture.

A builder takes neither `Slice.bind` nor a single `Slice.bindRecord`; east-ui's
own collections — a Table, a Library, a Deck — keep their own Slice
(`Slice.bind(key, rows, { … })` over rows held whole, read through
`Slice.rows(slice)`). An indexed record narrows a builder as a source of its
one `Slice.bindRecords`: declare `index.on([fields...])` among the record's
indexes and bind `Data.bindPaged(record, { indexes: [names...] })`. Never turn the loaded page
into another local Slice or implement a browser predicate. Typed controls and
supported combinations come from declared indexes.

The Calendar's `slice` (#1343) is one `Slice.bindRecords`, a
source named after each event kind's slot, each resource kind's slot, and each
source a templates list or a tab names. An event kind's source reads its record
through an interval index, for example `by_status_time: index.interval({ on:
["status"], from: "start", to: "end" })` among the record's indexes, with
`range: "start"`,
and the kind gives `Data.bindPaged(events)` as its `entries`; a kind
takes no `slice`, `filter`, `window` or `backlogWindow` beside its source. The
Calendar's navigation writes its window into every event source's range, and
the leading source's range is the time navigator's Range panel, never a chip of
the rail. A resource kind's source narrows its columns, rows and Choosers; a
templates list (`Calendar.templates(rows, { …, source })`) and an app's tab
(`source`) each follow the source they name. Templates are records: a list
written in the code is refused. Overlaps, checks and commands read every event.
Existing day-index consumers remain supported separately.

A record too large to read whole is read the Plan's way (#1424). A resource
kind may be paged — `Calendar.resources(Data.bindPaged(record), …)`, keyed by
String, one a Calendar — its resources the pages around the view, its source
of the slice paging the narrowing's resources in its index's order, and its
Choosers seeking one by key. An event kind placed on it is read a cell at a
time where a view lays its resources out, through a series index, and shaded
from a summary index past 10,000 events in the cells wanted: its source lists
both beside its interval index, and a kind on a paged kind read any other way —
its interval index alone, a summary and no series, no source, its record whole
or a day index, or placed beside another resource kind — is refused, naming
both declarations over the kind's own fields (`calendarWindows`,
`calendarWindowsByHall`, `calendarWindowsMobile`). Every other kind is counted
before one of its events is read, and past 10,000 over the window none is read
or drawn. A narrowed kind's backlog is paged by the Backlog tab through its
source, its start Unset, a page a request and counted from the index — the
Calendar's kinds (`build`) read their window's rows alone, never the backlog —
so nothing reads every unscheduled event.

Calendar means overlap with `[from, to)`: preserve carry-in, whole-window,
overnight and multi-day events once by original primary key. An instant at
`from` is included; one at `to` is excluded. A missing end on a scheduled
optional event projects as an instant, without changing its stored row.
Never substitute a scalar start range, guessed lookback, loaded-page filter or
whole-record scan. Interval indexes add at most three entries per event and
exact prefix, independent of duration. Queries use one start range plus at
most 54 disjoint carry-in ranges; counts sum bounds without fetching rows.
Keep Set-field narrowing single-member so duplicate fan-out cannot inflate counts.

The controls alone are not integration. Trace toolbar changes into the source;
record ranges are half-open while the existing local wire stays inclusive.
Preserve supplied UTC precision in state and queries. Day-column layout may
align to midnight without rewriting those bounds. Navigation and brushes write
the same range; test external Slice writes in the other direction.

Sessions retain drafts/history by original primary key independently of queries,
index keys, pages and view membership. Save includes hidden entries and confirms
through primary reads at the committed revision. A filtered-out row is neither
a deletion nor evidence that a mutation completed. New unsaved rows are a
separate draft layer; do not append existing hidden drafts to another narrowing.
Existing Search Records remains primary-key navigation, separate from field search.

Page eviction must never evict session drafts or history. Keep the existing
bounded page caches: saving more entries than a cache holds must still finish.
Accumulate confirmation and filter-membership facts by original identity at one
revision, independently of cached rows. Do not require every edited page to be
resident simultaneously. Verify hidden edits, eviction, Undo/Redo, remount and
checked Save together with a batch larger than the cache capacity.

After confirmed Save, shared `RecordSliceSaveNotice` reports rows that actually
left the active narrowing. Use `prepareRecordSliceSave` through the shared
session lifecycle; capture membership before the mutation and resolve it again
after primary-key confirmation. Reuse the SDK's maintained index-key functions
and bounded seeks, never a browser predicate or loaded-page membership. Existing
hidden edits do not count as exits; new records outside the narrowing do. Clear
the notice when the query changes. A feedback retry never resubmits a mutation.
The indexed binding's `recordId`, unlike its query/source ID, is independent of
which index declarations a view lists and is the shared editing identity.

### Flowchart records, sources, details and the narrow layout

Each kind is one of the app's records, keyed by String, its fields mapped to
the Flowchart's roles (#1500) — `Flowchart.states`, `transitions`, `lanes` and
`decisions` — and the tag refuses any other binding, naming the one to use:
editable `Record.bind(record)`, read only `Data.bind(record)`, and beside a
state or a transition kind read through its source of the one
`Slice.bindRecords`, `entries: Data.bindPaged(record)` — or
`Data.bindPaged(record)` alone, read only. Lanes and decisions are small
records, read whole. No record of the app's holds a type of the Flowchart's:
there is no Flow type, and no `record`, `data`, `flow`, `Flowchart.over` or
`onApply`.

A state or a transition read through its source is read complete (#1502):
page by page, every row the narrowing keeps, so the canvas draws the whole
flowchart the rail chooses, never a window of it. Hidden — the default — a row
the narrowing leaves out is never read, and a transition whose end it hides
leaves the canvas; an end no drawn state stands for is read by key, which
tells a hidden end from one e3 holds no state of (an issue, drawn as its ghost
card). Under `narrowed="dim"` every row is read through the source and what
the narrowing leaves out is drawn as context, from the source's shown keys,
selected by no path.

A state or a transition takes `details` (#1507): `Flowchart.details(binding,
{ details: [ … ] })` over the app's rows keyed as the kind's are, read only and
bound as the kind is read — `Data.bind(record)` beside a kind read whole,
`Data.bindPaged(record)` beside one read through its source, its rows read by
the drawn rows' keys — and the tag refuses the other, naming it. Its one array
holds the four reads, `Flowchart.figure`, `histogram`, `list` and `tags`, each
naming a field of the details' row whose type a mapped type checks; they draw
in its order on the card — a transition's figures and lists alone, as lines
under its label's evidence, three at most — and in full in the inspector, each
where its `show` says: `"all"`, `"canvas"` or `"inspector"`, a variant on the
wire. `Flowchart.details` turns the reads into one function from the row to a
fixed type, so the row's type never reaches the payload. A histogram's `bins`
are the app's edges, ascending — a literal, or an Array the app binds; left
out, every row's edges merged — its `scale` `"band"` or `"linear"`, and its
`ticks` numbers or `{ at, label }`. A tag list's `colors` give each tag its
look as a Tag takes it — `{ colorPalette, variant }`, east-ui's
`ColorSchemeType` and `StyleVariantType`, a literal or an
`Array<Flowchart.Types.TagColor>` the app binds, first defined first shown —
and `legend` lists the defined tags in the canvas's legend, which only a tag
list shown on the canvas may. The examples are the design's: the front door's one histogram (`flowchartDwell`), the depot's
every read (`flowchartDepot`), the tags' looks from the app's data
(`flowchartFlagColors`), and the desk's own bins, a bar a bin and to scale
(`flowchartTicketMinutes`, `flowchartTicketMinutesLinear`).

Details that name a source of the slice, `source`, are weighed by its picks
(#1522, R43–R46): bound through their record's entries index,
`Data.bindPaged(record, { indexes: [it] })`, the same binding the rail's
source takes, whose Dict field the rail lists by its `hints`. A pick narrows
no row: each read whose field the entries hold draws the picked keys' entries
added up in East, by kind — a figure adds, a histogram adds bin by bin, a list
adds by name and tags join — while one given `weigh: false`, or whose field the
entries lack, draws the row's own. A state holding none of the picks keeps its
card, its weighed reads saying *no data*. The renderer reads the drawn rows by
key through the index's lean rows and the picked keys' ranges page by page,
never the record's own rows. The depot shows it (`flowchartDepot`, and
`flowchartDepotDimmed` opening on International).

Drafts are kept by each row's original key in its kind's session, whatever
the narrowing or a remount (#1503): one history over a session a record, each
gesture writing only its roles' fields, Del's reach the states and the
transitions naming them, and a draft a narrowing hides waiting in its session —
listed in Issues — until Save writes it. Save sends each record's changes
through its patch door as a request of its own; a refusal keeps that record's
drafts and leaves the others' commits standing. A kind bound read only, or a
flowchart `readOnly`, takes no gesture.

Below 480px of main nothing drags (#1505): no draggable card and no drop
cell. The inspector carries the gestures — a state's lane, a transition's ends
— through the same edits as the canvas's. On a phone, orientation and Find
state bundle into the shared search popover's final View form before history
folds; the rail's chip and Save stay inside the toolbar and clickable. The
canvas pans a window of lanes, two by default (`narrow.lanes`), one where the
details draw on the cards, each step bringing its card to the window's middle
(R40). Include the phone-width frame (`flowchartDepotPhone`, its cards' details
drawn) and a read-only frame with no
pane (`flowchartDepotTopDown`), and test on e3 — on a phone and in a 294px
parent — Find state, a state's form, its lane chosen, Save reached with the
state selected and a remount reading it back (the showcase's
`flowchart-records.spec.ts`).

### Schematic records, windows by area and the narrow layout

Each kind is one of the app's records, keyed by String, its fields mapped to
the Schematic's roles (#1386), and the tag refuses any other binding, naming
the one to use: editable `Record.bind(record)`,
read only `Data.bind(record)`, and beside a kind read through its source of
the one `Slice.bindRecords`, `entries: Data.bindPaged(record)`. A kind whose
source lists an area index (`index.area` over the kind's own box —
its `x`, `y`, `width` and `height`, `at: "centre"`) is read by area (#1393), a
window at a time from the index alone: list one led by no field, which a
window reads through whatever the rail chooses, and ones led by the rail's
fields beside it. Never read such a record whole — not to draw, not to fill
the Backlog (the index's unplaced clause) or the Index (a zone's items by its
box), not to save (a Save confirms by key). Past 5,000 rows in view the kind
draws the index's density; never a mark per row past it. Its details record
is keyed as the kind is, read by key beside a kind read through its source
and by the window's runs of the index beside one read by area.

Drafts are kept by each row's original key in its kind's session, whatever
the window, the narrowing or a remount: a row moved off the window it was read
in draws where its draft places it, Save writes it through the patch door, and
a window there reads it back once the index has moved it. Test it on e3: a
move, the view taken to the floor's far end and back, Save, and a remount
reading it back — by the mouse on a desktop and through Find and Details on a
phone (the showcase's `schematic-records.spec.ts`).

Below 480px of main nothing drags (#1394): no Move or Connect among the
View's tools, no draggable card, no drop cell and no link handle. The
inspector carries the gestures — an item's Connect to… and a Backlog card's
Place, beside its position, a link's ends, a net's sides and Delete — each
through the same edits as the canvas's, and every route that connects held to
`canConnect`. Include the phone-width frame with its inspector
(`schematicRecordIndexesMobile`) and an editable frame with no pane
(`schematicHandover`), and on a phone test Save reachable with a rack
selected and Find's query standing, as well as with nothing selected.

### Examples show the complete component definition inline

Each example's `fn: East.function(...)` must show its own `Reactive` bindings,
component JSX, Slice wiring, configuration and custom UI callbacks. Do not hide
the UI in another exported function and show only `surface(true)` inside a Box.
An example is the public DX, the displayed showcase source and a tested program.
Its reader should be able to see how to build that component without chasing
an implementation helper.

Shared module-level types, records, mutations, indexes and seeded data are
appropriate: they identify the e3 units an example binds. Define UI composition
and custom inspector callbacks within the example. Reuse implementation in
the library; do not obscure example authoring to remove a few repeated lines.

Include runnable examples for the minimal API, a full bound surface, read-only
behavior, windowed data and a phone-width container. Use real e3-web sources
and mutation paths, not renderer-only fixtures. A mobile example must demonstrate
its useful content and actions, not merely a collapsed desktop pane.

### Verify the first complete workflow early

Before multiplying views, demonstrate one bound edit through Save and remount,
with shared toolbar/library/inspector, desktop and narrow content, and correct
computed text/icon styles. Use the [renderer guide](../e3-ui-components/CLAUDE.md)
for the interaction, styling and browser checks. Cover Slice-driven page reads,
filter changes and original-key writes, not just filter-chip appearance.

Run the applicable build, test and lint gates from the standards. Keep examples
and their behavioral tests paired. Update API documentation and this package's
canonical [SKILL.md](SKILL.md) when the authoring surface changes, then regenerate
and commit plugin indexes/materialized assets. Rebuild the actual showcase and
verify its examples and displayed code before saying the preview is updated.

### Footer rails and drag previews are shared parts too

Use the same footer rail recipe as Plan, not just its text style. The shared
`builder-footer.ts` owns the panel background, top rule, 28px desktop rail,
spacing, status typography and the one loading line (#1398): what the builder
reads, in its record's noun, or why it could not, with Retry — never a count
of what has landed. A rail carrying the line never wraps and never cuts a
word: its legend's items are units of its fit, cut whole, "…" ending a cut
legend. Pass it through BuilderFrame's footer region with `liveFooter`; keep
the footer visually distinct from the body. Plan, Sheet, Roster, Calendar,
Allocation and the Schematic all consume this part. Browser tests must compare the actual rail
and item styles in the light theme (dark too where a check holds a colour) and check that the rail stays one line at
narrow widths, no word cut. The renderer guide has the parts' names.

Use the shared move-preview component and `time/move-ghost.ts` recipe for event
dragging/resizing. The preview sizes to its content independently of the source
bar or edge handle. Test a short timeline event: its title must not wrap into
a few characters per line. Preserve the shared destination/refusal caption.

### The app's own records: the Roster's reference case

A builder stores nothing in a shape of its own (#1365). The Roster writes the app's duties, the weeks of its rota and its
cover targets — each an `e3.record` of the app's, bound with
`Record.bind(record)` — and reads its staff,
agencies, shift times, teams, positions, activities and suggestions with
`Data.bind(record)`, as it reads inputs and task outputs; the binding name does
not change the source's storage kind. The tag declares them through Schedule's
kinds and the Roster's own accessors: `Schedule.events` for the duties (the
roles `start`, `end`, `resource`, `shift`, `group`, `position`, `activity` and
`hours`), `Schedule.resources` for the people and the agencies,
`Schedule.periods` for the weeks, `Roster.targets` for the cover, and
`Roster.shifts`, `groups`, `positions`, `activities` and `proposals` for the
lists. Its week patterns are the app's rows too (#1406): `Roster.patterns(rows,
{ name, icon?, label, days, order? })` reads a keyed record of them — `days`
seven `Option<String>` shift keys from the week's first day — and names the
tab `Roster.library.patterns()` lists them under; a shift's colour is the
app's, `color` on `Roster.shifts` an accessor to `Option<ColorToken>`
(east-ui's `ColorTokenType`, `Style.ColorToken("teal", "500")`), never a
string. Keep these declarations visible alongside the examples so reference
data is clearly record-backed. The Allocation is the same over its bookings, its
days, its lanes and resources and its requests.

An Allocation takes one booking kind or several (#2091), each under its slot in
`events`, with its `requests`, `fit`, `check`, `columns` and `labels.kinds` by the
same slot. Its resource kinds are drawn as `panels`, side by side: left out, they
are worked out from what the kinds book into and allocate on
(`src/allocation/panels.ts`), so only a board that wants an order, a period or a
noun of its own says them. A kind books into one panel's resources
(`resource`) and its allocations are on a neighbour's (`allocations`): they
land there, or are drawn from it with `flow: "out"`, and may land after the
booking starts (`lands`, a sparse `Dict` by resource). Resources that keep stock
give what each was last counted at (`stock`), and `Allocation.stock` is the one
arithmetic the board and an app's fit on e3 run. An arrangement of panels that
is not drawn yet is refused in one function, `notDrawnYet`
(`src/allocation/panels.ts`): drawing one takes its line out. The reference
example is `allocationPanels`. Resources that keep no stock are drawn by the plan
day's load and the `jobs` either side of it, as `allocationKilnYard`'s are.

A kind with `amounts` holds how much of a booking is in each bin from its
`start` to its `end`, a `Dict` of DateTime to Float in its row, in place of
`allocations`: it is on the resource of its own row, so its board is one panel,
across, whose bins are a day or a step a day divides into (`every`), with no
`fit`, no `stock` and no `hours`. `amounts.split` is the app's own East function
from a quantity and the bins' starts to an amount in each; omitted, a quantity
is shared evenly in its field's steps, the rest in the first. A board reads the
bookings of the time in view, so a request booked outside it looks free: `booked`
on `Allocation.requests` says which are. The examples are `allocationWindows`
and `allocationHalfDays`.

The week is assembled from the app's rows, never stored. The renderer reads
the week's duties through the duty kind's `rows` — each stored duty's roles
beside its bytes, in one pass — the week's own row through the periods' `rows`
and its targets through theirs, and places each duty in its slot, its day the
UTC day whose shift start is nearest its start, with the drafts in place. A
duty whose shift or group isn't configured, or that names no one, is listed in
Issues and kept as stored. A duty's group may be an `Option<String>` field, the
first step of a roster made in two steps (#1548): `none` is a duty in no group
yet, its place (`Roster.Types.Place`) holding no slot (`Roster.slotOf`), drawn
on its person's row in People and in Shifts' No group band, counted in its
person's hours, contract and rest and in no group's targets; a drop in a
group's slot writes `some(group)`, one back `none`, and the optimiser reads
and answers it as it stands. Coverage, checks and the views read that week, and
each assignment carries its duty's own row, untouched, for the app's
functions.

One history spans the records: each is a session of its own, and a gesture
across them — accepting a proposal records the duty and the week's dismissal —
is one step. Save sends each record's changes as its own request through its
patch door; a conflict or a refusal keeps that record's drafts and leaves the
others' commits standing, and an unconfirmed write keeps its draft and the
same retry identity. Drafts of every week stay in their sessions: switching
weeks, filtering or resizing discards none, and Save includes them. Publish
saves first, and only once every record reads back as saved writes the week's
status — the periods' published case, with the time when it holds one — and
saves the periods, so a published week never sits over unsaved rows. A new
duty's or target's key is its session's to make, as every builder's new rows'
are (east-workspace#1709): the app's `newKey` where the kind gives one, the key
its row builds where it gives `rowKey` — a duty an edit changes what that reads
moving under the key it then builds — and else by the record's key type, past
every key the Roster has read and drafted: a String key made up at random, an
Integer key one past the largest.

Pay is the app's, asked a person at a time (§5.6): the app's East function
over one person's duties for the week, or one agency's requests, answers each
duty's cost by its own pay codes. The renderer asks it again only for the
people whose duties, or whose duties' rows, changed; totals the answers by
duty, slot, day, week, person and code; and gives them to the app's check. A
call that throws is a warning naming the person, whose duties show no cost.
The Roster knows no pay code in advance and works out no cost of its own.

Keep **visibility separate from calculation scope** when the domain requires
it. Roster takes complete `people` and `activities` (`Roster.activities` over a
keyed activities record, its optional `order` setting the order they show in)
for coverage, pay, rest and skill/lead/trainer checks. `slice={{ slice }}`
takes `Slice.bindRecords(key, { <duty slot>, targets, people, activities })`
alone, and the Roster reads each source's keys itself (#1342); it refuses
`visiblePeople`, `duties` and groups that carry their skills, naming the change.
Indexed visibility pages only the chosen result, retains the previous complete
membership while pending and never changes the editing sessions. Hidden duty
edits still Save by their own keys. The staff date fields are not the
week-navigation state. Bounded complete staff may be read for domain
arithmetic; never read all history or staff merely to make filter choices or
pretend to implement an indexed predicate.

The week is the Roster's own navigation and its picker, never a Slice chip
(ruled 18 Oct, #1342): it writes the week's window into the duty kind's source
of the slice — an interval index from `start` to `end`, `range: "start"` — so
the rail's counts and a Save's notice read the window the Roster reads, and
the weeks are read by key through the periods' `entries`. Read the span in
view — a week, or in People's Month the four to six weeks touching the month
(#1406) — with the twelve hours either side a duty's start may stand from its
shift's; the week before only while the week holds no duty of its own, Copy's
source; and the open picker's month. The months either side are read ahead
as the weeks are (#1398). Do not read a whole record to build the picker. Test
reverse navigation.

A record the app's check reads beside the period's rows — a two-step roster's
rota beside its duties, a delivery schedule beside the Allocation's bookings
(#1551) — is the slice's `reference` source, and the check is made from
`CheckContext(R, P)`: the builder writes its window into it as into its kind's
(the Roster's span and the twelve hours either side, the Allocation's day) and
gives the check that window's rows as `reference`, a `Dict<String, P>` read
through the source's interval index, its choices aside, never the record
whole. Nothing draws it and the rail offers none of it. The tag refuses a
reference source beside no check or a check of `CheckContext(R)`, a check
reading reference rows the slice gives none of or rows of another type, and a
kind in the slot `reference`, each naming the change (`schedule/reference.ts`
and each tag's own check).
The examples are `rosterRota` and `allocationDeliveries`.

The People tab has no filter of its own: leads, trainers, agency and skill are
rail fields of the staff record (#1342). A Find fix asks the app's fit (#1334,
east-workspace#1624): `fit` is `Func.bind` of an `e3.function` from
`Roster.Types.FitRequest` to `Roster.Types.FitResult` — the Allocation's
contract. A request is the question — the issue's need and slot, the week's
first day — and the page's scope, and no row; the call carries the builder's
unsaved edits as drafts, and the function reads what it needs from the
workspace with them laid over it, whatever the rail shows. It lists in
`drafts` each record it reads that the builder edits, held by the optimiser's
check (`utils/optimise.ts`, `optimiseBinding` with the fit's words): one that
does not is refused as the page is evaluated, naming the record. Its answer is
a result in the People tab — the fits among what the rail shows, best first in
the fit's order, each card with the fit's reason — with a chip that clears it;
never a second search/filter implementation, and the renderer decides no one
itself. Without `fit` no Find fix is offered. The ready-made East parts read
what the function read, never a row, so none takes the row type: `Roster.fit()`
(the need held, not rostered that day, rest kept; the slot's group, then spare
contract hours) over a `Roster.Types.Candidate()`, `Roster.answer()` over a
`Roster.Types.FitContext()`, and `Roster.window`, the one window a week's duties
are read over; the Allocation's are `Allocation.fit()`, `candidates()`,
`answer()` and `lookahead()` over an `Allocation.Types.FitContext()`. Each is
made over the records' key type (east-workspace#1709, ruling 12) — given
`{ key: IntegerType }` where the duties or the bookings are keyed by number, String
otherwise — and names a duty or a booking by its key at that type. A measure a page's function
and a fit's rule share is one piece both call (`rosterPlaceOf`,
`rosterRestBetween`, `allocationMatesOf`). Every example's fit reads its own
builder's rows through an index of their record. Keep the duty kind's own inspector and the targets'
own form on the same guarded commands as dragging and mobile forms; they
cannot replace a duty's person or bypass published/read-only state. Pure
coverage and rule functions live in e3-ui and are compiled once per duty row
type for the renderer, so a task and the screen use the same arithmetic.

At main width below 480px, both Shifts and People become explicit-action cards;
no drag source or target remains registered. Test both layouts, target editing,
proposal acceptance, restore and Save/remount. Test the final toolbar forms at
360px with every action present: date picking, view, history and Publish must
all remain reachable. Mark each legend item a unit of the footer's fit, so a
rail too narrow for the legend ends it at a whole item, then "…", and never
wraps. Use Font Awesome for every mark, as for other icons; avoid text glyph
substitutes.

Test the actual contained width as well as viewport width: a 360px showcase
viewport leaves a 294px frame after padding. Combine week and view controls
in a final shared-toolbar fold before history, keeping date picking, navigation
and Publish reachable. Desktop proposals use the mock's single-line dashed chip
with quiet Font Awesome actions; mobile cards keep labelled Accept/Reject.

Keep the footer to the legend and the one shared loading line (ruled 22 Oct
2026, #1398). Roster explains its five coverage marks — permanent, agency
staff, requested, open and hours needed; overtime is the app's pay's to say —
Calendar its configured event kinds and Allocation its layout's marks, using
the existing marks/icons and the shared footer rail; the line says the period
being read (`Loading 12–18 Mar`), a source's new narrowing (`Filtering
people…`) or a read that failed, with Retry, and nothing while nothing is in
flight. Do not repeat status, pending edits, counts, costs or hours there:
shared history/toolbar controls and the inspector already own them. The legend
stays whole and in place as the line comes and goes; measure that it stays one
line at narrow widths. The Schematic's footer holds only what is live (ruled 23
Oct 2026): a kind drawn as its density, how many rows it shades in the view, a
refused gesture's words, each Save's notice and where Find's pick landed off
the canvas — its counts and saves are the inspector's, its changes waiting the
history's — and the shared loading line beside them, in a kind's noun: what
is read (`Loading racks in view`, `Loading counts`, `Loading details for 12
racks`), a source's new narrowing (`Filtering racks…`) or a read that failed,
with Retry. A kind's failed read is said on the canvas too, never in a banner.
The inspector retains complete coverage/cost totals and
explains whole-staff scope when Slice narrows visible people. A collapsed
Library badge reports availability for the day, while tab counts report the
library's item count.

A builder offers the layouts its `views` lists (`utils/views.ts`): literal tags, variants or an expression, empty meaning every one. The list chooses and the component orders; one left, its switch leaves every form of the toolbar — the row, the View menu and the combined picker — and a kept view of a layout left out draws the first offered, the kept view standing. Every route to a layout asks the list first (the Calendar's overlaps chip stays where it is without Resources).

Only show controls that change the active layout. The Roster's Period segment
shows the layout's own periods — Day · Week for Shifts, Week · Month for
People (#1406, P1); below 480px of main People offers Week alone — and
Calendar Resources has a fixed daily window, so omit Day/Week/Month there.
Omit a period a layout does not take from every Toolbar form, including menus
and the narrow combined picker. Each layout keeps its own period, so switching
back restores it. Test expanded, folded and phone forms and switching back.

Mobile day strips use the shared `Seg` component's `fullWidth` recipe
variant: all seven buttons fill the available content width equally, with no
unused tail or horizontal overflow. Picker rows have a neutral hover state,
a distinct selected state and the shared keyboard focus ring, all in slot
recipes. Verify their actual computed styles and geometry in the light theme (dark too where a check holds a colour),
including a narrow container inside a wide viewport.

Group bands fill the complete scrolling grid width in both layouts. Make text
alignment explicit in slot recipes: Day shift details align left; compact Week
and People day labels center over their cells. Test band geometry at wide and
horizontally scrolled widths.

Date column captions use `timeHeaderText` from the shared `time/axis.ts`
recipe part, also used by Plan's band captions. Roster's Day shift labels,
Week dates and People dates all apply `shiftLabel`; never put bare text in a
header button and inherit body typography. Calendar's weekday and date number
use the same header part, with no title-sized numeral or independent font
size. Keep the complete label on one line. Compare computed family, size,
weight, line height, tracking, case and numeral settings across every view,
including all seven week dates and selected/current dates.

Header geometry is a separate requirement from typography. Roster's one-line
Week date/shift cells are 28px tall (plus the row rule); the People week's
header is the mock's 36px (#1406, §8), and its rows the density's pitch — 36px
comfortable, 32px compact, one line each, a tile 24px — so nothing moves as a
week lands; the month's header is two bands of 24px and 32px.
Day uses a 44px header: shift name and time on one line, summary on the next.
Do not let three stacked text blocks determine its height.
Use `headerGutter` for their captions, never the padded body-row `rowHead` or
`peopleHead` slots. The Week gutter is one line too; it must not stretch an
otherwise compact band. Assert actual row heights as well as text properties.
Calendar's Day/Week date and event count share one 28px band, as do its Month
weekday captions. Resource headers use 44px for the named resource and its
metadata; Timeline has two 28px ruler bands plus the bottom rule. Its Resources
caption uses Plan's `brushCaption`, not the body `rowHead` slot. Resource column
names, month numbers and agenda dates use `timeHeaderText`; timeline resource
rows and metadata reuse Plan's `gutterName`/`gutterSub`. Keep unit labels visible
while scrolling. Test every period, resource headers, month cells and mobile
agenda dates, including geometry and the app's actual computed fonts.
Month headings and date cells must share the recipe's minimum track width;
assert their left edges and widths match before and after horizontal scrolling.

Audit renderer JSX as well as its recipe: fixed grid minima, track sizes,
column counts fixed by a layout, padding and spacing belong in the recipe.
Pass only data-dependent column counts and computed event/coverage positions
inline (CSS variables are suitable). Sizing logic must read the recipe's
computed padding, borders and gaps instead of repeating those values in JS;
the footer's fit (`useFooterFit`) measures those styles before fitting legend
items and the loading line.

Calendar Timeline and Roster Shifts/People/narrow People cards reuse
`shared/schedule/group-heading.tsx` and the theme's `schedule-group.ts` recipe
part. One native disclosure button and persisted group-key fold state own
click/Enter/Space, chevrons and `aria-expanded`. The band fills the entire
scrolling canvas; its caption stays visible while panning. Fold the row list,
including agency requests, rather than hiding already-mounted content. Preserve
stable keys, selections, drafts and full-data calculations. Test identical
computed band/label/icon styles between both builders, pointer and keyboard
folding, view switches, resize and remount, including every group folded closed.

Inspector shift controls use shared `Seg fullWidth`: equal buttons fill the
strip, including its trailing edge. Schedule inspector marks sit beneath the
subtitle in the title's text column. Status badges reuse the shared draft-chip
geometry and type so paired badges align and wrap with a real gap. Verify both
marks together and the segment widths at desktop and phone widths.

Sharing the drag engine does not by itself make dragging responsive. Profile a
realistic populated week. Keep shared drag handles/targets, but isolate sensor
updates from heavy chip bodies and cache previews by drag and destination for
the current immutable data. Use the existing pure domain checker over the
complete dependency set for a candidate; never deep-copy and recheck the entire
week on each pointer move. Invalidate previews when records/configuration change
and revalidate the final drop through the normal command. Test warning parity,
repeated hover, source immutability and cache invalidation. A completed edit may
update selection, but must preserve collapsed panes and the active inspector
tab. Only an explicit inspection action opens Details.

Keep a proposal's compact placement and detailed explanation separate in the
existing regions: a dashed single-line chip in the desktop grid, the complete
reason and labelled actions in Details, and explicit-action cards on phones.
Test those states after selection, as well as their initial appearance.

Numeric-input integration tests must allow the shared input's animation-frame
write-back to settle between keystrokes, following its existing tests. Also
exercise real decimal typing in Chromium through Save/remount. Distinguish a
refreshed record's stale-draft banner from a conflict returned by a write that
races with Save; both retain the draft and protect the newer stored value.

### Shared time navigation

Plan, Calendar and Roster use the internal `TimeNavigator` in
`e3-ui-components/src/shared/time/navigation.tsx`; its static styling lives in
`east-ui-components/src/theme/slot-recipes/timeNavigator.ts`. Reuse it for
period navigation instead of copying another date picker. It composes the
shared Button, Seg and SliceEditPopover and uses the shared UTC calendar
arithmetic and app formatters. Keep BuilderFrame and this renderer detail out
of the public authoring API.

The full toolbar is previous / clickable current date or range / next.
Today belongs only in the date/week picker, including compact and combined
View forms; omit its duplicate from the toolbar and View menu. Arrows
step the effective view unit: Calendar Resources uses days, Roster People its
period — a week, or a month, whose label reads `March 2028 · W9–W13` (#1406)
— and other layouts their active period. Keep invalid period controls
absent. The picker's Days/Weeks choices select a date; they do not change the
main view's period. Month/year browsing changes only the open picker until a
period is selected. Week jumps preserve the selected weekday; month jumps
clamp to a shorter month's final day. All boundaries use UTC and the declared
Sunday/Monday week start.

Pass date changes through the host's existing window/Slice owner. Preserve
whole-week Roster reads and every week's drafts, and request status only for
the open picker's month. Cancel and browsing must not write the Slice. Calendar's
timeline labels its period and steps it as every layout does, a scroll never
moving it (ruled 9 Nov 2026); Today brings the now line into view even if the
persisted date was already today. Do not duplicate the current date as detached
toolbar text. Counts remain a separate folding item.

Test all three consumers at 1440/1024/768/390/360 and a 294px parent:
popup Today, all valid units, keyboard selection/cancel, hover versus selected
styles, bounded reads, Slice writes, month/year boundaries and the timeline's
Today. Rebuild and check the actual HTTPS showcase before reporting that
navigation changed.

Plan's time navigator uses its active scale unit (including hour, quarter and
year), preserves the visible bucket count and writes the window into every
source holding it — or, while none holds it, into the canvas's own — as the
horizon brush does (#1344). Its Range panel embeds the leading source's
`RecordSliceFieldEditor`; never create another input or filter implementation.
Date inputs reuse the existing React Aria compound date field. Retain UTC,
sub-day precision and validation of incomplete typed bounds. Numeric/ordinal
Plan axes keep their own appropriate controls.

A current week retains `aria-current`, but must not acquire a left accent rule
or inset shadow. Check a selected current week as well as a selected other week:
all examples share the same recipe and selected treatment.

Plan's toolbar offers Expand all / Collapse all over the existing per-row folds,
including nested parents — and, where parents nest two or more levels deep, a
level stepper in the toggle's place: Fold a level, a chip naming the level the
canvas is open down to with a menu to any, and Open a level (e3-ui-components'
`shell/Toolbar.tsx`). A level is named by the title of the one series the rows
it shows belong to: the root carries each series' title by its key
(`seriesTitles`, `planSeriesTitles` in `plan/pick.ts`) — the Series tab's own
lines, whether or not the Plan's library lists the tab. A series list known
only as the page runs is read as it runs, each of its series whole, so the
levels of what nests in them — their nested series, a `views`' members, a
`kinds`' cases — are numbered (`Level 2`); where the tab lists such a list, its
lines are made once, in the block the pick is bound in, and the pick and the
names both read them (`planShown`'s `titles`, #1853). Apply the change atomically, preserve selection and
drafts, and retain overrides for evicted pages. Do not relabel the old
Group/Resource grain selector and leave its different behavior underneath.
An automatic chart maximum stays beside its heading at every chart height;
only declared axis ticks position against the plot. Test both collapsed and
expanded rows, including baseline alignment and containment.

### Loading and bounded rendering

Use the shared `useContainerBelow`/`useContainerBreakpoint` hooks, as Plan does.
Their ResizeObserver updates commit before paint; a private asynchronous width
hook can briefly render phone cards into a desktop main while BuilderFrame
settles its panes. Verify the cold load as well as settled resize behavior.
Show a loading state while the active record window is unresolved; do not
render a targets-only empty roster as though it were loaded data.

`BuilderFrame.loading` is for cold load only (#1398): a builder's first read,
before anything it shows has landed. A period step, a narrowing or a new
revision never covers: it keeps the toolbar, panes, selection and Save live,
and passes `BuilderFrame.busy`, which puts `aria-busy` on main while the
footer's loading line says what is read. The frame owns one Chakra Skeleton
surface and its loading slots in the `builderFrame` recipe. Keep its real
regions mounted and measured underneath, inert and hidden from assistive
technology; cover the whole frame rather than letting its toolbar, library and
grid appear separately — all but a `liveFooter`, whose loading line carries
the pulse. The first resolved window also waits for the mounted content's
fonts after layout measurement. Suppress initial pane-width transitions while
covered. Do not use a fixed timeout or a skeleton sized from partial content.
Subsequent loading keeps the frame, canvas, sessions and drafts mounted.
Errors leave the loading state and show the existing error treatment.
Keep the loading surface dense: body placeholders sit at the component's own
row pitch (`BuilderFrame.loadingPitch` — the Sheet's density's, the Plan's row
geometry, the Allocation's 36px rows, the Calendar's hour), each a 12px bar,
all in the shared recipe. The Sheet and the Plan draw rows not read as the
shared unloaded run — the builder's own rows at their pitch where the run
meets the view, never a caption in the gap — read the window under the view on
intent, ahead the way it travels, and say a failed window once in its run's
first row in view. A period builder draws a period not read yet with
its geometry at once — never the old period's content under its labels — and
placeholders where its content goes, says a failed read once in place (a line
in its first row in view, or a box at a grid's top-left where no row can hold
one), says a true empty only after its read, and holds its toolbar's status,
issues, history and Publish in their slots from cold load. The Schematic keeps
what it drew while a read is in flight and washes what of the view a kind read
by area has not drawn; a card draws a placeholder where its details go until
they land, as the inspector's fields do, and a failed read is said once, in a
box at the top-left of the area it could not read. The renderer guide names
the parts. Never stretch a few thin text bars
through a tall host with `flex: 1` on each row. Spare body height stays empty;
short hosts clip the placeholder list. Assert row height and placeholder-to-row
height ratio at desktop and phone widths, not merely skeleton presence.

Calendar waits for every requested event source and configured backlog; Roster
waits for the week's reads — its duties, its own row and its targets — and the
Allocation for the day's. An unresolved read is not an empty week. Keep these
states distinct from a confirmed absent record and from background refreshes
that still have usable data. Do not hide a missing read behind targets-only
content or a zero-event count. Test deliberately delayed
pages and fonts, retained canvas identity, equal loading/loaded frame dimensions,
no accessible controls under the skeleton, and the first visible layout at
both desktop and phone widths.

Bound the work, not only the CSS scroll box. Use Library's existing virtualizer
for populated bounded panes; do not disable it in an adapter. People rows and
phone People cards use the shared `VirtualRows` from the internal entry with
stable person/group keys, measured heights and selection-driven reveal. Keep
coverage and validation over the complete data while only mounting visible
rows plus overscan. Test scrolling to the end, search for an initially unmounted
person, selection/drafts through resize, and real drops after scrolling.

Profile the actual showcase too. Mount examples demanded by its viewport plus
a small adjacent window so asynchronous height changes do not unmount a deep
link. Memoize stable example entries; excessive offscreen examples add
subscriptions and render work to every drag. Test deep links and scroll anchoring
after changing that window. Record mounted row/card counts
and before/after load/drag measurements. Do not claim responsiveness from a
unit test or a shared-engine import alone.

## See also

- [east-ui library guide](../../CLAUDE.md)
- [e3-ui React renderer guide](../e3-ui-components/CLAUDE.md)
- [Shared renderer and BuilderFrame guide](../east-ui-components/CLAUDE.md#builder-frame)
- [e3 guide](../../../e3/CLAUDE.md)
- [Base UI authoring guide](../east-ui/CLAUDE.md)
