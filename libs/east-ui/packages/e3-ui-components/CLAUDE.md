# e3-ui-components

React Query hooks and preview React components for the e3 API.
Renderers specific to e3: `DataTaskPreview`, `TaskPreview`,
`DatasetPreview`, `EastValueViewer`, `InputPreview`,
`VirtualizedLogViewer`, the diff component family, the Plan's canvas
(`src/plan/`, #1177), Sheet (`src/sheet/`, #1179) and Calendar
(`src/calendar/`, #1159) and Roster (`src/roster/`, #1174), each registered against its e3-ui extension as the package
loads. Each renders in its `BuilderFrame` wherever it is used — the Plan's
(`src/plan/frame/`, #1193) around its canvas (`src/plan/canvas.tsx`, a hook
handing the frame main and its chrome's facts), the Sheet's
(`src/sheet/frame/`, #1216) around its grid: there is no frameless Plan or
Sheet. Calendar also owns its frame. These builders use east-ui-components'
shared parts through its `./internal` entry, and their tests on `./testing`; their slot recipes
stay in east-ui-components' theme. The Flowchart's renderer
(`src/flowchart/`, #1243) registers against its `Flowchart` extension the
same way, renders in its `BuilderFrame` too (#1245) — its canvas
(`canvas.tsx`), its toolbar's items (`toolbar.tsx`), its footer
(`footer.tsx`) and find state (`find.ts`) laid out by `index.tsx` — over the
app's records (#1500–#1505): each kind's rows read in a component of their
own (`read.ts`), whole or complete through its source of the rail; the
sources it follows (`sources.ts`); the model made from the four records' rows
with the drafts in place (`drafted.ts`, `model.ts`); LR · TD, kept in the UI
store (`orientation.ts`); one history over a session a record (`editing.ts`),
what each gesture writes `edits.ts`'s, its roles' fields alone; its library
pane (`library.tsx`: the Steps, Transitions and Lanes tabs, each kind's
cards, and the author's tabs), its drops (`drop.ts` plans what a card does
where it lands, pure; `use-drop.ts` is the drop target, each drop and each
card's ⏎ one step of the history), its inspector (`inspector.tsx`, the end
pane on by default — Details through `FieldForm` by its kind's form over the
fields no role writes, or a kind's own, and Issues; what is selected,
`selection.ts`; the issues, `issues.ts`, pure), its details (#1507–#1510:
the model, read as its kind is and counted into the flowchart's bins, each
card's size, `details.ts`; a card's reads, a tag and the probe that measures
them, `details-card.tsx`; a tag's look and the legend, `details-draw.ts`; the
inspector's reads, `details-pane.tsx`; their words and axes,
`details-words.ts`), a phone's lane pager (`lane-pager.tsx`) and its words
(`messages.ts`) — builds on the same parts, and
keeps its slot recipes there too, the canvas's and the inspector's. Its
canvas hears its Esc from inside its frame as the key leaves the frame (the
canvas's handle) and from the page itself, nothing focused, only while the
pointer is over it — never one typed elsewhere on the page, nor one from a
layer portaled out of the frame (`shared/frame-keys.ts`, the Schematic's rule)
— and every key its canvas, its editors in place and its frame's history act
on goes no further than the Flowchart (`takeKey`, #1398). The
Schematic's renderer (`src/schematic/`, #1384) registers against its
`Schematic` extension the same way, its slot recipe in the theme too, and
renders in its `BuilderFrame` (#1387): its frame (`index.tsx`) over its reads
of the app's records, in a component of their own (`data.ts`, #1386), which
hands the frame what it read in a task of its own — a kind read by area's
rows each made once by its `rowsOf`, and a budget's worth a read, the rest a
task later, so a window of thousands of rows landing never stutters the page
(`made-rows.ts`, #1393) — its toolbar's items (`toolbar.tsx`: the rail, the tools, held under its `id` in
`tools.ts`, the zoom and Fit, Find in `find.ts` — every item kind's record
sought by key, one read through its source through e3, never what the canvas
draws (#1404), a pick shown in the box by its key, asked again only as what
its lines say moves — and the steps), its footer (`footer.tsx`: only what is live,
ruled 23 Oct 2026 — a kind drawn as its density, a refused gesture's words
until the viewer's next action (hand retest, 27 Oct 2026), each Save's notice
and where Find's pick landed off the canvas) and its words
(`messages.ts`) — and its canvas (`canvas/`: the canvas itself,
`view.tsx`, and what it draws, the camera, the painter, the selection, the
model, the layers, the colours and the theme bridge), whose invariants are
`canvas/CLAUDE.md`'s. Every gesture that writes is one step of one history
over a session per record it writes (`editing.ts`, #1388), as the Roster's
and the Allocation's are: what each gesture writes is pure in `edits.ts`,
written through each kind's own `write` and `create` — an existing row
rewritten from the row as its session finds it (`ScheduleChange`'s
`rewrite`) — and the drafts are drawn over the stored rows (`drafted.ts`). Its
library (`library.tsx`, #1389) is the start pane: every kind's templates,
following their records' sources, and the item kinds' backlog (`backlog.ts`)
as Libraries — beside a kind read by area one paged list (`backlog-pages.ts`,
D51), each such kind's rows paged through its area index's unplaced clause, a
row its page read the original a drop rewrites; the zones' Index (`index-tab.tsx` over `index-tree.ts`), one
focusable tree around the shared virtual rows, one zone open at a time with
the zones it is in, following the zone the viewport is in once the camera rests,
never during a fly (#1570) — opened once its items are read, never empty, the
tree standing as it was until they land, marked and brought to the tree's top,
its row stuck there while its items scroll under it, a zone the viewer closed
there staying closed until the view moves on, and the zone the view opened
closed at Fit — a kind read by area's items read by the tab itself
(`index-area.ts`, D52), an open zone's by its box, their details by its cells,
so each dot carries its status, and the search's through the kind's source; the Layers (`layers-tab.tsx`), the viewer's choices an East value in
the UI store under the `id` (`layers-view.ts`), which the canvas obeys — a
locked layer's entities select by no path; and an author's tabs, each
following its source. Its cards drop on the canvas (#1390): `drop.ts` plans
what a card does where it lands, pure — a template adds an item at the point,
written at the screen's resolution, or gives a link or a net of its kind its
values; a backlog row is placed; an author's card sets its `Schematic.patch`
through the kind's `set` — and `use-drop.ts` is the drop target, the canvas
its one cell, each drop and each card's ⏎ (a touch screen's tap on the
selected card) one step of the history; the canvas paints where a card lands,
and takes none of the shared stage's frame or wash. Its inspector
(`inspector.tsx`, #1391) is the end pane, given `inspector`: Details — what is
selected (`inspect.ts`), its rows read in a component of their own
(`inspector-rows.ts`), each field through `FieldForm` by its kind's form over
the fields no role writes, or its kind's own `inspector` in its place, its
details record's beside it, an item's position, a link's ends as Choosers, a
net's sides as tags, several by kind and, with nothing selected, the
drawing's counts and saves — a kind read by area counted by its source's
indexes, never its window (`area-counts.ts`) — and Issues (`issues.ts`, pure),
each selecting what it names, over what the drawing holds and every unsaved
change it leaves out — a draft waiting in its session where the narrowing
leaves out the row it drafts, checked as its draft has it, never drawn
(`drafted.ts`' `waitingDrafts`), its issue's line naming the choices that hide
it and Go to issue going to it, the frame's hidden pick (below) — and one line
naming the kinds read by area whose rows out of view it
checks only as the view reaches them (ruled 27 Oct 2026, "Checked in view, said
so"); every edit there is one step of the history, and a
control whose view goes with it leaves the keyboard on the heading of the view
drawn in its place (`shared/focus-home.ts`). Its narrowing
(#1392) is pure in `narrowing.ts`: each kind's source of the rail, its shown
keys read through `FollowSources` while the narrowing dims or looks at its
matches. Hidden, a kind reads only its narrowing, and a link or a net whose
ends it hides leaves the lists; dimmed, what it leaves out draws as context —
faded, greyed or a bare marker, by the recipe and the painter — and is selected
by no path. The Index, the Backlog, the inspector's Choosers, what an item is
joined to and the drawing's counts show only what it leaves in, and the matches
take the emphasis, the frame and the fit. Find lists what it leaves out too,
through the frame's hidden pick (below, #1404), each line naming the choices
that hide the item — or, dimmed, that dim it, as it draws as context
(`dimmed by Owner: Harbour Labs — …`); the footer says why a pick's item
still doesn't show as itself — its layer hidden, or no position. Below 480px
of main (#1394, D15) its
canvas pans, pinches and selects and nothing drags — no Move or Connect, no
card dragged, no drop cell or link handle — and Details takes the gestures'
place: an item's Connect to…, and the Backlog's card picked as an item with no
position, its Place, beside its Move fields, ends, sides and Delete, every
route that connects held to the host's veto (`edits.ts`' `connectVeto`). The
Allocation's renderer (`src/allocation/`, #1319) registers against its
`Allocation` tag and renders in its `BuilderFrame` the same way: its frame
(`panels-frame.tsx`) and toolbar (`toolbar.tsx`, `panels-toolbar.tsx`); its words
(`messages.ts`: the editing session's, and its own that are no noun of the app's —
what Search Records searches, `Search bookings by key`, and what its line says of
a booking the rail's narrowing hides, the shared hidden pick's words); one history
over a session per record it writes, each kind's bookings' and the days'
(`editing.ts`, #1372); the reads in a component of their own (`data.ts`), and the
day assembled from the bookings each kind's `rows` read, drafts in place
(`model.ts`); the Timeline (`panels-view.tsx`) and the Table (`panel-table.tsx`)
over one drag grammar and verdict (`panels-drag.ts` over `drag.ts`), the app's fit
called by name through the shared fit (`panel-fit.ts` over `fit.ts` and
`shared/func/use-fit.ts`, as the Roster's), its commands (`actions.ts`: each
records the bookings it changes as one step, a changed booking's row through the
booking kind's `write`, a new one's through `create` with its request's `values`),
its Library (`panel-library.tsx`) and its Inspector (`panel-inspector.tsx`, #1331)
— the end pane: Details (a refused drop's note, the drop list while a drag or a
pick is under way, else the selection — a booking's key printed first among its
fields, a reservation's in a section of its own, what Search Records finds them by
(#1398) — else the summary) and Issues, on the shared inspector's head and
sections, `FieldForm` (the lane's segments and the time's stepper drawn through
`renderControl`; on a day that takes no edit, a published one, neither — the lane,
by its name, and the time are printed as the form prints every field, since their
controls, though off, looked editable: the hand retest), the Chooser in its
anchored popover and the meter, its words and figures pure in `inspector-model.ts`
and `allocations-model.ts`. Every edit there is one of the board's commands, a
draft of the bookings' session until Save — the booking kind's form over the fields
no role writes, or its own `inspector`, writing the row; an explicit inspection
opens Details, and a selection a command makes keeps the tab. A drop a cell's veto
refuses never reaches a drag target's `onDrag`: its `onRefuse` hears it, which is
how the refusal's note reaches the inspector (A40). A booking split across
resources (#1332) is its allocations and what they leave: a card each
(`allocations.tsx`), its resource opening the Chooser that moves it, its amount
typed, its × what unlinks it, and `+ Choose a resource` for the remainder; where
nothing is left, `Split…` takes a quantity off its largest allocation, half of it
by default (#1362), in an anchored popover (`divide.tsx`). The Table draws a line
an allocation, and one more for the remainder, and a card's line says what is
left. Every one of them asks the fit for the quantity it places — an allocation's,
or the remainder's (A73) — and each edit is one of the board's commands (`split`,
`setAllocation`, `link`, `unlink`). Find a fit (A74) opens that Chooser: the fits
best first, each reason the fit's. Below 480px of main (#2097) one panel shows at a
time, the strip that switches them over it, and nothing drags, nor does a tooltip or
a hint say so (`board.narrow`): a card is picked, then booked, and every other
gesture is the Inspector's. A press on the strip shows another panel and folds none
(`panels.ts`), so what was open is open again with room for it. The segment strip
and the one chip it folds into, which the Plan's and the Flowchart's
toolbars share, are `src/shared/schedule/segments.tsx`.

Every Allocation is drawn as **panels** (#2089): its resource kinds side by side,
each on its own time axis. `panels` says which, and in what order; left out, e3-ui
works them out from what the kinds book into and allocate on. A panel that *books*
draws the plan day down, a lane a resource (`lane-panel.tsx`); one that *holds*
draws a row a resource across (`holder-panel.tsx`) — resources that keep stock
over the period, a figure in each bin (`bin-bar.tsx`), and resources that keep
none over the days `horizon` says, the plan day's load, its hold, and the jobs
either side of it (`load-row.tsx`). A drag draws what the fit says over either
(`fit-marks.tsx`: the reasons, a run of refusals said once, the marker of the fits
out of view). `panels-board.ts` is
the contract every part reads — `PanelsBoard`, a `KindBoard` for each booking
kind and a `HolderBoard` for each slot that holds — and `panels-frame.tsx` makes
it: a hook a kind or a slot goes through `EachSource`, never a loop. What it
works out is pure, and tested as such: which panels fit (`panels.ts`), what
shares a selection (`panels-model.ts`), stock over time by e3-ui's one rule
(`stock.ts`, `allocationStock`), bins and lane time (`lane-time.ts`), rows
(`panel-rows.ts`), the links between neighbours (`panel-links.ts` over
`shared/links/trunks.ts`), a drop's verdict (`panels-drag.ts`), the Inspector's
sections and choices (`allocations-model.ts`) and the Table's rows
(`panel-table-rows.ts`, `ledger-rows.ts`). What stands over the panels — links,
the selected card's bar, a drag's line — is `panels-over.tsx`, placed by what
each panel publishes of its scroll (`panel-places.ts`), so a scroll draws no
panel again. A folded panel is the Dock's rail, its boxes what it has that
shares the selection (`rail-boxes.tsx`). A drop, a chooser and a landing refuse
in the same words, from the same function; an amount typed is taken and flagged.
A kind with `amounts` is one panel of its own, across (`row-panel.tsx`, over
`panel-across.tsx`, which the panel that holds is on too): a lane a row, a
booking a bar over its bins with an amount in each. `KindBoard.across` says so,
and `amounts.ts` is its arithmetic: what is in each bin, a quantity shared over
them, an end dragged, what a lane has in each and the bins over its most. An
amount is typed in its bar, there and in a move's under an open resource, in one
field (`amount-field.tsx` over `shared/cell-field.tsx`); a bar and its ends are
dragged, a whole bin at a time, over one drop cell a lane.
A run of the optimiser lands one thing after another (`run-landing.ts`, the
board's own stage of the shared landing): each open panel says where its changes
are from its own rows (`useRunPlace`), drawn or not, and scrolls to them, what the
run added unseen meanwhile; then the bookings come in, their links draw, and what
a resource holds fills as a link reaches it.
An optimiser of several decisions is a run each (`optimise-runs.ts`): what the
eye's menu calls it and the panels and links it is about, read from the kinds'
slots, and `runDecides`, by which an answer that changes what its run does not
decide is refused whole. What the menu is on, or a run out is about, is marked on
the panels' heads, rails and channels (`data-optimise-aim`), never on a booking or
a bar; and a panel the run is about opens before its answer lands (`showPanels`),
the frame's side panes folding where a pair has no room (`BuilderFrame`'s
`panesRef.close`).
A command asks the period of the booking's own day, not the plan day's. Nothing
here knows what an app's slots hold: `test/allocation-general.spec.ts` fails on
a word of an example's.

The time parts the Plan shares with the Calendar are in `src/shared/time/`
(#1148): the scale (its engine and
time arm), the move, draw and slot arithmetic, the now line, lane packing
and weekend and off-hours shading. The now line's look is one part of the
theme, merged into the recipe of each component that draws one
(`slot-recipes/time/now.ts`).

## HARD RULE: East values through East

An East value is printed, read, compared, ordered, collected and typed
through East's utilities — never a JavaScript stand-in — and tested over
real, decoded East values. `make lint` runs `east/east-rules` (the
host-value rules) over source and tests and fails on a JavaScript stand-in;
[`EAST_TS_INTEROP.md`](../../../../docs/conventions/EAST_TS_INTEROP.md)
§7–§11 names each utility and the rule that enforces it.

## HARD RULE: the design gate comes before any UI

Before a renderer, a recipe, a slot or a mock is designed or written here, go
through [`EAST_UI_DESIGN_GATE.md`](../../../../docs/conventions/EAST_UI_DESIGN_GATE.md),
in order: look the part up in the design system, mock it in the design
system's own styles, find the part that already draws it in that page's
renderer reuse map, and read one sibling that does the same thing in full.
In this package the usual miss is an anchored form or a confirmation built
on a raw Chakra `Popover`: an anchored edit, form or picker is
`SliceEditPopover`, a confirmation `ConfirmPopover` with `ConfirmSentence`
(`src/shared/library-frame.tsx`), a name asked for `NamePopover`
(`src/shared/name-popover.tsx`), a form `Fields.specs` into `FieldForm`.
There are no dialogs. Lint refuses both: a dialog or a modal of any kind
(east-ui-components' `eslint/no-modals.js`), and an import of Chakra's
`Popover` outside the files `eslint.config.js` lists in `RAW_POPOVER_FILES`,
each with what it draws. The rule's full text is
[`../../CLAUDE.md`](../../CLAUDE.md)'s first section; "Reuse actual
implementations" below is this package's own list.

## Architecture

- Two entries (`vite.config.ts`): the package's, which needs a DOM as it
  loads (its renderers), and `./query` (`src/query/calls.ts`) — a query's
  calls without the builder: the root, the one-shot call, the plan and its
  split call, the calls in memory — which loads no React and no renderer,
  so a host in Node uses it (`test/query/node-safe.spec.ts` guards that).
  The bundle keeps React, Chakra, emotion's cache (`@emotion/react`) and
  react-aria's locale (`@react-aria/i18n`) external, as east-ui-components'
  does: each is a context the host shares with every renderer package, so one
  `I18nProvider` reaches them all (#1206, `src/locale.dom.test.tsx`,
  `test/one-locale.spec.ts`) and a class made ahead is one Chakra's elements
  find (#1594, `test/one-emotion.spec.ts`).
- React Query (TanStack Query 5.x) hooks live alongside the
  components. They wrap `@elaraai/e3-api-client` calls.
- Renderers follow the same patterns as `east-ui-components` —
  `memo` + `equivalentFor`, the MANDATORY interactive-state pattern with
  `useState` + a data-gated `useValueSync` / `useDataStable` re-sync +
  `queueMicrotask` for callbacks.
- East value previews (`EastValueViewer`) use `isValueOf` for runtime
  type dispatch — see the HARD RULE above.
- A builder-style renderer — Studio's builder, the query builder, and any
  new one like them — is laid out with east-ui-components' `BuilderFrame`,
  never by hand. Its anatomy, props and pane modes are in
  [`../east-ui-components/CLAUDE.md`](../east-ui-components/CLAUDE.md) ›
  Builder frame.

## Developing a BuilderFrame component

Follow the canonical [UI standards](../east-ui/STANDARDS.md),
[prop patterns](../../../../docs/conventions/EAST_UI_PROP_PATTERNS.md),
the interactive-state rules above and the
[authoring guide](../e3-ui/CLAUDE.md). Read Plan, Studio and Query on the actual
dependency branch before designing another builder. A newly implemented
component is not automatically a correct reference for every shared behavior.

### Reuse actual implementations

| Concern | Starting point |
| --- | --- |
| Pane placement, overlay rails, focus and scrim | `east-ui-components/src/layout/builder-frame/` |
| Folding toolbar, overflow menus, history and key search | `east-ui-components/src/toolbar/`, shared BuilderFrame toolbar items; `src/plan/shell/Toolbar.tsx`, `src/query/toolbar.tsx` |
| Author-bound Slice and window | `src/plan/root/sources.ts`, `src/plan/root/window.ts`, `src/plan/shell/Toolbar.tsx`; e3-ui's `slicePlanChrome`, `planWindows` and `planPrintWorks` examples |
| Drafts, validation, Save, retry, undo/redo | Shared `EditSession`, `EditHistory`, `historyToolbarItem` and `SessionBanners`; `src/shared/schedule/editing.ts` where the domain is event records; `src/shared/schedule/records.ts` for a builder over the app's own records (a minted key, a window kept at its revision, Publish after Save) |
| Library cards/search/tabs and inspector fields | Shared Library, Fields and FieldForm; existing builder integrations |
| Search Records: a builder's toolbar key search over its records | `src/shared/schedule/search-records.ts` (`useSearchRecords`: one engine that seeks, lists and picks, its rules held in `search-records.test.ts`); a builder's `find.ts` — the Sheet's `use-jumps.ts` — names its sources, what a found row reads as, its line's words and what a pick does |
| A page's scope (#1621): the rows a page holds, the viewer's choices among them, whether a builder holds a kind whole | east-ui's `platform/slice/record-plan.ts` (`recordSliceBase`, `recordSliceScoped`, `recordSliceChoices`, `recordSliceChoicesOf`, `recordSliceChosen`, `recordSliceScopedWhere`, held in `record-needs.spec.ts`); `src/shared/schedule/unheld.ts` (`sourceUnheld`) and `words.ts` (`unheldByScopeText`, `dimmedWords`), each with its test. A renderer never reads a source's `config.scope` |
| Drag targets, keyboard drag, ghosts and cancellation | `east-ui-components/src/dnd/` |
| A part's own pointers, off the drag layer: a canvas that pans and pinches, a lane drawn on, a drag a part draws itself | `east-ui-components/src/pointer/` (`useSurfaceGestures`, `followPointer`, `./internal`); below, "A part's own pointers"; the Schematic's canvas, `src/schematic/canvas/CLAUDE.md` invariants 33 and 34 |
| Typography, icons and visual states | `east-ui-components/src/theme/text-styles.ts`, slot recipes, `theme/icon-size.ts` |

Use the shared internal entry rather than reaching into another package's
private files. Extract a missing common part into a neutral owner and move the
existing consumer onto it too. Do not copy markup/CSS into a new component's
recipe and call that reuse. Preserve the app's data model: a builder takes the
app's own records through Schedule's kinds and writes only the fields its
roles map — the Roster's duties and the Allocation's bookings are the app's rows,
never a shape of the builder's (#1365).

### Slice controls and data have one declared owner

A builder binds one `Slice.bindRecords` (#1340): its rail is
`useRecordSlicesToolbarItems`, over the shared rail, editors, choice/search/range
parts and toolbar ladder in east-ui-components; east-ui's own collections keep
the local carrier (`useSliceToolbarItems`). Honor affordances and persistence.
Its tag in e3-ui reads each source only through `recordSources(…).bind($)`,
which binds each source once in the payload, so no function the renderer
decodes carries the whole slice — every source's methods (#1356).
A builder bound to `Slice.bindRecords` reads each source's shown keys through
`shared/schedule/visibility.ts`'s `useSourceVisibility`, and every place the
source's rows appear — main, its Choosers and its Library's tabs — narrows by
those keys. While a new narrowing resolves, the last complete membership stands
in as it showed — every row, while nothing narrowed — never the keys read of
no row, so a first choice empties nothing before its own rows land (#1398). A tab over a source is `shared/schedule/source-tab.ts`' `sourceTab`,
its source read through `useSourceShown`: the cards it shows, its count (`10 of
33`), its narrowed empty state with that source's Clear filters, and its busy
pane; it has no filter of its own (#1339, #1341). A source may name itself and carry an icon: folded,
the rail heads its fields with them. A builder whose tabs follow several sources
reads each through `shared/schedule/follow-sources.tsx`' `FollowSources`, one
component a source so each one's hooks keep their order, and the builder gives
its own words for a narrowing that failed; a tab over several sources — the
Sheet's Rows tab over its templates lists, the Calendar's templates — is
`sourcesTab`, each card following its own source (#1343, #1345). A read that
lands in many settles — a window over several sources' interval indexes, each
some fifty-five key searches, which a record Slice asks as one batched request
a source (`seekAll`, #1351) — runs in a component of its own that hands the
frame what it read only when that moves, as the Calendar's
`CalendarDataReader` does: a tracked read in the frame re-renders the whole
frame at every settle (#1343). A batch re-fires its readers once, as it lands;
single searches of one source's rows launched in one turn are a burst, whose
answers the paging runtime applies as they land, re-firing the burst's readers
once its last member is done (#1360). Windows are applied to their readers once
a frame (#1398, CL9) — windows by offset and windows across a narrowing's runs
alike: each lands in its channel at once, and those landing
before the next frame — a fling coming to rest, the windows read ahead either
side — re-fire their readers together, so a reader draws once for them, never
once a window; jsdom draws no frame a test waits on, so the mount harness
applies them as the turn they land in ends (`setPagedLandingFrame`), and a
test's `act` sees what it read land. The Calendar reads
one date window across its event sources (#1343): the first event source holding
a range leads, its range editor the time navigator's Range panel and every event
source's range out of the rail; navigation writes the window into each, and a
range written to one is written to the others. A source still holding its seed
— the slice's `initial`, which nothing has written over (`recordSliceSeeded`) —
leads nothing: the view decides the window, the viewer's own when a reload
restores it, so a reload keeps the period the viewer left rather than the
slice's start. The view — its layout, period and date — is the page's own, held
beside the window for as long as the page's UI store holds that window
(`calendar/view.ts`, over `shared/schedule/page-view.ts`' `usePageView`, which
the Roster's week and the Allocation's day keep too, #1398): a step writes the two together, so no render reads
one without the other, and storage keeps the view for a reload alone, read once
as the page's first Calendar under its key mounts and never followed. Followed,
a second tab's step moved this page's date without its window, which put the
date back at the window's first day: the day the viewer stood on, and every
step from it, moved to the window's start. A
narrowed kind's backlog is paged by the Backlog tab itself (#1424,
`calendar/backlog-pages.ts`), as the Schematic's is: the events in hand first —
every other kind's, read apart, and a paged kind's drafted events with no start
no page lists, each told by the row its session began from — then each such
kind's through its source with its start Unset, its choices but its window, a
page a request with the shared `PagedLibrary`, counted from the index. Nothing
reads every unscheduled event: the kind's window reads its window's rows alone
(e3-ui's `build` reads a narrowed kind's backlog with none of its seams but
`unscheduled`, which the Calendar never asks), and a draft draws where it
places its event — the shared cells reader leaving out the drafts of events
the kind's narrowing, but its window, does not hold (`windowField`, as it
leaves out a cells kind's), so a backlog event a gesture scheduled draws where
it lands and another narrowing's draft draws nowhere. A gesture placing a
paged card finds the original it rewrites in the page that listed it, at the
revision the page read it at (the editing's `reads`, `servedRow`), as the
Schematic's does. What the pages listed is the frame's, kept across the lists
it makes as the drafts move (`BacklogServed`), and a card is its kind's
projection of the row its page read with the drafts as they stand
(`served`), so a draft of another event never takes the chosen card's
Schedule away while the new list's pages are read. No step of the dates reads the Backlog again, so it never
blinks (ruled 25 Oct 2026); a new narrowing keeps its cards standing, retained
(CL8), until its count and first rows land (`PagedLibrary`), and its tab's
count is handed on with the list's first page, so a count is never shown
against another read's cards. Every other kind's backlog, read whole or through its backlog
index, follows no window: the Calendar reads it apart from the window, once,
and no date change empties it or reads it again (`calendar/data.ts`, #1398);
its resident Library stays mounted throughout, so its search box keeps its
query and its focus (east-ui-components' `EastChakraLibrary`'s `pending`); the
paged one has no search of its own, as the Schematic's paged Backlog has none,
the rail's choices narrowing it (ruled 27 Oct 2026). Its
Backlog tab counts `N of M`, what its kinds' narrowing shows beside the stored
events their choices hide — `…` until every count it says is read, never a
bare `Backlog` (CL13) — and its Clear filters keeps each window
(`shared/schedule/backlog.ts`, the Calendar's and the Plan's). The Plan's
Backlog holds its cards and their count as one too (`plan/frame/counts.ts`'
`PlanKindsReader`): retained while a narrowing's, a window's or a revision's
read of either is in flight, swapped whole once both have landed, and every
figure of the backlog — the tab's, the rail's badge, the footer's and the
inspector's — is the held read's. The Plan's
window is its sources' one range too (#1344, `src/plan/root/window.ts`): every
source holding a range of the axis's arm holds it — an event kind's, a tab's —
the first leading, and the date navigator, the horizon brush, the keys and the
resolution write each of them (`writePlanWindow`); a source that holds none
takes it unless that would replace a choice of its own
(`recordSliceWindowFits`). The canvas's rows never follow the dates: the
`rows` source holds no window (`PLAN_ROW_SOURCES`), so a
pan reads no row and the rows in view stay where they are; a canvas whose
slice has no source holding the window holds its own (`PlanWindowHold`), which
the same controls move, the brush's horizon the axis's stated window and the
window shown, as long again either side, so its lens slides either way. It is
kept under the canvas's storage key as its folds are
(`persisted.ts`, #813), and a remount draws it from its first frame while the
axis still allows it (`restoredWindow`), else the axis's stated window. The
columns' period is no part of a source's narrowing, and nothing stores it
(#1740, `shared/time/period.ts`): the window's range and the plot's width
give it — the finest period offered whose column holds the column floor —
picked by the canvas's hold as the range changes, and kept while the plot's
width alone changes, down to the squeeze floor (`PlanWindowHold.periodFor`,
`layOut`). A period pressed is a range: whole periods — as many as the plot
holds at the preset width, from the one holding the window's start — inside
the time the canvas knows anything of (ruled 29 Nov 2026; `presetWindow`,
`planKnownTime`): where its sources' dates are, or the span its series read
where it holds its own window, with the axis's stated window and its now. So
the range written is the range its columns draw, a period pressed in a
record's last weeks ends where the record does, and where that time is
shorter than the preset shows the range is the whole of it. It is written
into the sources holding the window, or into the canvas's own, and the
columns take the period pressed, which the hold keeps where the plot alone
would cut that range finer (`PlanWindowHold.press`). Periods pressed one
after another are pressed from one instant, so Day, Year, Day comes back to
the days it left. The date navigator's arrows, the `[` and `]` keys and a
two-finger pan step no further than that time's ends (`panWithin`): the last
step is as many columns as are left, and an arrow with nowhere to go is
disabled, saying why; a date picked, the brush and the Range panel are held
to nothing. The canvas reads that time itself as its sources' dates land
(`PlanKnownTimeReader`), whatever its toolbar mounts, and its hold keeps the
time last read while they are read again (`heldKnownTime`): a source keeps
only so many pages, and a preset made after a long pan is still bounded. A zoom to a table
cell's period (#1438) stands about the middle the cell names instead
(`presetAround`), inside the sources' domain, or the span of what its series
read where the canvas holds its own window over a nested series index
(`PlanWindowHold.span`). Past what a view may draw, the period a range gives
may show nothing of what is in view where a coarser one, which a summary
shades, does: the canvas then takes that one by itself, the range as it is,
and says nothing (#1799, `root/fallback.ts` over
`shared/schedule/fallback-period.ts`, the hold's `fallBack`). It only ever
goes coarser, and it stands as the window moves along — a pan, a step, the
now rung, a brush dragged along — so the columns never go finer and back as
a viewer moves through such a time; a range of another length is picked
again, and so is a period pressed (`press`), falling back again where it
must. The readers' notices name the period they were read at
(`PlanEventLead.cellsPeriod`, `PlanNestedLead.resolution`), and the canvas
acts on those of the columns' own alone: what its readers handed on before
the columns moved says nothing of them. The brush commits once a gesture,
over the bars of the sources' totals (below, "The horizon's bars"). The
Plan reads its event kinds' rows, counts and backlog and the selected events
in components of their own (`PlanEventsReader`, `PlanKindsReader`,
`PlanSelectionReader`). An event kind over rows read a page at a time (#1541),
whose source lists a series and a summary index (#1039) — the only form the
Plan takes there — is read a cell at a time by the shared schedule reader
(`shared/schedule/cells.ts`' `useScheduleCells`, which holds no Plan type, so
the Calendar reads through it next) through the Plan's adapter (`root/cells.ts`'
`usePlanCells`: the payload's paged seam, its links, its rows' ids and the span
store), inside `PlanEventsReader`: the blocks of fifty paged resources around
the rows in view — the canvas writes them to a span store as its scroll rests,
rendering nothing for it: the rows `VirtualRows` says its view shows (`shown`),
never the overscan mounted beside them, the span standing while the view shows
only rows not read (`shownCellSpan`) — by the tiles its read range touches,
every cell's searches in one request and the missing cells' entries in one
more, kept per revision while wanted; past 10,000 entries it reads the
summary's cells and shades, and the reader takes the root's own links, never
the ones named where the events draw. A window of the paged kind whose read
failed — the paging runtime throws its `PagedReadError`
(`platform/paged-read-error.ts`) — gives the reader no block: its band says so,
with Retry; anything else a window's read throws is thrown on
(`scheduleWindowKeys`). Every other kind the same reader counts before one of
its events is read (the kind's `count`, which every kind has): through
its source's interval index over the range the canvas reads — the count its
window's read asks first — through its day index by the days its events run
on, in the search its read asks first (an upper bound, never their number:
`countExact` false), or in memory, its record read whole. Past 10,000 none
is read or drawn, and the reader names it among the kinds past the cap
(`capped`): its rows shade from its source's summary where the summary's tile
divides the columns' period, else the reader gives a notice naming the tiles a
summary would shade it by (`ScheduleCellNotice.shades`; none for rows beneath
a resource that a summary keyed by the resource cannot shade), and the canvas
takes the finest coarser period offered that one of them divides, by itself
(above). Where the axis offers none, the rows are hatched, and the frame's one
line names the kinds, and the rows' own items, that no period shows
(`data-plan-banner="over"`, `tooManyToShow`: `Too many print jobs to show at
once: pick a shorter range or narrow the filters.`); the payload's window
answers none past the cap too, so no read of a range past it reads a page.
The footer's counts and the
inspector's row facts, in components of their own, read such a kind over the
window only once its count over the range the canvas reads is within the cap
(`scheduleWithinCap`), never by what the reader last decided, which a new
narrowing outruns. A row's facts count none of a kind past the cap and say it
is not counted, never 0, and the footer names a day index's kind past the cap
as not counted (`13 events, print jobs not counted`); with nothing selected,
the inspector counts the events of a kind past the cap whose count is exact,
never its hours: the hours are those of the kinds read — none where no kind's
are — and one line names what it does not count (`Print jobs and Press check
hours not counted: too many in view`). A kind hidden in the
Series tab is in none of these figures, read by its cells or counted, and
nothing says so (`frame/hidden.ts`' `hides`); its backlog is the Backlog
tab's still. A selected resource's row, over paged rows, whose cells the reader does not
hold — scrolled out of the blocks read, or before the first read lands: not
in the reader's `drawn` — draws its facts as the shared placeholders
(`PlaceholderShape`), never 0, until they land, and the counts wait for a
kind's cells to land once before they count its hours. The selected events of
a kind given cells are read again as its cells move. Rows
read a page at a time that the `rows` source narrows (#1344) are paged from
that source's narrowed rows themselves, in its index's order: the canvas's source over the
payload's `paged` is a live one, so a choice is a new result, the last view
standing in, retained, until its first window lands; the frame follows no such
source (`planFollowedSources`), so none of its keys is scanned; and the span
store names the narrowing the rows in view were drawn under, so a choice reads
no cell until its own rows are reported. Inside the folded editor, field editors expand inline,
with one popup and normal keyboard focus return. Never copy another control
family into a builder.

Trace every choice to the source. Plan pages its `rows` source and reads each
event kind through its own (#1344), the Sheet draws its viewer's narrowing
over the rows its page holds — the record's, or on a scoped page the scope's
alone, numbered 1 to N (#1621) — as the lens (#1349: e3 places the narrowing's
rows among them from the index, `recordSliceBasePlace`, and the lens reads the
segments that hold them near the view, a page and one
`recordSliceBaseWithinAt` each, never a segment with no match) and the
Flowchart reads its states and
transitions complete through their sources (#1502), Calendar event kinds read its interval queries, the
Roster and the Allocation read their period's events through their kind's
source, the period their navigation writes into it
(`shared/schedule/source-window.ts`), and the Roster reads the selected staff
identities for visibility only. No filtering
over resident record rows, private Slice, full scan for options or user-facing
index picker. The shared summary is authoritative N of M original records; do
not add a competing local count. It names only the sources a narrowing hides
rows of, and the Filters editor counts each source in its heading (#1358).
Search Records remains primary-key navigation, not Slice field search: the
Sheet's and the Plan's over their sources' keys, the Roster's over its staff,
the Calendar's over each event kind's record and the Allocation's over its
bookings' (each one's `find.ts`, #1398, CL10). The Allocation's board draws a
booking's key only in its Details, and the Calendar's views name an event by its
title, so each box says what it searches — `Search bookings by key`, `Search
events by key`, each builder's message table (`messages.ts`) — and, where
nothing matches, where a booking's key is, or to search by an event's key. It
lists the rows a query finds wherever they are — read through the source by their place, never only what is
drawn.

One engine does it for every builder (`shared/schedule/search-records.ts`'
`useSearchRecords`, its rules held in `search-records.test.ts`, on e3): it
seeks each source — through e3 in its record, a block of matches for each
value of a page's scope (#1621), a host's paged source by its own `seek`, or
among rows held whole, by their keys at their key type — lists the matches as
one list, a row keeping its place, asks which of a list's rows the narrowing
hides through each source's hidden pick, and hands the builder the latest
pick alone: a newer pick, a new query or a clear leaves one on its way
behind, and a query asked again leaves it standing. A pick reads its row
again, but a row nothing can hide — a paged source's, or one of a source with
no hidden pick — goes to a builder that takes places by its place at once,
with nothing read (`pickPlace`, `onPickPlace`: the Sheet's, whose window is
read where it goes). A box the builder names as another (`resetKey`) starts
again, the last one's pick left behind. Each builder's `find.ts` — the
Sheet's `use-jumps.ts` — names its sources, what a found row reads as, its
line's words and what a pick does, and keeps nothing else: a rule of seeking,
listing or picking goes in the engine, with its test.

A row the rail's narrowing hides is one shared behaviour, the hidden pick
(`shared/schedule/hidden.ts`, `hidden-pick.tsx`), in every builder's Search
Records and Go to issue — the Schematic's Find among them; no builder keeps a
copy of it. Its line names the choices that hide the row, as the rail words
them — `· hidden by Status: Ready — picking it clears that filter`, and `·
hidden by the filters` until e3 has said — in the builder's message table's
words (`words.ts`' `HiddenWords`, `hiddenLine`), the English one sentence
(`hiddenByText`), whose verb is `dimmed` where the narrowing draws the row as
context, as the Schematic's Find words it under `narrowed="dim"`. Which
choices hide it is asked of e3 through the record's indexes: each choice
alone where an index
serves it, else with the choices before it on the narrowing's index, as the
rail plans them, one request a choice for the hidden rows a list shows or an
issue names and no others — a list's by the page it read them from
(`askListed`), others by their ids, a source at a time (`askHiding`) — kept by
the source, the revision and the narrowing; what hides a row is each source
the builder reads as hiding it, with what e3 said there (`hiddenOf`), and the
box lists its lines again as an answer lands or a source's choices move
(`useRelist`, the shared box's `relist`). A pick of such a row
(`useHiddenPick`) clears just those choices — every choice of a source while
e3 has not said, the window a builder's navigation writes into it kept, a
write of the rail like a chip's (`clearHidden`); a clear that throws is said
where the builder says a gesture's error, the keyboard left where it is — then
goes to the row as the builder goes, and, once the narrowing they leave draws
it, selects it where the builder selects it only then and hands it the
keyboard (`usePickHandOff`). A row its source's page's scope does not hold
(#1621) — a run's crew member of another press's, a draft that left the scope
— is hidden by no choice and brought by none (`hiddenByScope`): its line says
what it stands on is not on this page (`notOnPageText`, the noun the
builder's own: the Calendar's resource kind, the Allocation's lane, request
or resource), names no filter, and a pick clears nothing of that source.
Each source's pick is read in a component of its
own, in order (`HideSources`), over the one chain every builder reads its
sources by (`each-source.tsx`, which `FollowSources` reads over too). A
builder supplies only its own:

- **The Sheet**: its `rows` source, read through its lens at the lens's
  revision (`useHidden`); the lens's jump lands the row at its row number.
  Its box is its snapshot's: it starts afresh with each narrowing and each
  revision of the rows (#1345). Go to issue asks the engine where its key is
  (`useSeekPlace`), leaving the box as it is.
- **The Allocation**: what hides a booking is what hides its row in the layout
  shown (`allocation/panels-hidden.ts` over `table-rows.ts`' `rowHiding`) — on the
  Table its lane, its request or every resource it has allocations on, on the
  Timeline's lanes its lane or its request — each of the lanes', the requests' and the resources' sources
  asked for the rows the listed bookings stand on, in the rail's order; a pick
  steps to the booking's day and selects it once drawn, the Table following it
  into view at its time.
- **The Roster**: its people's source (`roster/find.ts`), asked for the people
  the box lists that its shown people leave out; a pick selects the person,
  their People row brought into view once the narrowing draws them.
- **The Calendar** (`calendar/find.ts`): each event kind's source — its
  choices, never the window its navigation writes, which hides no event: a
  pick steps to it — asked over the page the box read the events from
  (`recordSliceWithinAt`); and, where the view lays resources out — the
  timeline's rows, the Resources view's columns — a scheduled event's resource
  kind's source beside its kind's own (one waiting in the Backlog is its card
  there, which no resource's source narrows): which resources the source hides
  is what it shows, where the Calendar follows it, else — the paged kind's,
  whose windows are its narrowing's rows themselves — asked of e3 by their
  keys before the lines list (`recordSliceRows`, `recordSliceWithin`); the
  lines are listed again as the layout comes to lay resources out or leaves
  off, and a pick steps to the event's period and selects it. The time grids,
  the month and the agenda narrow no event by its resource, and name none.
- **The Plan**: the source of the rows it pages, its `rows` source
  (`plan/find.ts`, #1513): the box seeks and
  lists the rows the page holds of the record — the record's own, or, on a
  page whose source holds a scope, the scope's alone (#1621) — as the binding
  reads them with no choice of the viewer's — by key where it joins its rows,
  a lean binding by its default index — a line naming what hides a row; a
  pick asks e3 where the row stands among the narrowing's rows, from the row's
  index keys and, among rows sharing one, by halves (`recordSlicePosition`), and
  clears what hides it first where the narrowing holds none of it. The canvas
  opens that window once the source reads the narrowing the pick left.
- **The Schematic**: each kind's source of the rail, every kind's pick read by
  the frame — Find's items, and an unsaved change waiting in its session that
  Issues names; a pick flies to where the row stands and selects it through
  the canvas once the narrowing draws it as itself, never as context, which no
  path selects. Its Find hands the canvas no keyboard, and under a dimmed
  narrowing (`narrowed="dim"`, the frame's `look.dim`) its lines say the
  choices dim an item they leave out — `· dimmed by Owner: Harbour Labs —
  picking it clears that filter`, `· dimmed by the filters` until e3 has said
  (its message table's `dimmedBy`, `dimmedByFilters`) — listed again as the
  narrowing comes to dim or to hide; the pick clears and lands as under a
  narrowing that hides.

A Search Records box's count shows and Enter jumps once the query is
found, the lines following. A pick — a match chosen from the list, or Enter in
the box — hands the keyboard to the builder's view, where the selection's ring
lands, once the match is drawn and the box has let it go, and a step leaves it
in the box (east-ui-components' `usePickHandOff`): the Sheet's grid, its focus
on the ring's cell, the Plan's row, the Roster's person's name in People, their
row's or their card's, the Allocation's booking, its Timeline card, its Table
row (focusable for it, no tab stop) or its narrow card
(`allocation/bin-focus.ts`), and the Calendar's event where its ring is drawn
— its block in a time grid or on the timeline, its month chip or its agenda
card's head (`calendar/event-focus.ts`), once the window a step of the dates
took it to has landed — a hidden pick's once the narrowing it leaves draws it.
The Calendar's pick opens its Inspector, and where the Inspector floats over
main for lack of room — an overlay pane, as at 1440 — the view is scrolled
across once it is laid out, so the event stands clear of it and of the column
the view keeps at its left, the timeline's resources or the time grid's hours
(`calendar/index.tsx`' `clearOfPanes`, the hand retest).
Where the view draws no element for the match — a person in Shifts, or in a
folded group, an event of the backlog — or the viewer has moved on, the
keyboard stays where it is. In the Roster's, the Calendar's and the
Allocation's rows its box is the first thing the row folds, to its icon,
before every step of the rail and of the builder's own items, so a row short
of room keeps the rail's chips and the period's steps live; its icon goes into
the View with the period's controls at the row's last step
(`shared/schedule/search-rank.ts`, ruled 25 Oct 2026). Elsewhere it folds
after the rail, as every host item does. While a query stands, every builder's
box keeps its form while anything else in its row can fold, and folds to its
icon only once nothing else can — its query and its pick standing in the
popover its icon opens — so the history and Save stay in the row (the shared
key search's rule, east-ui-components' `foldsLast` and `keep`, ruled 26 Oct
2026, "Find folds").

An author may leave Search Records out (`searchRecords={false}`, #1885, #1889,
the payload's Boolean): the Plan, the Calendar, the Roster, the Allocation,
the Schematic and the Flowchart then hand their `find.ts` nothing to seek — no
source, no kind, no one, no state — and no hidden pick of its own (the
Calendar's `HideSources` over none, the Roster's people's part none); the
Sheet's `use-jumps.ts` hands the key search no source, and keeps its `rows`
source's hidden pick (`rowsPick`, `useHidden`), which Go to issue goes by. So
the shared key search has no item, at any width, a phone's included, and
nothing of it is read or asked of e3. Nor does the Sheet's grid take ⌘F and
⌘/ from the browser where its row, as it is laid out, holds nowhere to put
them (`use-effects.ts`' `searchesIn`: the key search, in either form, else the
row's first box, where the `focus.search` effect puts them): they are the
browser's then, its own find (`sheet/key-search.dom.test.tsx`, and over e3
`sheet/search-records.dom.test.tsx`).
The row is then what it is with nothing to search: its other items in their
order and the ladder's and the floor's steps as with the box, less the box's
own and those that would fold into its View — the Schematic's tools and
zoom, the Flowchart's orientation and zoom keep their places, and so does the
Sheet's views' chip, whose last step folds it into the search's popover
(`tabs>5`, #1345). Off, the Plan's toolbar holds no key search, over its
rail's `rows` source or over rows paged straight from `data`: `usePlanCanvas`
hands the chrome no `search` (its `seek` box is made only where
`searchRecords` is on), and the toolbar has no branch of its own. The Sheet's
holds none over its rail's `rows` source or over rows paged from `record` or
`data`: its host hands `useSheetDecode` the payload's word
(`SheetHost.searchRecords`), and `use-jumps.ts` hands `useSearchRecords` no
source, so it makes no box and the toolbar no `seek` item — nor folds the
views' chip into one. The Record's toolbar holds no Search Records, and the
Record takes no prop. The seeks a builder makes itself, through no box, stay:
Issues' Go to issue (the Sheet's `useSeekPlace` keeps its sources), and the
Plan's row revealed and a card's row read by its key (the controller's). Every
builder runs the three checks of
`shared/search-left-out.test-utils.ts` in its own `search-records.dom.test.tsx`
(the Plan's `plan/frame/plan-search-records.dom.test.tsx`, over its rail's
`rows` source and over rows paged from `data`; the Sheet's
`sheet/search-records.dom.test.tsx`, over its rail's `rows` source, over a
record read a window at a time and over rows paged from `data`), on e3, at a
desktop's width, the row's floor and a phone's, each proved to fail with the
builder's gate taken out. Those check the row's lists, not its fit: in a browser, the
showcase's `toolbar-fit.spec.ts` holds each builder's example with Search
Records left out to its row fitting — every item inside the row, the history
and Save in it and taking the pointer — at 1440, 1024, 768, 390 and 360 and
in a 294px parent.

Calendar preserves overlap `[from, to)`, including carry-in events, whole-window
spans, overnight/multi-day events and instants at the lower boundary, once by
primary identity. Reuse Schedule's record-window adapter and declared interval
indexes. Do not replace overlap with a scalar start query or guessed lookback.
Precise query bounds and midnight-aligned day geometry are separate. Navigation,
shared range editors and brushes must write the same bound state.

On query replacement, retain the previous complete rows/membership and window
until the replacement lands, then swap atomically. Reset the new paging origin.
A rail's source keeps its id under every narrowing and names the narrowing it
serves (`query()`, a live source, #1354): a reader keys what it keeps by it as
by the revision (`snapshotOf`), the Plan's driver taking a new narrowing as a
new result — the last view standing in until the new one's first window lands,
whatever window read ahead lands first — the Sheet's lens keeping what it read by the revision and the
narrowing — a new choice keeps the rows and asks again which it holds — and its
key search starting afresh with each narrowing, and the visibility scan
starting again. Editing keeps the
revision alone, so a Save confirms against the record's state whatever the
narrowing.
Pending is not empty; errors retain usable data and offer Retry. Retained
content — what stands in while a narrowing, a period or a revision is read — is
`aria-disabled` in an `aria-busy` region, never `inert` (#1398, CL8): it stays readable and focusable
and keeps its selection, and its editing gestures are refused in code — the
shared drag sensors and drop targets and the Library's ⏎, × and add refuse
inside it (east-ui-components' `dnd/retained.ts`), and each builder's commands
refuse a write while it stands in. Keep toolbar
navigation and session Save usable. The shared BuilderFrame Skeleton owns cold
load; do not flash partial rows or cover usable data on every filter change.

Sessions/history use original record keys and stable source/view identities.
A query ID, index key or page offset must never become an edit identity. Retain
hidden drafts through filtering, paging and remount, and Save them through the
existing checked mutation. Confirm by primary reads outside the narrowing at
the committed revision; absence from the filtered result proves nothing about
Save. The Roster and the Allocation save each record's drafts by their own
keys and calculate over every person, resource and event of the period,
whatever the indexed visibility query hides.

Keep page eviction enabled and independent of sessions. `PagedRuntime` keeps
at most 24 landed windows (`MAX_RETAINED_WINDOWS`) — a window by offset, a
window across a narrowing's runs, and a batch's answer, of searches or of rows
— those its readers hold among them: past the cap the least recently read
window no reader holds goes whole, and none a reader holds — what its last run
read, or the read in hand — is evicted under it, so past the cap it keeps
theirs alone, each reader bounding them by its own demand, and a reader of
more windows than the cap, rows read a key at a time among them, settles, each
read once (#1409, R24); apart from those, at most 4,096 one-row windows cut
from a landed one (`MAX_RETAINED_CUTS`, #1596), which cost no request and push
no window out — past it its readers' cuts alone, and at most 1,024 no reader
holds until the cuts are next looked at (`CUTS_BETWEEN_LOOKS`: a reader lets
one go, or as many more are cut), never a look at every cut for each read;
the bounds of at most 1,024 searches a revision apart
from a channel (`MAX_LANDED_SEARCHES`, as record Slice keeps its own: what
batches answered, and a search's own answer once no reader holds its channel);
at most 40,000 membership answers over every narrowing of a revision, the least
recently used narrowing's going first, beside what at most 16 batches keep for
their readers; the placements of at most 16 narrowings a revision
(`MAX_HELD_PLACEMENTS`), the least recently read going first, never one a
reader holds; and 20,000 rows of reads by key a family. A batch's channel is
named by a digest of what it asks, never its text, and a read seeking a landed
window that covers it, or one holding a key's row, looks at the landed windows
alone, never every channel of the revision. A channel no reader holds goes once
it holds nothing — aborted, evicted, or a batch whose answer is held elsewhere —
and its version with it, as a move drops the old revision's (#1351). A batch of
key searches (`seekAll`) asks at most 512 a request (`BATCH_BOUND`, #1838): a
cold hosted process reads about 40 segments a second, a search may need one of
its own, and one cut off by the host's 30 s limit keeps nothing. Up to the
bound a batch is one request, as it always was — wherever this file says a
batch's searches go in one request, it means up to it; past it, near-equal
parts in the order asked, at most two in flight (`BATCH_IN_FLIGHT`), each
part's answers kept on the batch's channel, past the 1,024 the revision holds,
and among them as it lands, its readers told once, when every search is held.
A part the host's limit cut off — a 503 `timed_out`, or a 504, which the
client hands back at once for these requests alone — is halved, its halves
asked next, down to one search, which is asked again after 2 s, then 4 s
(`LONE_GAPS_MS`), the third time failing the batch; and the source's bound
drops to half that part while the runtime serves the host — another adapter
or workspace installed drops it with all else the runtime holds — never below 64
(`BATCH_BOUND_FLOOR`) and never raised — but for a part of fewer than 128
searches and than half the bound, which teaches nothing: one search, or a few
dozen, cut off say nothing of how many a request holds, while half the bound
keeps a source learning down to 64 through the near-equal parts its launches
send (500, 250, then 125 for 1,500 searches). No launch sends a part larger
than the bound its source holds as the part is sent: before each part goes,
the parts still queued are split to it, whichever launch of the source taught
it — this one, or another running beside it — so only the parts in flight as a
timeout comes back time out with it. A launch takes 8 timeouts
(`BATCH_TIMEOUTS`), splitting spending none, at which it sends no more and
fails once its other request in flight has settled. Every request timing out,
the two in flight time out together: about four of the host's limits, two
minutes at 30 s. One stretch slow and the rest answering, the part holding it
is halved on one slot while the other answers the rest: eight limits in a
row, four minutes at 30 s, ending on the budget at a part of 4 from 512 (512,
256, 128, 64, 32, 16, 8 and 4 each timing out once). Either waits at most one
limit more, for the other request in flight. So a search cut off alone fails
its batch itself only in a chain from a small part: from 128 searches or more
the budget always ends the launch, the search having waited the 2 s gap at
most (from some places in a part of an odd size up to 253, whose larger half
the bound it taught splits again at no timeout); from 64 or fewer it waits the
2 s gap at least, from 32 or fewer both, its third timeout failing the batch
(between, where in the part it sits decides). The next launch asks only the rest, the
part holding that search 64 or fewer — the bound a chain from 128 or more
teaches, and a smaller launch's rest is smaller still — so it waits its first
gap at least. Any other failure the client retries as it retries every read.
A failed
batch keeps what it holds while a reader holds it, so its next launch asks
only the rest; let go by its last reader, it keeps its failure, read within
the retry gap, and lets go what it kept, its answers staying among the 1,024
the revision holds. An abort starts none of the parts still to ask. The splitting is one helper
(`paged/bounded.ts`), knowing nothing of what a batch reads. Record
Slice retains 32 windows capped at 2,048 rows each, and the bounds of at most
1,024 landed searches a revision, so a read again asks only the searches still
pending (#1360); it keeps the counts of at most 1,024 cells a revision, and a
cell or a run a request in flight asks waits on it — at most 32 of them —
rather than being asked again (#1039). The Sheet's lens has at
most 16 pages in flight (`LENS_BUDGET`), reading the segments a view wants a
turn at a time and keeping only what that view wants (#1349); which of a
page's rows its narrowing holds is worked out once a page — the record
Slice keeps the page's entries by the page it read, and the binding their
printed keys by the entries — so the lens, evaluating at every landing while
a page's answer is on its way, works out no row's keys again (#1398). The Schematic
keeps what a kind read by area's `rowsOf` made of its rows — and its details'
— for as many as a window reads (`MAX_MADE_ROWS`, 20,000), past which the rows
a read does not ask for go (#1393). Never raise those
bounds or pin every page to make Save or a scan finish.
A read no reader waits on any longer is aborted on its way to e3 (#1398, CL6):
the paging runtime aborts a request once no channel it answers has a
subscriber, a microtask after the last one leaves, so a read the next render
asks again keeps its request. A period builder's reader reads its period's
neighbours ahead once its period has landed (`shared/schedule/read-ahead.ts`,
CL7) — the Roster's weeks, the Allocation's days, the Calendar's days, weeks
and months on every layout, its timeline's among them (`calendarAhead`): a
step to one shows it at once, and the reads of the periods moved away from are
aborted.
It reads them in a tracked read of their own beside the period's
(`useReadAhead`, called after the period's read in the same reader): a page
of theirs landing re-runs that read alone, never the period's, which would
hand the frame a new read of a period that has not moved, once a page. The
Calendar asks it with no drafts (`calendar/data.ts`, #1594): what a read ahead
works out is never drawn and the drafts read nothing a step waits on, so a
drop works out neither period again.
Use the shared session's bounded primary-read batches and retain only confirmed
facts at the committed revision. Save membership checks also accumulate facts
at one revision. Partial provider pages must resume within their bounded window.

For a complete active query, reuse `PagedScan`: retain its projected result and
next unread offset, its pages asked concurrently once its count is known, at
most four in flight (#1398, CL7), discard progress on revision/query
replacement, and release obsolete results with their tracked reader. Schedule's internal scan operation
also lets gestures reuse an active result through weak references. Do not cache
historical query results or restart at zero after each asynchronous page. Test
scans and Save batches exceeding both cache capacities, and prove that an old
page is fetched again after eviction while its draft remains intact.

Use the shared session `prepare` seam with `prepareRecordSliceSave`, then render
`RecordSliceSaveNotice` in the host's existing footer. Capture exact membership
before sending the checked mutation and recheck after primary-key confirmation.
Use SDK-maintained keys and bounded index seeks, never local predicates or page
membership. Each check takes the rows the session holds at the revision it
checks — what the request began from, at its base, and what its confirmation
read back exactly, at the revision committed — and seeks their maintained keys
(`containsRow`), reading by its key only an entry they do not hold: a Save of a
copied week's 316 duties reads none of them again. Count only entries
leaving this query and new entries saved outside it; an already-hidden edit is
not an exit. Query changes clear feedback. A failed
preparation sends no mutation and preserves drafts; a failed feedback read offers
a read retry, never another Save. An indexed source's `recordId` names the primary
record across all index lists and must back the shared editing identity.

### Flowchart records, sources, details and the narrow layout

Each kind is one of the app's records (#1500) — the states', the transitions',
the lanes' and the decisions' — read in a component of its own (`read.ts`),
as the Schematic's are: its record read whole, or a state or a transition
kind's narrowing read complete through its source of the rail, page by page
until done (#1502, the shared `PagedScan`), so the canvas draws the whole
flowchart the rail chooses, never a window of it, and the frame hears what was
read only as that moves. Lanes and decisions are read whole. Hidden — the
default — a row the narrowing leaves out is never read, and a transition whose
end it hides leaves the canvas; an end no drawn state stands for is read by
key, which tells a hidden end from one e3 holds no state of — an issue, drawn
as its ghost card (`issues.ts`). Under `narrowed="dim"` every row is read, and
the states' and the transitions' own sources say by their shown keys which
rows draw as context (`sources.ts`), faded and selected by no path. Each
kind's cards, and each author's tab that names a source, follow it through
`FollowSources`, as `sourceTab` draws them. Find state seeks the states read
through their source in their record, through e3 (`find.ts`), and a pick of
one the rail hides is the frame's hidden pick (`HideSources`).

Every gesture is one step of one history over a session a record
(`editing.ts`, #1503, over `shared/schedule/editing.ts`' `useScheduleEditing`,
as the Schematic's is): what each gesture writes is pure in `edits.ts` — its
roles' fields alone, through each kind's own `write` and `create` — and
`drafted.ts` lays the drafts over the stored rows by each row's original key,
whatever the narrowing or a remount. A draft the narrowing hides waits in its
session — Issues lists it, naming the choices that hide it — and Save writes it
with the rest, each record's changes through its patch door as a request of its
own; a refusal keeps that record's drafts and leaves the others' commits
standing. A kind read by key is confirmed as its rows land, while the reader
hands the frame what it read only once every kind has — a link's far end, read
by its key after them, among them: what its Save landed stands as the Save
left it over stored rows read before it, by east-ui-components' one rule
(`readBeforeSave`, `drafted.ts`' `landedDrafts`), until they are read since
(`landedRead`) — drawn from the stored rows alone, a renamed state showed its
old name between the two.

A kind's details (#1507–#1510) are read as the kind is (`details.ts`): whole
beside a kind read whole, or by the drawn rows' keys, every key in one
request, beside one read through its source. A row is matched to the kind's by
its key — a key with no row draws *no data*, a row keyed as no row drawn
draws nothing — and the last settled read stands while a newer one is in
flight. A histogram's bins are shared by every card that draws it — the
app's, checked as they land, or every drawn row's edges merged — and a count
no bin holds lists its row in Issues. Each card is measured before the layout
places it, its tags' widths by the probe after each render and once the fonts
land (`details-card.tsx`): 272 wide where a read draws on the canvas, as tall
as its reads. The layout (`layout.ts`, #1509) takes each card's height and
each label's size — a row as tall as its tallest card; cards side by side
keeping the widest label's width and 24 between them; each link's sides
chosen over a box of the card's width and today's 40, so no link's sides
change — and places each label off the cards, a decision's diamond keeping
the middle. A transition's figures and lists draw as lines under its label's
evidence. The legend adds a row for each figure, histogram and list the cards
and labels draw, and a group for each tag list given `legend`, its label from
the start and its defined tags as the cards show them (`details-draw.ts`,
ruled 4 Nov 2026). A tag draws in its definition's palette and variant through
the design system's Tag, which draws in the palette it is given, solid and
outline included (ruled 4 Nov 2026); subtle in a palette is the recipe's
wash. On a linear axis a bar too thin for the 2px between bars draws flush
with its neighbours, a pixel at least (ruled 4 Nov 2026). The inspector's reads
(`details-pane.tsx`) follow its head in the details' order and in full:
figures in the stats grid, each with its unit (ruled 4 Nov 2026); every tag;
the histogram on the app's axis, its caption or the bin under the pointer or
focus; and a list's first 8, then Show n more. Every look is the visual
spec's, in the `flowchart` and `flowchartInspector` recipes, the renderer
setting data attributes and geometry alone; the showcase's
`flowchart-details.spec.ts` measures every read inside its card, no tag cut,
the bars in their band, the ticks and the labels clear, in both themes at
desktop and phone widths.

Below 480px of main nothing drags (#1505): no draggable card and no drop
cell. Details carries the gestures — a state's lane, a transition's ends —
through the same edits, and a phone's lane pager (`lane-pager.tsx`) steps the
canvas's sideways scroll a lane at a time: two lanes in view by default
(`narrow.lanes`), each a whole lane, a Find's pick opening on whole lanes, and
a swipe let go between two settling on the nearer once its scroll has come to
rest — as the browser says it, or, on an older iPhone, which has no
`scrollend`, once it has stood still a moment (`shared/scroll-rest.ts`); and
where the details draw on the cards one lane, at least the window wide, its
card brought to the middle of what the window shows, its scrollbar left out —
as the window opens and resizes, at each step, as a swipe settles and at a
Find's pick (R40, D24; `builder-frame-phone.spec.ts`, and
`flowchart-lane-window.spec.ts` with the scrollbar taking width). On a phone, orientation and Find
state bundle into the shared search popover's final View form before history
folds; the rail's chip and Save stay inside the toolbar and clickable. Test the
narrow flow in a real browser at 390 and 360px and in a 294px parent — Find
state, a state's form, its lane chosen, Save reached with the state selected
and a remount reading it back (`flowchart-records.spec.ts`).

### The Sheet in a phone's frame

In a frame 560px wide or narrower the Sheet's columns are a window the pager
pages (`sheet/Pager.tsx`): the jump menu's `Row number`,
off by default, adds the Row column — the gutter's cell as a slot of the window,
its number alone (`data-row-numbers`), first among what the readout counts —
and puts the window back at its start; the selected cell's column has its head
tinted (`data-col-selected`); ← and → page the window while the grid has the
focus, the ring where it is, never moving it between cells (R4). Its Library
in the frame's view lists rows at touch size, no drag there
(`sheet/frame/phone-library.tsx`): a tap on an author's card sets it on the
selected row or band — a card that lands on a band, on the band of the line the
ring is on — through the drop's own plan, its row marked `current` while the
target holds it; a tap on a template is its ⏎; a tap on a column closes the view
and pages to it, its eye still hiding it (R7). The showcase's
`sheet-pager.spec.ts` holds them.

### Schematic windows, drafts and the narrow layout

A kind read by area (#1393) is read through its window (`schematic/area.ts`):
the viewport the canvas writes to a store of its own, padded by the largest
card's half, planned by e3-ui's `schematicWindowPlan` — the area index the
rail's exact choices lead, else the one led by none, the rest asked in one
`within` — every cell not yet found in one request, and past 5,000 rows in
view the index's density raster (`schematicRaster`). `made-rows.ts` makes a
window's rows a budget a read, a frame drawing between, and keeps at most
`MAX_MADE_ROWS`. The Backlog pages the index's unplaced clause
(`backlog-pages.ts`) and the Index reads a zone's items by its box
(`index-area.ts`), each with the drafts laid over what it reads as the canvas
draws them: a drafted row with no position listed wherever the window is, told
by the row its session began from (`DraftedRow.began`), and a row a draft
moves under the zone it now stands in (`index-tree.ts`' `indexSearchHolds`).
The drawing's counts read the kind by its source's indexes (`area-counts.ts`:
`countWhere` less the unplaced clause's count, no row read), its drafts laid
over them (`counts.ts`' `draftedAreaCounts`), and name what no read can count,
never a number. Issues checks what the drawing holds — the window's rows and
the drafts drawn — and every unsaved change it leaves out, each drafted row
waiting in its session made as its kind draws it, for Issues alone
(`drafted.ts`' `waitingDrafts`): never by a read of the kind's other rows, nor
by drawing what the narrowing hides. An issue of a draft the narrowing hides
says so on a line of its own, as the rail words the choices that hide it —
`hidden by Owner: Northwind Media — picking it clears that filter` — asked of
e3 through its kind's source (the shared hidden pick, every kind's read by the
frame's `HideSources`); Go to issue is the frame's hidden pick, as Find's is,
going to the draft by the canvas's `look` at where it stands and landing by
its `select` — which takes an item, a zone, a link or a net — once the
narrowing the pick leaves draws it as itself. Issues says
which kinds' rows out of view it checks only as the view reaches them (ruled 27
Oct 2026, "Checked in view, said so"). `fit` flies to the box the
narrowing's rows stand in, from the area index's counts (`area.ts`' `fitBox`,
through `recordSliceBounds`), never to what the window draws. Never read the
record whole for any of them, and keep the record slice's bounds on landed
searches.

Every gesture writes through `editing.ts`' sessions, one a record, by original
key, and `drafted.ts` draws the drafts over the stored rows: a drafted row no
window holds draws where its draft places it — while the narrowing holds the
row its session began from, asked in one `within` a kind
(`drafts-narrowing.ts`): hidden, one it leaves out waits in its session;
dimmed, it draws as context — so Find's pick flies to it there; a row Find
finds that nothing draws is flown to where its record stands, and selected
once it draws. A selected row the window leaves stays selected
(`selected-rows.ts`): kept as the window held it, read again by its key once
the revision moves, and let go of only as a read proves it gone — its record
holds none of it, it has no position, its narrowing leaves it out — as its
drafts delete or unplace it, or as a layer hides or locks it; `onSelect` hears
no camera move, and Details reads it by its key.

Below 480px of main (`useContainerBelow` on the canvas's element, committed
before paint, #1394) the canvas registers no drag: the tools in force drop
Move and Connect (the stored tool is kept), library cards don't drag, and the
drop cell and the link handles go. Details carries the gestures —
`inspector.tsx`'s `ConnectTo` and the Backlog card's `UnplacedView`, its
Place — through the same edits, each held to the host's veto (`edits.ts`'
`connectVeto`, a verdict kept per pair). On a phone the View bundles the
tools, the zoom, Fit and the steps; the steps join it as a selection appears,
folded even while Find's query holds the View (the shared toolbar's held
bundles keep a joining member at the bundle's form). Test the narrow flow in
a real browser at 390 and 360px and in a 294px parent — tap, Connect to…,
Place, Find, Save and a remount — with Save reachable while a rack is
selected (`schematic-phone.spec.ts`, `schematic-records.spec.ts`).

### Frame, editing and narrow content

Let BuilderFrame own pane placement, rails, responsive overlays and focus.
Supply its named regions; keep main's scrolling inside main. Compose one
folding Toolbar using shared item ranks and menus, with history folding last.
Below the ladder the shared toolbar's floor (`FLOOR_RANK`, hand retest, 27 Oct
2026) takes the rail to its filter icon alone, without its caret, and then — in
the Roster and the Allocation, whose View bundles the period's controls on a
phone — the Elara eye into that View, as its entry beside the issues
(east-ui-components' `OptimiseEntry`, the eye's step and the View's step that
lists it one bundle at `OPTIMISE_RANK`; ruled 27 Oct 2026, "Into the View
menu"): the eye never leaves the toolbar, and the history and Save never leave
the row at a phone's width. The Calendar's, the Plan's and the Sheet's rows
hold the eye at every width and give it no rung. An item of a builder's own
that can give more there gives it as a rung of the floor, as the query
builder's Run does, its icon alone (`toolbar-fit.spec.ts` holds every builder
to it, and the eye's entry to a run and its Stop).
A row with nothing left to fold bundles host controls into the shared key
search's compact popover, one move, as the Flowchart's orientation and the
Sheet's views do (#1345); a control there that moves the focus away closes it.
The Plan bundles its fold toggle, its
resolution and its overlaps chip into the date navigator's View, one move
(#1344): a phone's row holds the rail's icon, the search's where it pages a
source of the rail, the View and the history item.
Use the established 44px row and coarse-pointer targets. Range/date and count
readouts share one baseline; do not introduce a stacked two-line toolbar label.

All edit routes—pointer, keyboard, explicit mobile actions and inspector—must
reach the same commands and shared sessions, and refuse alike: while a run of
the app's optimiser is out (#1409, R2), or what the builder shows stands in,
retained (#1398, CL8), no route writes. The Plan's frame and inspector ask its
chrome's `writable` (no run out, nothing retained) beside each kind's
`available` — its Delete key as much as the inspector's form, its kind's own
inspector's `update`, Duplicate, Delete and bulk edit — as the Sheet's ask its
`canEdit` beside its session's `available`. Reuse the shared Save label,
banners, validation, conflict and unknown-outcome retry behavior. Each builder
hands its payload's `autosave` — where its author begins the Autosave switch
(ruled 11 Nov 2026) — to its session: `useScheduleEditing` takes it and will
not compile without it, the Sheet's and the Record's frames give it through
their `SheetHost`, and the query builder, whose every Save is a person's, has
none. Keep domain
actions such as Publish separate from Save, following Studio/Query. Use shared
anchored forms/popovers; follow the library's prohibition on modal dialogs.

A field a refusal names says why under it (ruled 13 Nov 2026). An entry's
panel shows its refusals holding Save in a banner over its form, and each
field one names is ringed there with the app's words for it under it — the
shared form's `issues`, given as `shared/schedule/refusals.ts`' `refusedFields`
makes them from the entry's issues: the Roster's duties, the Allocation's bookings
and reservations (the quantity too, which its Booking section draws), the
Calendar's events, in whichever of their two forms draws the field, and the
Plan's — a field one of its roles reads saying them under its fact, where the
Plan draws it. So going to a refusal lands the keyboard beside its reason
whatever the panel has room to show above it: a duty with a rule's warning
between its banner and its fields had the banner cut off at the panel's top
(the showcase's `roster-inspector.spec.ts`). The Schematic's and the
Flowchart's Details show no banner — their refusals are listed in Issues — so
there the field is the one place Details says why: each record's side of a row
is handed what its session refuses of the row (`refusals.ts`' `entryRefusals`),
an item's centre's under its position's coordinate; and a Flowchart row still
waiting for its key says so under its key's field, which its session's refusal
names (a key of several parts in its first part's help line, once; the
Schematic's key field in its help line, its refusal naming no field). The
Record's Details lists a row's issues over its form (IN3), and each field one
names says the issue's words under it (`sheet/frame/inspector.tsx`'
`issuesByField`). The Sheet's own Details washes no field: its issues stand
over its form alone. A bound a number breaks is said once everywhere, in its
help line: the form drops an issue that only repeats it.

The Sheet's and the Record's Details draw their head
(`sheet/frame/details-head.tsx`) as east-ui-components' `PinnedBand`
(`./internal`): a band 36px tall holding the eyebrow (one line, cut at a whole
word with "…" — east-ui-components' `WordsLine`), the marks (a draft's chip,
the lock, a band's line count) — on the band, which keeps their row at its own
height, so the first edit's chip moves nothing under it (#1584;
`sheet/frame/sheet-frame-inspector.dom.test.tsx`) — and, in the Record
(`record/inspector.tsx`), the steps to the row before and after at the band's
end; then the title under the band (the inspector's shared `headTitle`), DM
Sans 18/600 on a 24 line, 12 under it, and the rule: 73px in all (the
designer's Details steps card, 8 Dec 2026). The
steps — `Row before` and `Row after`, as the eyebrow names the row, whatever
the Record calls its rows — are the shared small ghost icon button
(24px, chevrons 14), 4px apart, none in a phone's drawer, whose head has no
band; a step moves the ring a row as ↑ and ↓ do and keeps the keyboard on the
step pressed as the next row's Details are drawn (a hand test, 8 Dec 2026;
`record/details-steps.dom.test.tsx`), and one is off where no row stands that
way — `aria-disabled`, never `disabled`, in `--ink-5` with no hover — so a
step onto the first or the last row keeps the keyboard on the step that has
just gone off. While the band has scrolled wholly out of the pane's body, it
pins at the body's top as a compact bar — the title after the eyebrow
(DM Sans 15/700, cut at a whole word), the steps where they stood — and stands
in its place again as soon as any of it is in view: a step from the bar keeps
the body's scroll where it stood and the keyboard on the step, and a field the
keyboard reaches stops clear of the bar (in a browser, the showcase's
`record-inspector-whole.spec.ts` holds the head's geometry and the pinned bar,
and `sheet-frame.spec.ts` the Sheet's head). The Record's `end` pane is given
`whole: true` (`record/index.tsx`), so its inspector may be taken to the
frame's whole body, its form then on the shared grid (east-ui-components'
CLAUDE.md › Builder frame and Field form). While it is, the grid's held
columns stand as they last stood: `SheetGrid`, in main, hears
`FrameMainCovered` and tells `SheetProvider`, outside the frame
(`sheet/index.tsx`), and the holds are read at the width the grid was last
measured at while not covered (`sheet/use-decode.ts`' `seenPx`, taken in
`sheet/use-scroll.tsx`'s measure), so none waits for the width main is
squeezed to under the cover; a grid first drawn under it holds nothing and
says nothing waits until it is seen (`record/held.dom.test.tsx`'s last test;
in a browser, `record-inspector-whole.spec.ts`). A set field the row writes, its
column drawn, is edited in Details as tags — the phone's tags editor's, each
change its cell as the set's grammar makes it (`sheet/link/tags.ts`), one
step of the history — the Record's and the Sheet's alike (a hand test, ruled
8 Dec 2026, over SB48; `record/set-cell.dom.test.tsx`). A link field, and a
set field folded away or hidden, keeps Edit in sheet (SB48,
`sheet/frame/inspector.tsx`), which steps a pane taken to the whole body back
to its width first (east-ui-components' `DockWhole`), then puts the ring on
the field's cell — a folded one's stand-in — with the keyboard on the grid
(`record/fold.dom.test.tsx`). In the Record's select column
(`record/ticks.ts`), a box pressed that ticks its row puts the ring on it, at
the ring's column, so the ring, the row's look and Details name one row
(as a hand test ruled it on 8 Dec 2026: before,
ticking never moved the ring); a box that unticks its row, and the header's box,
leave the ring where it is. The ring is placed as a press places it —
nothing scrolled — through `SheetEntries.ring` (`sheet/parts.ts`), a
`select.set` with `scroll: false`.

The Record's button cell (east-workspace#1915, B4; `record/cells.tsx`) draws
one control: the shared ghost button at `xs`, its icon, its label or both, or
the ghost icon button alone, named by `buttonName` (the label and the row's
name, `Open Press 2`) with its label its title. It is the cell's
`data-step-value`, so the shared press and ⏎ press it, and `tabIndex={-1}`,
never a tab stop: the grid is one. Off, it is `aria-disabled`, never
`disabled`, which would take the press away, its title the app's reason. A row
its `when` leaves without one, or one added and never saved, draws an empty
cell — no element and no dash. The strip (`record/strip.tsx`) says the
control's label and the row's name (`buttonStripLabel`), then the app's `tip`
and the Enter key with `buttonStripKeys`' words; off, the reason and no key;
with none, its column alone. A paste passes its cells by and counts them
(`· 1 button cell skipped`), and a fill passes them by and says so even where
it has nothing to change (`sheet/model.ts`' `controlCellOf`: a cell holding a
control, the action's or the button's, the button's no value of its own); a
copy carries an empty field. The shared ghost button and ghost icon button
recipes are composed with the `record` recipe's `press` slot once for the
grid (`record/index.tsx`, `RecordPressStyles`), never a cell at a time.
`record/button-cell.dom.test.tsx` holds it on e3 — each press, ⏎, the strip,
the edits it takes none of, held at the right, read only and a phone's tap —
the machine's cases are in `sheet/sheet-click.test.ts`, and in a browser the
showcase's `record-button.spec.ts`.

The Plan's, the Calendar's, the Roster's, the Allocation's, the Flowchart's
and the Schematic's inspector heads keep their own look at rest and pin a bar
in the band's place (east-ui-components' `PinnedBar`, 8 Dec 2026): while
the head has scrolled wholly out of the pane's body, the same compact bar
stands at the body's top — the head's eyebrow and its title — and is gone as
soon as any of the head is in view; none in a phone's drawer. Only the
Sheet's and the Record's Details draw their head on the band.
`ScheduleInspectorHead` (`shared/schedule/inspector-head.tsx`: the Plan's
event and link, the Calendar's event, the Roster's, the Allocation's and the
Schematic's views) draws `PinnedBar` after itself with its kind's name and its
title; and each head a view draws itself draws one right after it — the
Plan's several events, several links and a row (`plan/frame/inspector.tsx`),
the Flowchart's `Head`, its several and the flowchart's own
(`flowchart/inspector.tsx`), the Schematic's several and the drawing
(`schematic/inspector.tsx`), the Allocation's drop list
(`allocation/panel-inspector.tsx`) and the Calendar's several
(`calendar/inspector.tsx`). A head that is a summary alone gives it as the
bar's title with no lead (`2 events selected`); a head with an eyebrow and no
name gives the eyebrow as the title. A new view's head does the same: its bar
right after it, a direct child of the view's root, never inside a wrapper, so
the root grows with what it holds and the bar pins down the whole of it. The
showcase's `inspector-pinned-bar.spec.ts` reads it in a browser on one example
of each builder — each body scrolled to within the head, to the first whole
pixel past it, to its end and back — and none in a phone's drawer.

Every builder's Details keeps the keyboard (`shared/focus-home.ts`'
`useFocusHome`: the Schematic's, the Flowchart's, the Plan's, the Calendar's,
the Roster's and the Allocation's). A control whose view goes with it —
Delete, Unplace, Duplicate, Return to backlog, Remove, Accept proposal, Back
to Requests, Unlink — leaves the focus on the heading of the view drawn in its
place: the shared inspector head's `home`, or the view itself where it has no
head (`FOCUS_HOME_PROPS`: the Plan's Nothing selected, the Calendar's empty
state), focusable by script, out of the tab order, ringed by the inspector
recipe's inset focus ring. A focus that left the region, or a press outside
it, is let be, and the Plan's Delete hands the keyboard to the canvas's row.
The region is a component that mounts with its element, the hook's effect
running at mount. A builder's test presses each such control and asserts where
the focus lands, never the page's body. A narrow Calendar's agenda keeps the
keyboard the same way for its cards' own actions (`calendar/agenda-focus.ts`):
Delete, Return to backlog, or a Move from the popover a card opened to another
of its days, lands on the head of the card drawn in its place — the same
event's — else of the card after it, else before it, else on the Calendar's
main; a focus in a popover a card's control opened is the agenda's still.
The Calendar's, the Roster's and the Allocation's boards are the keyboard's
surface and its anchor, never a tab stop (their main's `tabIndex={-1}`, and
the frame's root through `rootProps`): a click on a part of a builder that
holds nothing focusable puts the keyboard in it, where `[` and `]` step its
period, and Delete on what the keyboard is on — an event, a duty or a
proposal, a booking — hands it to the board as it goes, never the page's body,
where the Undo that brings it back goes unheard (retest C4).

A builder's Elara eye waits on nothing the page reads (east-workspace#1622,
rule 6): a run's request carries the period in view, the run's number and the
rail's narrowing, and no row, and the call carries each session's pending Save
as a draft of its record — the function reads what it needs on e3, with the
drafts laid over. So the Plan's eye is on over a kind read a cell at a time
and over one past the cap of events in the window, as over any other. The
answer is a patch of each record the builder edits, and every builder lands
it through the same parts (`shared/func/`): `use-optimise.ts` runs the call,
reads each record the function lists in `drafts` again before the answer
lands, and takes a `conflict` down the refused Save's path;
`optimise-sessions.ts` reads a builder's sessions by their records' names;
`optimise-diff.ts` lands a patch key by key on the rows the page holds, over
e3-ui's `optimiseChangesFor`; and `optimise-rows.ts` reads, by their keys,
the rows an answer touches that the page does not hold — each record's in
one read, never a key search a row. Each builder's own `optimise.ts` makes
its request, says what a change is on its surface and what it refuses: a row
the viewer may not change, one whose own edit is not finished, and one
outside the period the run was asked of. What each changed row was before
the run — its provenance's `Was …`, and on the Plan whether the backlog
moved — is read from the row the answer landed on.

A builder's fit is asked the same way (east-workspace#1624): the Roster's Find
fix and the Allocation's board send the question and the page's scope
(`optimise-slice.ts`' `fitScope`: each rail source's scope, never the viewer's
choices), and no row, and the call carries each session's pending Save as a
draft — the sessions an optimiser's run asks (`optimise-sessions.ts`).
`use-fit.ts` keeps each answer by its question, the plan it was asked of and
the context — what the page reads, and the sessions' drafts by identity
(`ScheduleEditing.drafts`) — so a draft, another page's save and a change of
what the page reads each ask again, and a choice on the rail asks nothing. A
plan a builder derives from its drafts — the Allocation's day without a
reservation, with a probe reservation, with a removed booking back on it — goes as
one more draft of the record, laid after the pending Save: its change from the
drafts, made by `patch-draft.ts` as a draft of the session's patch door
(e3-ui's `SCHEDULE_PATCH_DOOR`), so a derived booking holds the row the record
would, its roles written into it. A question waits while a session cannot hand
its edits over; a record that refuses them fails the fit in its words; and a
call that ends `conflict` takes the optimiser's path — `conflict.ts`, the one
copy both call. A subject an answer names no verdict for has none: the People
tab does not list it, a drop on it is refused, and a Chooser leaves it out.

BuilderFrame collapsing its panes does not supply the main area's mobile UX.
Define narrow content using the available **main-panel width**, as Plan does;
test a narrow container inside a wide viewport. For Calendar's agreed narrow
contract, main below 480px becomes agenda cards with explicit actions and no
drag targets/handles. Specify the equivalent domain actions for other builders.
Resize without resetting the active view, filters, selection or drafts. Keep
essential actions accessible without hover and retain shared touch targets.

### Styling must agree in the browser

Put static appearance in slot recipes and select states with attributes.
Inline values are for computed geometry only, written through `style` (or a
CSS variable set there), never a Chakra style prop, which mints a CSS class
for each value that the page never removes (east-ui-components' CLAUDE.md ›
Visual style, #1440); the lint rule `east-ui/inline-places` refuses a style
prop given a number worked out as the component renders. And
`east-ui/recipe-styles` refuses every other style written on an element here:
a Chakra style prop (`gap`, `color`, a condition such as `_hover`), or a `css`
object written in place. It goes in the component's slot recipe
(east-ui-components' `src/theme/slot-recipes/`), a new slot where none fits,
and is read as `css={styles.slot}`. A Chakra part that sets a style prop of its
own (`HStack`'s gap) keeps it over a `css` it is given, so such a box is a
`Box` with its slot. The files written before the recipes each hold a ceiling
in `eslint.config.js` (`RECIPE_STYLE_CEILINGS`) that only goes down
([`EAST_UI_DESIGN_GATE.md`](../../../../docs/conventions/EAST_UI_DESIGN_GATE.md)
› What lint refuses). Reuse the app's named text styles
and existing recipe parts for toolbar, column headings, axis labels, rows,
cards, inspector, library and footer. Verify every role: font family, size,
weight, line height, tracking, case and tabular numerals. Merely loading the
same font family does not establish parity with Plan.

Use existing icons and the shared sizing helper where Font Awesome's stylesheet
would otherwise override recipe dimensions. An icon is one of Font Awesome's
solid set (`@fortawesome/free-solid-svg-icons`): lint refuses its other styles
and every other icon set (east-ui-components' `eslint/icon-set.js`). Check the actual SVG dimensions
and baseline, not just the requested CSS. Reuse selected/draft/warning/focus
treatments and test combinations. Decorative grips are quiet until hover or
keyboard focus, following Plan and Library. A drag preview and its caption must
remain readable even when the source event is a very short timeline bar.

What scrolls under a sticky column or head passes under it. A plot or grid that
a scroll takes under sticky parts is a stacking context of its own (`isolation:
isolate` in its slot), so what it raises over itself — the shared now line
(z 7), a drop's ghost, a dragged event — never paints over a resource's name,
an hour or a head; and nothing it draws reaches past its edge onto a sticky
part beside it, so the time grid's today dot sits wholly inside its day column
(ruled 20 Oct). A part raised above the board's other layers (a selected
Allocation card over the links) stays under the sticky heads' z. The
Allocation's resource rows and lane pane, and the Calendar's day columns,
month and timeline rows, are held to it by paint-order checks
(`elementFromPoint`, the probed layer taking the pointer) in the responsive
suite.

### Tests run on e3 itself

A renderer test that reads, pages, saves or calls does so on e3 itself, never
a stand-in that answers at once and says what the test wrote (#1375). Each test
file starts e3-web in its own process (`src/e3-web.test-utils.ts`). It deploys
the package of the e3-ui example modules the file names, made by e3-ui's
examples' package step (`@elaraai/e3-ui/examples-package`, as the showcase's
packages are, one a showcase area), and each test gets a workspace copied
from it.
`src/e3-web-mount.test-utils.tsx` mounts an example as the showcase does:
`E3Provider` over the test's workspace, `ReactiveDatasetProvider`, and the
example's reads loaded first and polled while it shows.

- **Counting.** What a test counts it reads from the request log (`h.requests`), and what e3 answered from a tap of its answers (`h.e3.answers`).
- **Faults.** A held or failed request is a fault at the harness's fetch (`h.e3.hold`, `h.e3.fail`): e3's own failure, `network`, `lost` (committed, its answer never arriving) or `untagged` (its answer's tags dropped). An answer slow on its way back is `h.e3.holdAnswers`, and a unit e3 runs, held before it starts, `h.e3.holdUnits`. A browser's cache is `h.e3.browserCache()`: from then each answer e3 marks to keep for good (`Cache-Control: immutable`, a read pinned to a state) is kept, and a later request for it answered from there — e3 never asked, so it refuses nothing.
- **Another session.** Another session's change is a real commit through the record's patch door (`h.patch`), a write (`h.write`) or a run (`h.run`); a Save it overtakes is `h.race`, one it follows before the page reads again `h.followed`, and one whose answer comes only after the page has heard of it `h.late`. `h.poll` is the page's next poll of the workspace's status, now. A workspace deployed and not run is the node harness's `h.unrun`.
- **Waiting.** `settle()` waits until no request is in flight and React has flushed. It waits on real time, so a test's fake clock stands still meanwhile. e3's client retries a lost answer under the same idempotency key, and a backoff between its tries is a timer `settle()` cannot see, so a test waits for what the user sees then.
- **Mounting.** `h.mount` settles once what the example reads has loaded, it has rendered and a first poll has told it e3's status, so the run that status brings lands before the test begins. It takes a counted `program`, a `view` the test renders itself under the example's reads, a `wrap` around the page (a locale), a `host` inside e3's providers (calls or plan options of its own) and a `token`. `h.install` installs the runtimes alone, for a program or a hook outside a mount, and `E3Surface` renders a component of the test's own over the file's e3. A builder's fit is asked through `fitCalls` (`shared/func/fit-calls.test-utils.ts`), and a Plan canvas's rail is bound through `bindRail` (`plan/rail.test-utils.ts`).

A runtime spec under `node --test` (`test/*.spec.ts`) takes the same e3
through `test/fixtures/e3.ts`: `e3Spec(modules)` deploys the modules once for
the file and gives each test a workspace of its own. A runtime reads e3
through its default API over the harness's fetch (`h.cache`, `h.bindRecord`),
and an e3-ui East function — a tag's payload, a Schedule kind — compiles
against the platform its UI task's preview gives it (`h.platform`): its
manifest derived, what it reads whole loaded and polled, each runtime scoped
to the manifest. A read answers `none` until what it waits on lands:
`h.ready` reads it until it does, and `h.inFlight` until a hold holds what it
waits on. e3-ui's own specs keep what reads no e3 — a payload's build, a
refusal, a type — compiled against a platform whose every handle refuses
(e3-ui's `test/refusing-platform.ts`).

A jsdom test runs under `vitest.setup.ts`, which gives bytes one realm, as a
browser page has, and refuses the global `fetch`: a test whose request does
not go through the harness's fails, naming it (`test/fetch-guard.spec.ts`).
The package's lint refuses a stand-in in a test or a test's helper — the
in-memory record and function APIs, a mock of e3's client, a stub of the
global fetch — naming the harness (`test/stand-in-lint.spec.ts`).
e3-ui-components declares no e3 SDK. A definition a test
needs, such as a patch door another session writes through or a checked door
that refuses, goes into the e3-ui example module it belongs to.

### Required evidence before reporting completion

- Run examples through the actual e3-ui dispatcher and e3-web bindings. Check
  platform registration/package entry behavior; a renderer-only fixture can
  hide missing runtime registration.
- Test Slice externally and through its toolbar: same narrowing, date window,
  index/page requests, stable keys, truthful counts and drafts that still Save.
  Confirm that a paged example does not read the complete event record.
- Test meaningful editing paths, failed/refused writes, unknown outcomes,
  read-only behavior and Save/remount persistence through the existing harnesses.
- Run the shared check of a Save whose reads come back late
  (`shared/save-held.test-utils.ts`' `savedThroughReload`) in the builder's
  own tests: its reads of the record it saves held at the harness's fetch and
  let go one at a time, what it draws of the edit read at every change of the
  page — from the press of Save until every read has landed, never as it stood
  before. Every builder runs it: the Roster, the Allocation, the Flowchart, the
  Sheet, the Record, Studio's page builder and the Query builder in a
  `save-held.dom.test.tsx` of their own, the Schematic, the Calendar and the
  Plan beside their other held-reload tests. A host whose rows
  are read apart from a Save's confirmation keeps what the Save landed on
  screen by east-ui-components' one rule (`readBeforeSave`, or `standingBeforeSave`
  where it knows of its rows only that they stand from before — the Sheet's
  pages, the Plan's windows), never one of its own. Its second check, `editedThroughReload`, holds a Save to never stopping
  the editing: while those reads are held — the builder's rows standing in
  from before the Save — a gesture on a row the Save did not hold is taken and
  drawn at once, stays drawn as the reads land one at a time, and is the next
  Save's to send. A gesture of more than one act of its person's — a row
  picked, then a button of its form pressed — is given as its steps, each an
  act of its own, the page settling between them: what one act leaves the page
  to draw a moment later is drawn only once the act is over. The Roster, the
  Allocation, the Schematic — its racks read by area and read whole — the
  Flowchart, the Calendar and the Plan, each for events read by their cells
  and for events read over the window, the Sheet and the Record, each over a
  record read a window at a time, and Studio's page builder and the Query
  builder, each in a library's frame and over its record read whole, run it.
- Use responsive browser checks at 1440/1024/768/390/360, the light theme (dark too where a check holds a colour),
  narrow parent containers and state-preserving resize. Exercise explicit
  narrow actions, folded toolbar access and real drag previews. Verify computed
  CSS, element geometry, overflow and accessibility, and screenshot each state
  and width and read the screenshots: a spec holds only what someone measured.
- Run affected shared-component regressions when extracting or changing shared
  behavior. Keep all component definitions inline in their examples as required
  by the [authoring guide](../e3-ui/CLAUDE.md#examples-show-the-complete-component-definition-inline).
- Rebuild the real showcase after its dependencies; verify the served build,
  working examples and displayed source. e3-web needs a secure context, so use
  HTTPS for a remote preview. Notify the user only after that build is served.

### Links that are drag grips, and lines that follow the pointer

The links' look is one look on two surfaces (#1403): its measures — the
casing, the round corner, the head, the hit reach, the caption's knockout and
the lit link's ring — are `src/shared/links/look.ts`'s, which the SVG layer
draws with, and the Canvas2D painter beside it (`canvas.ts`) draws the same
look for a host whose links are painted: the Schematic's links and nets, their
ends on their items' edges, in the colours and the caption's font its theme
probe reads from the theme's `linkRibbons` part, as the Plan's are drawn in.
The routes stay each host's own.

The shared links layer (`src/shared/links/layer.tsx`) draws only what a host
opts into beyond Plan's links, and Plan opts into none of it: a `grip`, the
host's component drawn in each link's line and in each caption that takes the
pointer, spreading the host's drag handle on them (the shared drag engine
takes an SVG element as a draggable); `lights={false}`, nothing lit while a drag
is under way; and a link drag's `preview`, its `was` line and the new line. The
preview follows the pointer past the bounds' clip: the host's box cuts it, and it
draws over the captions. The Allocation's Timeline uses them all (#1328,
`panels-over.tsx`): every link of the day is numbered once (`panel-links.ts`), so
the grip a drag starts on outlives what the drag draws. The line that follows the
pointer is the only part drawn again as the pointer moves, its point read from the
page's pointer moves while a button is held, so a keyboard's drag draws no new
line. Where a drag rests is the board's `DragRestStore` (`drag.ts`), which each
drop target sets as the drag rests on it and lets go through the engine's
`onLeave` as the drag leaves it; the marks on the cards and on the runs' labels
(A29) read it outside React's renders. A new drop target of the board's, such as a
fit in the inspector's drop list (A26, A34), is a `PanelTarget` of
`panels-drag.ts`, as a resource row is.

### A part's own pointers

A gesture belongs to the pointer that pressed, whoever draws it (ruled 12 Nov
2026, after a phone's canvas was left zooming under one finger). The shared
drag layer's sensor holds its drags to that (`east-ui-components`'
`dnd/sensor.ts`). A part that takes pointers of its own, off the layer, takes
them through the shared pointer core (`east-ui-components/src/pointer/`,
`./internal`; that package's CLAUDE.md › A part's own pointers) — never
pointer handlers or window listeners of its own, and never an owner, a finger
count or a "pressed" flag kept in the component:

- **A surface** — one element that takes every press on it — spreads
  `useSurfaceGestures`' handlers on that element and says what its gestures
  do: what a press begins, what its drag draws, what its release lands, and
  what letting go puts back (`drop`: a new state a press begins is put back
  there). The Schematic's canvas (`schematic/canvas/use-gestures.ts`), its
  minimap inside it (`contained`), the Calendar's lanes, where a new event is
  drawn (`calendar/views.tsx`' `DropLane`), and the narrow Plan's list, whose
  two fingers pan the window (`plan/narrow/pan.ts`' `twoFingerPan`): it takes
  fingers alone and captures none (`capture: false`), so a card's tap stays
  the card's and one finger's scroll the page's.
- **A drag begun on one of many elements** — the Flowchart's carried state
  and its transition drawn out of a handle, the Matrix's slice resize — hands
  its press to `followPointer`, which follows that pointer at the window. One
  is in flight at a time: a new press lets go of one still held, landing
  nothing, as its part going does (the Flowchart's `followDrag`).

Either way the rule is the core's, in one tested place:

- the pressing pointer's moves alone drive the gesture, and another finger's
  lift neither ends it nor lands it;
- it ends once — released by its own pointer, or let go of, landing nothing:
  a second finger put down on its surface, a new press, its pointer taken
  back by the browser (`pointercancel`: a system gesture, a scroll of its
  own) or its capture lost, a mouse moved with its button no longer held, the
  window losing the page, when no release may ever be heard — and it hears
  nothing after, so no later pointer moves what it was dragging;
- a finger is held only while it is down: gone as it lifts, is taken back or
  loses its capture, and one whose end is never heard let go of as the page's
  next first finger lands or the window loses the page — a finger remembered
  past its end makes every later one the second finger of a pinch that never
  ends. Two fingers pinch, and the Schematic's canvas keeps the drawing under
  them (`schematic/canvas/CLAUDE.md`, invariants 33 and 34).

The Sheet's press is the one gesture built on mouse events — it becomes its
range drag, each cell hearing the pointer enter it, a row's click
(east-workspace#1727), or the step of a cell that steps in place, pressed on its
value (`data-step-value`, east-workspace#1915: beside it a press only selects,
the fill handle on the cell, and in a phone's frame, which draws none, the whole
cell is its value), each released where it was pressed — and holds itself to
the same end: its button lifted, a move with the button no longer held, or the
window losing the page (`sheet/use-input.ts`). A click's release is judged by
the box of the cell or the row's number pressed, as the press found it, never
by the element under the pointer: before the button lifts a press may draw
over its cell — Details over a scrim where the frame has no room to pin them,
a phone's bottom editor, a sticky line's row in its copy's place, the row
drawn again under the key its committed edit gave it — and the release lands
on that. A press on a cell's control (east-workspace#1915: a Record's button,
the control its cell's `data-step-value`) moves the ring as any press does and
is held until its release on its cell, which presses the control where it is
on and does nothing where it is off — dragged into another cell or let go
elsewhere, nothing — and is never a click on its row; ⏎ with the ring on its
cell presses it the same, and a press beside the control is any press on its
cell. The machine asks its context's `controlAt` as the press lands and again
as it is released (`sheet-state.ts`), answered by the cell's kind in
`sheet/steps.ts` (`controlOf`: none on a row added and never saved), and a
press is the effect `emit.press`, which calls the column's press with the id
the row stands under now, in a microtask as a row's click is, drafting nothing
(`sheet/use-effects.ts`, `steps.ts`' `pressOf`).

A test of a part's gesture fires what a second pointer and a lost one would:
a move and a release under another `pointerId` mid-gesture, a second finger's
press, a `pointerCancel`, a lost capture, a mouse's move with no button held,
the window's `blur` — each proved to fail over the gesture as it stood; the
Sheet's press the two a mouse sends, its drag's and its click's alike
(`sheet/range-drag.dom.test.tsx`, `sheet/row-click.dom.test.tsx`). The
orders the events can arrive in are walked in the core's own tests
(`gestures.test.ts`, `touches.test.ts`), once, never again a component. A
phone's canvas is held in a browser too (`schematic-phone.spec.ts`: a touch
the system takes back, then one finger).

### Footer rails and drag previews are shared parts too

Use the same footer rail recipe as Plan, not just its text style. The shared
`builder-footer.ts` owns the panel background, top rule, 28px desktop rail,
spacing, status typography and the one loading line (#1398, CL3):
east-ui-components' `LoadingLine` in a slot of its own at the rail's trailing
end, on the builder's one reveal clock (`LoadingReveal` around its frame, read
where it shows with `useRevealed`, so its flips render the line and the
placeholders and never the frame: shown after 150 ms, held at least 300 ms; a
failure at once), its words the builder's — over a paged
source `pagedLoadingLine`, over a period `periodLoading` and
`periodLoadingLine` (`shared/loading.ts`), in the record's noun
(`recordSliceNoun`) and the builder's message table; the Plan's, paged or not,
also says a failed read of its event kinds' rows there, after its rows' own, in
the nouns of the kinds whose own events it could not read (else the rows'),
with Retry through `retryPeriod` — and nowhere else, never a "… unavailable"
chip (#1398). A rail carrying the line
never wraps and never cuts a word: each legend item is a unit of its fit
(`data-footer-unit`, `data-footer-cut` from `useFooterFit`), `FooterMore` ends
a cut legend, and the fit keeps the legend whole and in place as the line
comes and goes, the line in its full text, its short form or its dot alone.
An item the flex layout shrinks — the Sheet's message, which ellipsizes —
takes the rail's slack and is marked so (`data-footer-slack`): the fit weighs
it at no width, never at a width that moves with its own choice, which looped
it on a phone.
Pass it through BuilderFrame's footer region with `liveFooter`, so the line
and its Retry stay live under the cold-load cover; keep the footer visually
distinct from the body. Plan, Sheet, Roster, Calendar, Allocation and the
Schematic all consume this part. Browser tests must compare the actual rail and item styles
and check that the rail stays one line at narrow widths, no
word cut.

Use the shared move-preview component and `time/move-ghost.ts` recipe for event
dragging/resizing. The preview sizes to its content independently of the source
bar or edge handle. Test a short timeline event: its title must not wrap into
a few characters per line. Preserve the shared destination/refusal caption.
Every drop cell names itself (`DropCellOptions.name`) for what the drag layer
says to a screen reader, in the layer's words for a cell, as the builder shows
it — never its coordinate's keys, which the layer falls back to: the Roster's
(`roster/drag.ts`), the Calendar's lanes by their resource's name — the
Unassigned row's, or none in a view of no resources — and the time
(`calendar/views.tsx`' `DropLane`), and the Allocation's targets by their
lane and time, their resource, or their Table row's booking (`allocation/drag.ts`'
`name`).

### The app's own records: sessions per record

The Roster and the Allocation write the app's own records (#1365): the
Roster's duties, weeks and targets, the Allocation's bookings and days. Each record
is a session of its own under one history (`roster/editing.ts`,
`allocation/editing.ts`, over `shared/schedule/editing.ts`'
`useScheduleEditing`, as the Calendar's kinds are): a gesture that changes rows
of several records — accepting a proposal writes a duty and the week's
dismissal — is one step, Save sends each record's changes as its own request
through its patch door, and a conflict or refusal keeps that record's drafts
and leaves the others' commits standing. Unconfirmed writes keep the draft and
the same retry identity. Each draft is decoded once: a session keeps an
entry's version the same object until a gesture replaces it. Drafts of every
week or day stay in their sessions, so navigating, the rail and a remount
keep them, and Save includes them. The Schematic writes each of its kinds and
their details so (#1388), a whole row at a time through the kind's own
functions, a draft the rail narrows out waiting in its session. The period's
own reads of each record — its events' window, its own row, the Roster's
targets — are what a gesture's
original and a Save's confirmation read, each kept at the revision it was read
at (`shared/schedule/records.ts`' `keptAtRevision`, `heldInWindow`,
`periodRowRead`, and `periodRowsRead` over a span of periods — the Roster's
month, #1406); a row they do not hold is read by its key. A Save confirms
every row they hold in one pass (`EditHistoryPaged.held`), and reads only the
rest by key, a bounded batch at a time. A gesture begins from the row its
person is looking at (ruled 11 Nov 2026, east-ui-components'
`EditSession.startOf`): the session's own version of it, else what its last
Save left while the builder has yet to show that Save, else the row the
builder draws — which the frame says to the editing as it commits
(`useScheduleEditing`'s `standing`: the Roster's and the Allocation's through
`useRosterStanding` and `useAllocationStanding`, the Schematic's its windows'
rows and its Backlog's pages) — and only for a row the builder draws none of,
a read at the record's revision now. So while a record is read again — after
a Save, or after another session's write — no gesture on what the page shows
is refused for a read in flight. A row drawn may have been read at the
revision before; where another write changed the same part of it since, the
Save that sends it is refused, and the session carries its drafts over at its
own revision (east-ui-components' `EditSession.nameConflicts`), the part both
changed a conflict to choose.

**One rule for a read on its way** (`shared/view-read.ts`, ruled 11 Nov 2026).
What a board shows is its last complete read, made for a view: a period, under
the choices its rail holds. Asked for another period (`stepping`), it draws
none of the old one's rows; under other choices of the same period
(`filtering`), the last choices' rows stand in, retained — readable, focusable
and selectable, taking no gesture — until the new ones land; and read again as
it stands (`rereading`) — a Save of the page's own, another session's write —
it is live: a gesture is taken at once, from the row shown. A board is held
back only while what it shows is another view's, never for a read again of its
own; a reader gives its period and its choices as text and asks `viewState`,
and keeps no rule of its own. The Calendar's and the Plan's event kinds read
through one reader (`shared/schedule/cells.ts`), which says the state
(`ScheduleCellsRead.view`) and keeps a kind's rows standing through a read
again — a series index's cells, and, for a kind read a window at a time
through its source's interval index or a day index, the rows its window's read
holds (the kind's `stored` seam, #1599), kept at the revision they were read at
while its record, its narrowing and the range hold. Both builders draw such a
kind from those rows, so a draft made meanwhile draws at once, a gesture and an
inspector find its row among them (`held`), what a Save landed is laid over
rows read before it (`readBeforeSaves`), and a draft's redraw asks e3 nothing.
**A page of rows arrives with the entries its rows were made from** (ruled 11
Nov 2026: the rows carry them — one shared piece, under the Sheet, the Record
and the Plan's own rows). A builder that edits rows it reads a window at a
time takes them through east-ui's `CarriedRowSourceType`: each window is its
rows and the stored entries they were made from (`CarriedWindowType`), one
read, so the two are of one revision. Its driver keeps each window with its
entries in the shared store (`shared/windowed.ts`: a reader's `entries`,
`WindowStore.entryOf` — the window landed at a position, else the one standing
in for it), the Sheet's lens with each page it keeps, and hands the session
the entry of the row it shows (`useEditSession`'s `entryOf`, by the row's id
and position). A gesture on a row a builder shows then begins from that entry,
and a Save's entries are read back from the window that read holds them in
(`EditSource.page`'s `EditWindow`), never from an entry read on its own at
the revision the source reads at now, which is on its way while the windows
are read again. A row's stored type holds no entry: what the tab keeps of a
draft through a reload is the row alone.

An author's callbacks read the rows around the one they are for the same way
(`sheet/shown-drafts.ts`): a column's fill, its options, a custom parse, a
link's checks and the rows' readiness are each handed every shown row's draft —
the session's, else what a Save landed of it, else the entry its window
carried, lifted — so e3-ui's bridge reads the source for none of them. Read
there, a row whose window was being read again came back with every field no
column shows missing: a check misfired, and a fill proposed nothing, until the
pages landed.

The Plan draws its unsaved changes into its windows, so a window standing in
while it is read again is drawn as its source draws it now
(`WindowReader.standIn`, the source's `redraft` over what the window carried —
e3-ui's `deriveWindow`, which reads nothing): a change made meanwhile is drawn
at once, and what a Save landed is laid over the windows read before it
(`EditSession.landed`, let go as each window is read again, `standingBeforeSave`).
Over rows read lean beside their nested series index (#1438) a window carries
no entry — none of its rows is a row whole, and a gesture reads its row whole
by key — and a row's numbers are its cells', which their reader holds at the
record's revision: a change made while they are read again is taken at once
and drawn once they land (still to close: the reader keeping its cells
standing, with what a Save landed, so a new change draws over them at once).

**A source read another way** — its id the same, its page no longer equivalent
(#809): a value its author's block read moved, or the block was evaluated
again over a handle bound as a variable — is one rule every driver asks
(`shared/windowed.ts`' `sourceChange`): its rows are read again, and those
held stand in meanwhile, retained. A builder's tag binds its author's handles
once, as constants in its own block (e3-ui's `utils/held.ts`,
`recordSources(…).bind($)`), so a page evaluated again over the same data
reads nothing again.

**The three checks every builder that saves runs**
(`shared/save-held.test-utils.ts`): `savedThroughReload`, `editedThroughReload`
and `redrawnThroughReload` — the second with every builder mounted handed its
payload again at every step, decoded anew with nothing in it changed
(`e3-web-mount.test-utils.tsx`' `evaluateAgain`, in a file that calls
`evaluatesAgain()` beside its harness), as a page evaluated again hands it one
whenever a value in it moves. The Allocation, the Roster, the Flowchart, the
Sheet — over its pages and under its lens — the Record, the Calendar and the
Plan — its events read over the window, read by their cells, and its own paged
rows — the Schematic, by area and whole, Studio's page builder
(`studio/save-held.dom.test.tsx`) and the Query builder
(`query/save-held.dom.test.tsx`), each in a library's frame and over its record
read whole, run all three. The Plan's rows
read lean run the first, and hold a change made meanwhile to being taken and
saved (`plan/frame/plan-nested-save-held.dom.test.tsx`).

**The checks of a row another session removes or changes under a draft**
(`shared/remote-rows.test-utils.ts`): `removedOnBothSides`, `removedThere` and
`removedHere` hold the builder's own reads at the harness's fetch, commit the
other session's write, let the reads go one at a time and read what the
builder draws of the row at every change of the page — a row removed on both
sides never drawn again, a row changed here and removed there standing as
drafted, a row removed here and changed there staying off — then the choice,
each way; and `addedOnBothSides`, a row added here under a key the builder
made that another session saves its own row under: the one added here goes on
under another key, both drawn, nothing to choose, and Save keeps both.
A conflict's card names its row as the builder names it, never by
its key, whether the builder draws the row or the draft removed it: a row off
the rows drawn is named from what the session holds of it — the Sheet's
`rowWhere`, from its `originals`; a board's event from the row its record
held when last read, read as its kind reads a row with no draft in place
(`shared/schedule/editing.ts`' `heldEvent`, which `scheduleIssueName` falls
back to). Every builder that saves runs the three removals: the Record
(`record/remote-edits.dom.test.tsx`), the Calendar
(`calendar/remote-rows.dom.test.tsx`), the Sheet, over a record read a
window at a time (`sheet/remote-rows.dom.test.tsx`), the Plan
(`plan/frame/plan-remote-rows.dom.test.tsx`, with the row added on both
sides), the Allocation over its bookings (`allocation/remote-rows.dom.test.tsx`:
its board reads a booking it draws back from its day's own pages, so no read is
held apart), the Roster over its duties (`roster/remote-rows.dom.test.tsx`),
the Flowchart over its states (`flowchart/remote-rows.dom.test.tsx`) and the
Schematic over its racks (`schematic/remote-rows.dom.test.tsx`) — the last two
over a record read whole, where the canvas and its session read it in the one
read, and over one read through its source of the rail; the Schematic's racks
read by area in `schematic/schematic-review-drafts.dom.test.tsx`.

**`removedThere` runs both ways round** over a record read a window at a
time (hardened 12 Nov 2026): the session's read of the row by its key landing
first, the builder's own rows held — and the builder's rows landing first,
read again without the row, the session's read by key held (`"rows"`, its
`byKey`). There the session still holds the row as one its record holds, and
a builder that draws a draft only where its rows hold the row — any other a
row a narrowing hides, waiting in its session — drew nothing of it until the
session's read landed: a row its person had changed left the page for a round
trip, and came back with its conflict. The Schematic and the Flowchart read
through a source, the Plan, the Sheet and the Record did so. One rule holds
them now: **through a carry-over a drafted row stands as its builder last drew
it**, until its session has judged it where its record reads
(`shared/schedule/drafted-rows.ts`' `DraftedStanding`, asked by the
Schematic's and the Flowchart's drawings and by the shared cells reader of
the Plan's and the Calendar's events, `cells.ts`' `draftsNotHeld`; whether a
session has yet to judge its drafts is the shared editing's `carrying`, true
from the very render its record moves in). The Sheet and the Record, which
draw a page at a time, keep such a row only where the rows read again have
closed over its place — another row standing at its position, read at the
revision the source reads at now, or the source, counted there, ending before
it — which tells it from a row whose page was let go, scrolled away from
(`sheet/standing-rows.ts`). Over a record read whole — no page of it still to
land, nothing narrowing it — a row changed here that the collection, read
again, holds no more is drawn from its draft at its place in that very
render (`sheet/use-editing.ts`' `whole`): the shared hook tells the session
of the new collection only once it is drawn, and left to the session's word
meanwhile the row left the grid for one commit no one saw — which the
frame's scroll anchoring saw, taking its anchor on the next row and
scrolling the changed row under the header as it came back (hand test, 13
Nov 2026; `sheet/standing-whole.dom.test.tsx` reads what the grid draws at
every commit, the showcase's `sheet-conflicts.spec.ts` the scroll). And whether a draft adds its row is read from its
session's original as it stands, never once as the draft is first decoded
(`shared/schedule/use-drafted-rows.ts`): a rack moved here and removed by
another session was held to be a rack its record held still, and left the
Schematic's canvas, and the Flowchart's, while its person was asked to choose
over it. The Calendar, the Roster and the Allocation held under both from the
start.

**And with Save pressed before the page has heard** (`removedThereAtSave`,
`removedHereAtSave`, `addedOnBothSidesAtSave`, over the harness's `race`,
which holds the Save's request while the other session commits): e3 takes no
change of a row it holds no more, removes no row that is no longer as the
session read it, and saves no new row over another's — the Save is refused,
and each case ends as it does at rest: the row changed here standing as
drafted, the row removed here staying off, a conflict to choose; the new row
going on under another key and saved by the Save sent again, both kept. Every
builder runs the two removals; the Calendar, the Plan and the Sheet, which
make new rows' keys, the addition. The
Sheet's check of a row added on both sides holds no read: its session learns
that the new row's key is taken from the very page its grid reads the row's
place in. A change taken back by hand while its conflict waits — a level
typed back to what it was, the edit of a member another session removed typed
back — makes no choice and writes nothing over the other session's: their
level shows, their removal stands, and nothing is left to save
(east-ui-components' `EditSession.overConflicts`, the Record's
`record/remote-edits.dom.test.tsx`). Left as typed, the grid read no conflict
and Save was on: it wrote the old level over theirs, and put the removed
member back. A Save whose answer never comes — saved all the same, another
session's write meanwhile — is held on e3 in the Record
(`record/unanswered-save.dom.test.tsx`): the page asks e3 what became of it,
so a new member is saved once, a change put back by Undo since is still to
save, and another session's change of the same part meanwhile is no conflict;
sixty-four other pages on, e3 has forgotten the page, and the
session judges the Save by what e3 holds — a new member saved once all the
same, never again under another key. What such a Save wrote put back exactly by
another session before the page has asked is acknowledged at the state e3
answers with, never waited on (`record/remote-edits.dom.test.tsx`, the crew read a window at
a time; east-ui-components' "A Save with no answer").

A change saved here that another session puts back exactly before the builder
reads the record again — a row changed, added or removed — is the shared
check `putBackAfterSave`: the Save is read back with the row as e3 holds it,
never left saving, nothing asked and nothing saved again. Every builder runs
it: the Record over the crew read a window at a time and read whole
(`record/put-back.dom.test.tsx`), the Sheet and the Calendar each of the three
changes over a record read a window at a time and two over one read whole
(their `put-back.dom.test.tsx`), the Plan a job duplicated, the Roster a duty
placed and one removed, the Allocation a booking removed, the Flowchart a state
renamed, and the Schematic a rack moved over racks read whole. A record read whole holds, put back,
the bytes it held before the Save under the hash it had, so nothing it holds
tells when it was read: the record runtime does (`platform/record-runtime.ts`'
`settledOf`). It marks the workspace's polls as each of a record's writes is
answered (the dataset cache's `pollMark`) and says what the cache holds of the
record once a poll started since has found it the record's — fetched, or held
already under the hash that poll read (`confirmedSince`; `confirmed` tells
whoever waits, since a record put back changes no byte to tell its readers
of) — and it registers that as what its sources hold
(east-ui-components' `registerSettledSources`: a source's id is its record's
name there), which an editing session reads a Save back at. It says nothing
of a record no write from here has been answered for, nor of one the cache's
polls do not reconcile — read a page at a time, or held offline. The same
Save with its answer lost, then Retry, is `record/unanswered-save.dom.test.tsx`'s.

A Save's answer that comes after the builder has heard of another session's
later write — and reads it — names a state the record has left (hardened 12
Nov 2026). Installed, the builder asked e3 for that state: e3 refused each
read pinned there, naming the state it holds, and the builder read what it
shows a second time. But e3 marks a read pinned to a state as one to keep
for good (`Cache-Control: immutable`), and a browser that holds it answers by
itself: where the Save had put the record back at a state the builder read
before — a level typed back, and saved — nothing was refused, and the builder
drew that past state, the other session's change gone from it. The session installs
the revision an answer names only while its source still reads where the Save
was drafted (east-ui-components' `EditSessionBinding.reads`); otherwise the
source follows its state, and the Save is read back once the workspace has
read the record since the answer, wherever the source then reads. The record
runtime says when (`followedOf`: a poll started since the record's last
answered write has read its hash, every watcher of it told — the dataset
cache's `hashReadSince`, and `hashRead` for whoever waits, since a hash its
watchers hold already changes nothing to tell them of), and each host hands
its session that as its source's `followed` through the paging runtime's
`readSinceAnswerOf`: the boards' shared editing (`shared/schedule/editing.ts`),
the Sheet's and the Record's (`sheet/use-editing.ts`) and the Plan's own rows
(`plan/use-plan-editing.ts`). The paging runtime holds the same line under
them: a refresh that names a revision installs it only while the source still
reads where it read as the refresh was asked, and otherwise follows the
dataset. The shared check is `heardBeforeAnswer`, over the harness's `late`
(the Save's commit made and its answer held, another session's write, the
builder hearing of it and reading it, then the answer): the other session's
change stays drawn through the answer, the Save is read back, and e3 refuses
none of the builder's reads. One runs for each place a host wires it — the
Record (`record/remote-edits.dom.test.tsx`), the Calendar
(`calendar/remote-rows.dom.test.tsx`), the Plan's events
(`plan/frame/plan-remote-rows.dom.test.tsx`) and the Plan's own rows
(`plan/plan-editing.dom.test.tsx`) — each proved to fail with its wiring
taken out; and the Record runs it once more over a browser's cache
(the harness's `browserCache`, which keeps what e3 marks to keep and answers
it again by itself), where the fault was the grid drawing a past state.

A builder never stays at a state its record has left (hardened 12 Nov 2026).
The dataset cache's hash watch tells a follower a hash where it differs from
the one the follower holds — and the paging runtime says where its source
reads whenever it moves by evidence of its own: an answer's revision
installed, a refusal naming the record's state, a lookup (`paged/channels.ts`'
`moveTo`, the cache's `hashHeld`). The first poll started from then on
compares the record's hash with that, asked in full; a poll in flight as the
source moved may have read before the evidence, and says nothing to it.
Compared with the last hash the watch had told alone, a source put at a
Save's state while the record was already back at the state before — another
session's write, under the very hash last told — heard nothing more: with
its pinned reads answered by a browser that kept them, the grid drew a level
as saved which the crew no longer held, until they next changed
(`record/remote-edits.dom.test.tsx`, `test/dataset-store.spec.ts`,
`test/paged-runtime.spec.ts`). And a poll a refresh overtook, which tells no
watch what it read, keeps no tag of its answer: the poll its refresh chains
asks in full.

The Sheet's footer note of a gesture goes with a step of the history, and
with a conflict's choice, which is one taken in the conflicts popover: a
removal's `Apply writes it, Undo restores` is so no more once the other side
is taken, and the Record's status line, which says the note, goes with it.

**A new row's key is its session's to make** (#1583; east-ui-components'
`keys.ts`, `EditSession.mint`). No builder makes a key: each binds its
session a rule, asks the session for a new row's key, and the session holds
the key as its own until the row is saved — through a reload too — and makes
it another where another Save takes it, both rows kept and nothing to choose.
The Sheet and the Record bind the app's `newKey`, else a key made up at
random (`sheet/use-decode.ts`' `makeKey`, `use-session.ts`' `keys` and
`mintAmong`), a gesture saying which keys it knows taken as it asks, and say
a re-made key in the footer. The boards' shared editing binds each kind and
record by its key type (`shared/schedule/editing.ts`): a text key made from
the key its row is made from — a template's, a copied event's — else made up;
an Integer key one past the largest; `ScheduleEditing.mint` is the kind's
session's. A text key made from another's is the next in a row
(`brackets-2`) only for a kind whose record its session holds whole. A kind
read a window at a time — every kind given `entries`, the operations
calendar's and the print works' jobs among them — is keyed with a suffix
drawn at random (`brackets-5f3a9c2e`, `drawnFromKeys`): its session knows
none of its record's keys but those it has met, and the next in a row was an
earlier copy's whenever that copy stood out of what the page had read — a
second job from one template, the page loaded again since the first was
saved, took the first one's key, its Save was refused, and the two were a
conflict to choose between (`calendar/new-event-keys.dom.test.tsx`). Its
rule is bound past the keys the builder shows a row under — what it draws,
what its own reads and its cells hold (`pastKeys`) — so a new row is never
drawn over one on the page; and a gesture that makes a row under a key one
stands under records nothing (`record`'s guard), whoever made the key. A
test reads the key a gesture made, never names it (`plan/frame/harness.test-utils.tsx`'
`madeFrom`, `drawnFrom`). A kind is re-made a key only where its builder
says nothing else it drafts names its events by key
(`ScheduleEditingArgs.rekeys`; any other part's rule is made once,
`onceKeys`), and that builder moves on what it holds by the old key
(`ScheduleEditing.renumbered`): a selection left on it would open the other
session's event in the inspector. The Calendar gives every kind the rule and
moves its selection (`calendar/remote-rows.dom.test.tsx`), and so does the
Plan (`plan/canvas.tsx`, `plan/frame/plan-remote-rows.dom.test.tsx`): nothing
it drafts names an event by its key, and its banners name an event through
the boards' one `scheduleIssueName`. The Roster's duties and targets and the
Allocation's bookings ask their sessions too (`roster/actions.ts`,
`allocation/actions.ts`): a key made up at random, as it was. Still to move
to their sessions: the keys the Plan's own rows, the Schematic and the
Flowchart make up through `shared/schedule/records.ts`' `mintKey`; and still a
conflict where two sessions make the same key: the Schematic's and the
Flowchart's Integer-keyed rows, whose rows name one another by key — a
Flowchart's transitions name their states.

The period is assembled from the app's rows, never stored. A reader of its own
(`RosterDataReader`, `AllocationDataReader`, as the Calendar's is, #1343) reads
the period's events through the kind's `rows` — each stored row's roles beside
its bytes, in one pass — the period's own row through the periods' `rows`, the
open picker's month through the same as one span, and the Roster's targets
through theirs. It keeps what it read by its bytes, so a row read again as it
was keeps its decoded row, and hands the frame what it read only when that
moves; a period it has not read is never drawn as empty. The model places
each row with the drafts in place (`roster/model.ts`' `placeStored` and
`placeDrafted`, the Allocation's `bookingOf`), its domain compiled once per row
type, East deciding which types are the same. Each command works out the
period as it leaves it, then records the rows it changed: a changed row
through the kind's `write`, every field no role maps as it was; a new one
through `create` — a booking's with its request's `values` — under a key
its record's session makes (`ScheduleEditing.mint`: made up at random, a
UUID). Publish saves first, and only once every record reads
back as saved writes the period's status and saves the periods
(`publishPeriod`): a failed save leaves the period a draft, its drafts kept.
The status is written over the period's row as the Save left it — the row
rewritten as the periods' session finds it once the Save has settled
(`periodPublishChange` over `ScheduleChange`'s `rewrite`), a new one where it
finds none (`absent`) — so Publish changes the status alone, never putting
back what the Save, or another session, wrote after it was pressed.
The builder writes its period into its kind's source of the slice
(`shared/schedule/source-window.ts`), so the rail's summary counts the
period's events and a Save's notice reads the window it reads.

A record the app's check reads beside them (#1551) is the slice's `reference`
source, the Roster's and the Allocation's alike: the builder writes the same
window into it (`useSourceWindow`) and its reader reads the rows overlapping
each period through the payload's `reference.rows(from, to)` — the Roster's a
week of its span at a time, the Allocation's the day, with the days either
side read ahead — each row decoded once (`shared/schedule/reference.ts`'
`keptReference`), and hands them to the check as `reference`. A read of them in
flight is the period's, a failure is the period's, said once with Retry, which
asks the source again; nothing draws them, and the rail leaves the source out
(`useRailSources`). Tests: each board's `reference.dom.test.tsx`, on e3.

The Roster's pay is asked a person at a time (`roster/model.ts`'
`RosterPayCache`, B17): once per person with duties in the week and once per
agency with requests, each answer kept by the bytes of that person's duties,
so a change asks again only for the people it touched; a new context or week
asks everyone again. A call that throws is a banner naming the person, whose
duties show no cost. Coverage, the inspector's totals and the app's check are
given the answers.

Keep **visibility separate from calculation scope** when the domain requires
it. Roster's author binds staff and activities with `Data.bind`/`Record.bind`
for its calculations, and narrows them through `Slice.bindRecords(key, {
<duty slot>, targets, people, activities })`, which the Roster reads itself
(#1342). The complete `people` and `activities` values still drive coverage,
pay, rest, skills and lead/trainer checks. Never calculate a misleading
surplus by filtering people out of the roster's arithmetic. Hidden edits still
Save.

The Roster's and the Allocation's toolbars hold still as a day's status
changes: the status and the issues count stand in slots as wide as the widest
of what they may say (`widestSlot`, each word laid out unseen in it), so a step
to another day neither moves the controls beside them nor tips the row's fold
(#1595). The picker marks a published day with a filled dot and a draft day
with a hollow ring, and its legend draws each mark beside its word.

Beside a duty's `NO GROUP` badge a People tile's shift stays whole: where the
words and the whole name don't both fit, the badge is its `users-slash` icon
(`views.tsx`' `NoGroupBadge`), its words in the tile's tooltip and in what a
screen reader says.

The week is the Roster's own navigation and its picker, never a Slice chip
(ruled 18 Oct, #1342), as the day is the Allocation's. Each builder's view is
the page's own, as the Calendar's is (`roster/window.ts` and
`allocation/window.ts` over `shared/schedule/page-view.ts`, #1398): held beside
the window it writes into its source, storage keeping it for a reload alone,
so another tab keeping a view moves neither the period nor its window.
Followed, a second tab's step moved this page's week or day under the viewer,
its window after it, with what Publish and the history act on. Read the period's
window — the Roster's span, a week or the four to six weeks touching a month
(`roster/model.ts`' `rosterSpan`, #1406), each week assembled from the span's
rows with its drafts in place (`WeekState`), the inspector and the commands
working over the selected person-week's week, else the first; the Roster's
week before only while the week holds no duty of its own, Copy's source; and
the open picker's month. Do not read a whole record to build the picker. Test
reverse navigation. The People layout's week grid (`roster/views.tsx`) is a
tile a duty in each day cell — the shift's label and, by `tileTimes`, its
hours, a duty's own times where they differ or the group where it is not the
person's — `+ Assign` on an off day opening a menu of the shifts, and the
week's hours in the name cell; its month a column a week, a cell seven marks
in the shifts' colour tokens, lettered where a day is 13px or wider. Its
header cuts no word and crowds none (the hand retest, R3, ruled 27 Oct 2026:
"Fit rule now"): measured as it is laid out (`views.tsx`' `useMonthHeadFit`),
each week's label takes the richest form every column holds whole — its dates
as the shared range prints them, then their days alone, the month name
dropped, then its number alone — and its days' letters, and their numbers,
show only where every day holds its own whole, the ticks' 2px gap keeping each
clear of the next. A pattern
of the app's (`Roster.patterns`) dropped on a person's week — a row's day
cell, or a month cell, each resolving to the person-week coordinate
(`drag.ts`' `rosterPersonWeekCoord`, its slot the East-printed `{ person,
start }`) — is one `Apply pattern` step (`actions.ts`' `pattern` and
`applyPattern`): a day it changes runs the pattern's shift in the person's
home group at the shift's own times, an off day removes the duties, and a day
it leaves keeps its duty; the row previews the plan dashed while the card
hovers it, and the shared caption names the pattern, the person and the first
warning, or the refusal. What the drag layer says to a screen reader names
each destination as the grid shows it, in the layer's words for a cell, never
by its keys (`drag.ts`' `name`, every Roster drop cell's, the hand retest): a
person's week by the person's name and the week's number (`A. Alder · W10`), a
duty by whose it is and a shift by its group, each with its day and its shift
(`C. Clover · Thu Early`, `Inbound · Thu Early`). A shift's colour token resolves through the theme's
palette variables (`model.ts`' `colorTokenCss`), the words on it in the ink
the shade takes, the same in both colour modes.

The People layout draws the work requirement over its people, by week and by
month (#1568), its figures pure in
`roster/demand.ts` over the span in view: each slot's coverage as the Shifts
layout works it out, summed — a lane's day, a lane's week, a skill's, a band's
— and what each slot is short summed on its own, so no slot's surplus nets
another's shortfall (K4); rostered is every duty's hours, the agencies'
requests' included (ruled 8 Nov 2026). By month the coverage is each of the
month's weeks', its hours alone, no pay asked (`index.tsx`' `spanCoverage`),
each week's worked out again only as that week moves — kept by its start and
reused while East says the week is the same (`model.ts`' `RosterSpanCoverage`),
the week the inspector reads its own coverage.
Under each open band, or with `peopleBands={false}` one block over every group
at the list's head: the eyebrow, headed the vocabulary's `demand`, each day's hours
rostered of needed; a lane a shift with hours needed or rostered on some day of
the week (a target needing no hours, none rostered, counts as none, as the
Shifts layout's `No work` does: `demand.ts`' `figuresOf`), in the shifts' order, each day's figures over a bar in the coverage marks — `no
target` where none of the day's slots has one — its name cell the disclosure of
its skill rows, kept open under the Roster's surface as the bands' folds are
(`open-lanes`); then `Assignment · n people`. A lane's day's label — and by
month its mark's, and a skill's cup's title — says its hours, then the
difference its figure states (`demand.ts`' `differenceSaid`: `216 of 214 hours
rostered, 2 short`), which its hours alone cannot say once a group is short as
another is over. Each is a `VirtualRows` item keyed
by its kind and its parts as East prints them (`demand:`, `lane:`, `skill:`,
`assign:`). A lane's day selects its slot, the band's group's, or with no bands
the shift's day across the groups (`Selection`'s `shiftDay`), which the
inspector draws as their sum (`demand.ts`' `summedCoverage`) above each group's
slot; a phone's day card's line selects it and opens the inspector's view on it
(`views.tsx`' `inspect`), where any other selection leaves main in view. The band says the people it lists and the week's hours in the Shifts
band's words, with how many of its shifts are short. The eyebrows stand whenever
requirements are on and the Roster has targets, a week naming none drawing no
lane, so the list's first row never changes as a week lands — rows landing
above the view would scroll it; while a week is read the last read's lanes
stand in, each figure a placeholder. By month the band sums the month's weeks,
the eyebrow says each week's hours — by the month header's fit rule (R3), in
the richest form every week's column holds whole: `1,352 / 1,298 h`, then the
unit dropped, then the hours needed under the hours rostered, else none; every
form laid out, the others unseen, so the fit measures each (`views.tsx`'
`measureDemandWeeks` over `useLayoutFit`, which the header's fit shares) — and
a lane's and a skill row's day is a
mark on the person marks' day columns, a cup (ruled 8 Nov 2026; `laneCup`,
`skillCup`, its state `laneMark`'s and `skillMark`'s): filled from the bottom
to the share of its hours needed its slots meet — full where none of them is
short; where any is, open above by what they are short, each slot's own summed,
whatever another slot is over (K4) — its parts the day's bar's by week, in
their colours and in proportion to its hours rostered (a skill's, assigned),
the agencies' requests on top in the teal's tint, solid; what a short day
lacks open above them on the warning's wash, its dashed edge drawn inside it
and clipped to it, so a gap thinner than the dashes draws none over the fill;
an empty cup with no target. A day of one slot fills as its bar draws it, each
level ending where the bar's part does. The cup's levels
are CSS variables its style sets (`--roster-cup-permanent`, `-agency`,
`-fill`), which the recipe places its parts by, a 1px gap in the panel's colour
between them, in both themes, drawn inside the part above it so a part thinner
than the gap keeps its height. Its difference is drawn in the text colour with a
thin outline in the panel's colour, whatever the fill behind it, so no digit
splits (ruled 9 Nov 2026), where a day is 22px or wider, whole or
not at all, and no figure in the name cells (P16). A mark selects its slot in
its week — a selection names its week
(`Selection`'s `start`, `selectionWeek`) — and the inspector and the commands
work over that week. Deep in a band's people, by week or by month, the band's
head — the band, its eyebrow and its lanes, an open lane's skill rows with
them — sticks under the grid's header, each row under the ones above it, until
the next band pushes the head out whole (A6.1, `views.tsx`' `demandSections`
over `VirtualRows`' `sections`); with `peopleBands={false}` the one block
sticks over everyone. A head taller than half of main keeps its band, eyebrow
and lanes, as many as fit in that half, and its skill rows scroll with the
people (A6.2). A band with no work requirement under it sticks nothing, and a
stuck band folded stays at the view's top, the focus on it. The stuck rows are
on the surface's paper, the `scroll` slot's (`[data-virtual-stuck] >
[data-index]`), and nothing the keyboard reaches lands under them — a Tab, a
pick, a keyboard drag's step — each row's elements keeping what covers it clear
as their scroll margin (`VirtualRows`' `--virtual-cover`, WCAG 2.4.11). On a
phone, before each band's people's cards — or with `peopleBands={false}`
everyone's — the eyebrow, headed the vocabulary's `demand` with the week's
hours rostered of needed, over a card a day: the day's hours as the grid's
eyebrow says them, then a line a lane, its figures over its bar or `no
target`, which selects as a lane's day does (`views.tsx`' `DemandCards`, one
`VirtualRows` item, its rows made by `cardDemand`); then `Assignment · n
people`. `requirements={false}`, Hide requirements and a Roster without targets
draw none of it.

The People tab has no filter of its own: leads, trainers, agency and skill are
rail fields of the staff record (#1342). A Find fix asks the app's fit
(`roster/fit.ts`, #1334) through the shared fit (`shared/func/use-fit.ts`), as
the Allocation's board asks its own (`allocation/fit.ts`): one question in
flight, the latest asked first, answers kept by question, drafts and context,
asked again when the drafts or the context change. `ask` is theirs: an effect
that asks, listing it, asks again then; one that asks through something else —
the Allocation's Library foot, through a drop's verdict — lists the context
itself, since a record committed under a builder changes its context and keeps
its drafts. The People tab shows the answer — the fits among what the rail
shows, best first in the fit's order, each card's reason the shared Library's
note line — with a chip that clears it. While its answer for the drafts as
they are is on its way the tab shows no verdict, only what the rail shows,
busy (F2), and the fix reads `Finding…`; a failure is a warning banner with
Retry. Never a second search/filter implementation, and no local
predicate decides who fits. Without the payload's `fit`, no Find button. Keep a
kind's own inspector and the targets' own form on the same guarded commands as
dragging and mobile forms; they cannot replace a duty's person or bypass
published/read-only state. Pure coverage and rule functions live in e3-ui and
are compiled once per row type for the renderer, so a task and the screen use
the same arithmetic.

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
2026, #1398). Roster explains its five coverage marks —
permanent, agency staff, requested, open and hours needed (`roster/footer.tsx`;
overtime is the app's pay's to say) — Calendar its configured event kinds
(`calendar/footer.tsx`) and Allocation its layout's marks (`allocation/footer.tsx`),
using the existing marks/icons and the
shared footer rail; the line says the period being read (`Loading 12–18 Mar`),
a source's new narrowing (`Filtering people…`; the Allocation's, whichever
source it narrows, `Filtering bookings…`: the board waits for which of its bookings
show) or a read that failed, with Retry, and nothing while nothing is in
flight. Do not repeat status, pending
edits, counts, costs or hours there: shared history/toolbar controls and the
inspector already own them. The legend stays whole and in place as the line
comes and goes; measure that it stays one line at narrow widths. (The Sheet's
and the Plan's footers also carry their counts, pending changes and saved
times. The Schematic's holds only what is live, ruled 23 Oct 2026: a kind drawn
as its density, how many rows it shades in the view — `Density: 20,000 racks —
zoom in to draw them` — a refused gesture's words, until the viewer's next
action — a press on the canvas, a move of its camera (the canvas's
`onAction`), a Find pick — never a resize alone (hand retest, 27 Oct 2026),
each Save's notice and where Find's pick landed off the canvas; its counts and
saves are the inspector's,
its changes waiting the history's. Its notices are one item of its rail
(`data-footer-slack`) beside the shared line — `Loading racks in view`,
`Loading counts`, `Loading details for 12 racks`, `Filtering racks…`,
`Couldn't read racks in view` — which wraps within itself where main is
narrow, an item wider than it wrapping its own words, so the rail itself never
wraps.) The inspector retains complete coverage/cost totals and explains
whole-staff scope when Slice narrows visible people. A collapsed Library badge reports availability
for the day, while tab counts report the library's item count.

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
recipes. Verify their actual computed styles and geometry,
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

The Calendar's drag keeps each place's verdict while what it was asked of
holds — the events and the Backlog read, the drafts, the selection, the
templates (`calendar/drag.ts`, #1594): a place is asked once a drag however
often the pointer moves within it, the cell, the caption and what a screen
reader hears given the one verdict, and the drop itself is checked afresh
through the commands. A dragged event is found by its key, a template's first
free resource in one pass over the events (`actions.ts`' `firstResource`), and
its new key is minted once for the checks and afresh for the drop. A lane lets
its preview go as the drag leaves it, lets go or is cancelled (`views.tsx`'
`DropLane`, the drag layer's `onLeave`), so a lane rested on again never shows
first where the drop landed before (`calendar-windows.dom.test.tsx`, the
showcase's `calendar.spec.ts`).

Picking something up and putting it down draw only what they move (#1594). The
frame hears of a drag only while an overlay pane or a phone's drawer is open,
all a drag moves there (east-ui-components' `OverlayDragWatch`). A Library card and an
event's block are a thin shell, which holds the drag handle, around a memo of
their face (`LibraryCardFace`, `LibraryGalleryFace`, `views.tsx`'
`EventBlockFace`), so a handle starting or ending a drag draws no face again.
What a drag asks of the Calendar it reads as it runs (`calendar/drag.ts`' one
object while its surface and whether it takes a drag hold, and
`useScheduleEditing`'s `held`, a ref), so neither a drag nor a landing's cells
makes any row draw. The Inspector
draws what is selected a moment after what selected it (`inspector.tsx`'
`useDeferredValue`): a drop's event shows on the board and the page paints,
then its Details draw in a render of their own. And a page's first drag adds
no rule to the page's styles: Chakra writes every rule in a cascade layer, and
in Chromium a rule added to a sheet with layers invalidates every font in the
page, so the first ghost of a drag worked out the styles of all of it and laid
it all out again. What a drag draws has its classes made as the views are
drawn (`useSlotClass`; `move-ghost.tsx`' `useMoveGhostClasses` and
`useClassesAhead`, each board naming the slots a drag draws): the class a
Chakra element is given, in the one emotion cache every package shares, so it
serves a plain element or a styled one. The showcase's
`calendar-first-drag.spec.ts` and `builder-first-drag.spec.ts`, each test on a
page of its own, hold that nothing is added as a card, an event, a duty, a bar,
a request or a connector is picked up or carried.

Keep a proposal's compact placement and detailed explanation separate in the
existing regions: a dashed single-line chip in the desktop grid, the complete
reason and labelled actions in Details, and explicit-action cards on phones.
Test those states after selection, as well as their initial appearance.

Numeric-input integration tests must allow the shared input's animation-frame
write-back to settle between keystrokes, following its existing tests. Also
exercise real decimal typing in Chromium through Save/remount. Distinguish a
refreshed record's stale-draft banner from a conflict returned by a write that
races with Save; both retain the draft and protect the newer stored value.

### A record's drafts in what e3 keeps (#1437)

One shared part previews each drafted row's Save in the page
(`shared/records/drafts.ts`, `useRecordDrafts` over `RecordDrafts`), for any
builder with a record's editing session and its indexed binding. For each row
the session holds a draft of (`EditSession.drafts`: the revision the drafts
began from, and each entry's original and draft, the same objects while they
hold) it previews what e3 will change in each index if the Save commits now:

- **The row as e3 holds it.** At the revision the drafts began from, the
  session's own original; at a later one, read by key at that revision, every
  drafted row in one request (the binding's `rowsAll`), each `reading` until
  it lands.
- **The row as the Save would leave it.** The draft's change, the original
  against the draft, applied to it as e3 applies the Save's patch. One that
  does not apply — another session changed the same value — is `stale`, and
  previews nothing; the session's banner says the source changed.
- **What it changes.** Each index's maintenance the binding carries (each
  nested series and summary index it lists, `maintenance`), run on the two
  rows and the row's patch: e3's own function, the one its commit runs
  (`indexMaintenance`), so the ops — an entry's `insert`, `update` or
  `delete`, a summary's `add` — are what e3 will write.

The part changes no read. A reader of the record's entries lays each previewed
row's ops over what it holds: an `insert` or `update` replaces an entry, a
`delete` drops it, an `add` moves a total (one whose count reaches nothing
goes, as e3 drops it). What rows show, their order, and the rail's counts and
summary stay as saved: a draft that takes a row out of a narrowing leaves it in
view until Save, and the Save's notice says it left. The part runs only on the
drafted rows, never over the record, and runs a row again only when its draft
moves, a row lands or the revision moves. Nothing of it is stored: once a Save
commits and reads back, the session's drafts retire and e3's entries are the
previewed ones. Its tests hold every preview to what e3 keeps after the Save
(`drafts.test.ts`, on e3).

### A Plan's paged rows read a cell at a time (#1438)

A Plan over a record's rows paged beside their nested series index carries a
seam on its root (`nested`: the index, the binding's id, its tiles, what each
series reads, and the window function). `plan/root/nested.ts` reads it in a
component of its own beside the event kinds' reader, and the canvas draws each
window through the seam with what it read:

- **What it reads.** The canvas's rows in view and 25 either side, in blocks
  of fifty of its rows; below 480px, every row the narrow layout's cards draw
  — its group cards, a page of its Rows tab or its measures, whatever the
  desktop folds — all in view (`PlanNarrow`'s `onShown`). For each row, each collection its series read, one
  range a level its items are filed at; a parent whose row derives its numbers
  (a heat or table aggregate, a group's strip) its subtotals, one range at the
  resolution's level; a span parent rolling up bands its subtree's items, one
  range a level, which e3's fill puts back in the descendants that hold them.
  Every part of a run not held is counted in one request and read in one
  more; each run's tiles are held at the revision, so a pan reads only the
  tiles it adds. A batch in flight is asked again until it lands, never asked
  beside a new one.
- **The cap.** Past 10,000 items of a collection in the cells wanted, its rows
  shade from their totals (#1739): at the period their column is where the
  index keeps each row's totals at it (the seam's `summary`), else at the
  coarsest period it keeps that divides the column (`dividingTiles`) — a
  week's zoom from the week's totals, a quarter's from its months'. Where it
  keeps none that divides the column, the reader names the collection among
  its notices, each with its items in view and the periods its totals are
  kept at, beside the resolution it read at (`PlanNestedLead.resolution`),
  and the canvas takes the finest coarser period offered that they divide, by
  itself, as it does for event kinds past the cap (#1799, above): the rows
  shade there. Where the axis offers none, the rows are hatched, and the
  frame's one line says there are too many items to show
  (`data-plan-banner="over"`). A group's row shaded stays its group's (#1828,
  e3-ui's `planNestedShaded`): its band keeps its height, its name and its
  count, the shading its strip's cells — a heat row in its place stood taller
  than the band, so every row of the view moved each time a series crossed the
  cap, as a hall was opened or a scroll brought more of its rows into view. A
  row of any other kind still draws as a one-line heat row past the cap, so a
  table of several lines, a row of lanes or a chart is another height there.
  And a row of a series that shades its values folded — a group's strip, a
  heat row — keeps its own heat and takes the shading's buckets alone: its
  scale, its `warnAt` ring, its fold and its `format` as it gives them, so an
  occupancy out of 100 reads the same number on the same depth either side of
  the cap; what it leaves out is resolved past the cap as under it, by its own
  buckets. On a phone its card waits on its strip as the canvas's band does.
- **What it hands on.** The cells, encoded as the binding's fill takes them;
  the shading; each parent's subtotals by row key, which `derivePlan` draws in
  place of its children's, unfolded; a version the canvas's paged source names
  in its revision. Beside them (`onWaiting`), while a read is in flight, the
  rows waiting on it — each row with a run not held, as a pan, a zoom, a
  scroll or a commit asks — which draw one skeleton bar across their plot as a
  paged kind's unread rows do (the plot busy, #1398 CL2, a card's body too;
  #1764) until their cells land: never a blank plot that fills. A folded
  group's band waiting on its strip draws the bar across its band too
  (`GroupRow`'s `unread`): an open band, and one whose group declares no
  summary, has no strip to wait for, and draws none. The frame
  waits on them as on any read its view waits for — main busy, the footer's
  line saying so, the bar shown on the reveal clock: the rows in view the
  canvas reports at rest, or, narrow, the
  cards the list shows (`narrowShown`), since the list reports no range.
- **How a window follows a read** (`root/nested-refill.ts`, #1438). The
  canvas's paged source draws each window through the seam: whole through its
  `rows` — the window's lean rows, each filled with the cells read, the series
  run over them, the shading in place. Where every series can make its rows
  alone (the seam's `refill`), the wrapper keeps each window it made — those
  its reader holds, and a few beside them — with what it was made under and
  the read it was made at. Asked for it again under the same, it takes what
  moved between the two reads (`nestedMoved`, over every step the reader
  kept): the paths whose own items' runs are other runs, whose subtree's are,
  whose shading moved, and the series every row of which moved — its largest
  shade, which each of its rows shades on, or the shading coming to name it or
  naming it no more. The window asks the seam for the rows standing at those
  paths, at each path above them, beneath a moved subtree, and each row of
  such a series, alone (`nestedRefillPlan`), naming the entries they stand in
  (`roots`) — all the seam reads and fills of the window, so a refill costs
  what it makes, never the window — and patches the rows made in by id
  (`nestedPatched`). A window nothing moved in is the same blocks; one patched
  is new blocks only where a row was made again, every other row the object it
  was, which the event kinds' join is told (`noteRefilled`) and joins again
  only those rows. A window made under something else — other drafts, other
  rows hidden, another source — or over a step the reader no longer keeps, one
  holding a row no refill names (a section's, a repeated id), and one whose
  refill makes other rows than it was asked for, is made whole. A window
  refilled is what a whole build of it gives:
  `plan/frame/plan-nested-refill.dom.test.tsx` holds every window to that, on
  e3, through a fold, an unfold, a scroll, a change of range and of period,
  and e3-ui's `plan-nested-refill.spec.ts` the seam's rows to the window's own.
  Over lean rows whose series make their rows a level at a time (the seam's
  `lazy`, #1847) — every such Plan: it is no option — and while the canvas
  draws its wide layout, a window holds the rows that show and the rows
  directly beneath them, made under the page's folds as the controller holds
  them (`PlanFolds`: each row toggled, Collapse all or Expand all left
  standing, or the number of levels the stepper left open, the paths the walk
  is asked to step through, and a version the wrapper's revision names), read
  as the window is asked — the walk's depth a row's depth on the page, a
  `kinds` case drawn `row: false` passing its depth and its parent through to
  the rows beneath it, so a level stands at the same rows in both: a fold moved in an
  action's batch is seen by the windows that batch reads again, before the
  heights are synced (the controller's `refold`), so the commit that first
  shows a row holds its chevron and its count. Asked again under other folds,
  a window cuts each entry they moved from the rows it holds wherever those
  hold every row the folds now stand — the very rows, in their order, none
  made: e3-ui's `planNestedCut`, the walk's own rule over what the seam says
  of each series (`lazy.levels`) — and makes the rest again alone (below); a
  window first read under a level is made whole at it. Any change of what
  stands — Expand all, Collapse all, a level opened or folded — is one
  mechanism (the controller's `foldGroups`): it ends an opening under way and
  opens the windows anew, as below, first asking each what it holds cut to
  the new folds, making none (`probeOpening`, the driver's `ahead` with no
  rows asked for). A window every entry of which cuts lands in the click, no
  row made, so a level folded or Collapse all over the rows held makes none;
  of every other, those entries open in the click too, standing under the new
  folds from then on. An entry with a row the new folds stand that its rows
  held did not — beneath a parent folded before — is made by the walk: in the
  click where the view shows it, else ahead a slice a task. Expand all makes in its own click only the
  entries the view shows — from the anchor's down until the rows made fill
  the view and its overscan, and the one above while the overscan above is
  short (the controller's `fillView`), each grafted into its window — and no
  window whole. Every window it holds waits (`PlanFolds.waiting`: each by its
  offset with the entries opened in it), handed on mixed: the entries opened
  as the folds now make them, every other as the window was made, under the
  folds kept with it. The rest of each window is made ahead a slice a task —
  about 1,000 rows, an entry at least (`AHEAD_ROWS`), nearest the view first
  (`openLater`, `openStep`) — by the driver's `ahead`, which the kept layer
  and the event kinds' wrapper pass to the nested wrapper as they pass
  `retain`: the wrapper keeps the rows beside the window and hands nothing
  on, so a slice moves no version and costs no pass. A slice is one call of
  the seam's `lazy` for as many entries as come to about its rows, by what
  the window's entries made ahead came to (one at first): each call reads the
  window, prints its every key and orders its every entry, whatever it makes,
  so an entry a call made each row cost the window over again. The slice
  comes back up the layers, each doing to it what it does to a window's rows:
  the event kinds' wrapper joins it, keeps the join by its blocks and hands
  it on joined, and the controller keys it for the canvas (`toCanvasRows`,
  whose rows are kept by their objects). Once every window waiting is made,
  they all land in one task of their own, taking what was made ahead as it
  is: the graft is said to the event kinds' join (`noteGrafted`), which puts
  each window's join together from the joins of what it was grafted from —
  the window as it was and the slices — each brought to the events and the
  shading now as a window joined again is, and joins only the rows none of
  them joined; the wrapper keeps the window as it is where nothing moved,
  without working out its rows' index; the driver's keys are found made. So
  a landing is one read of the windows, one render, and no join of a row made
  ahead, where a landing a window paid a join of the window, its keys and a
  render each time. What
  the view comes to show is opened at once by its entries (the view's report
  names the first row on screen, `top`), and so is the entry the keyboard's
  focus lands on, a `focus` request's row's, and an entry a fold or a path
  stepped through touches; a seek's window, where only the window is known,
  is opened whole, taking what was made ahead. With no row in view as Expand
  all is pressed the click makes nothing, and the view's next report opens
  what it shows. Collapse all, as any change of what stands, ends the opening
  and opens the windows anew; Expand all pressed again leaves it running.
  What was made ahead stays exact: made under folds that moved since, it is
  cut to the folds now where it holds every row they stand (`aheadCut`), else
  made again (`aheadHolds`); the window's stamp is the oldest of its pieces',
  so what the cells moved since is refilled over all. An entry opened that a
  new opening opens no more stands under the new folds where its rows cut to
  them, else goes back under the window's where they cut to those, to be
  opened as any other is, else is made under the new folds. A step not kept
  or a data commit makes the waiting window again under the folds kept with
  it, the entries opened cut or made into it, its pieces dropped — never
  whole in one task. A conflict's Go
  to (`revealFound`) stops at a row whose rows beneath are made already
  (`madeBeneath`). After a toggle of a row it holds,
  or a path stepped through or let go, it cuts the rows of the entries they
  stand in where those hold every row that now stands, else makes them again
  alone, put where theirs stood (`nestedGrafted`), every other entry's rows
  the objects they were — a cut or a graft, which the event kinds' join puts
  together from the joins of what it was taken from (`noteGrafted`), as
  above, its rows having changed places; and a moved path it holds no
  row at moves the rows it holds above it (`nestedRefillPlan`'s `lazy`). A row
  asked for that no window made — the selected events' row, a bound `ui`
  state's focus — is stepped through (`folds.through`, the controller's
  `throughTo`) and gone to once the windows read again hold it; so are the
  rows a links focus gathers, and the selected and the focused row while a
  fold stands above them. A conflict's Go to finds its row among the rows
  held, and while the row found leads deeper down the conflict's path, steps
  the walk beneath it by that row's own path and finds again, in one action
  (`revealFound`); a conflict's name is found among the rows held as its
  popover draws, so past the deepest row held it names the path's steps in
  their own words. What is known to differ from a whole build, and holds: a
  window let go by the paging driver keeps the heights of the rows it held,
  so after Expand all a band standing for it is as tall as it was until it is
  read again. A row's problems (another axis's instants, a repeated id) are
  found once the row above it is first opened. Below 480px the phone's cards,
  which walk every row a group nests, ask the seam's `rows`, as before — a
  change between the two layouts makes a window whole again. A library card,
  an Events or a Backlog card drags once a row that takes it is held — shown,
  or directly beneath a row that shows (`takesCards`, `takesEvents`,
  `patchKinds`) — where with every group folded a whole build let it drag
  with nowhere to drop it. The event kinds count toward their cap the events
  of the rows held, which are fewer. A links focus's "Other rows" band counts
  the other rows held. An issue's or a warning's Go to that names an event and
  no row (`selectEvents` with no row) opens the event's row only where a
  window holds it and its events are read, as before; beneath folds the row
  is not held. `plan/frame/plan-nested-lazy.dom.test.tsx` mounts each script twice,
  as the Plan is and with the wrapper making every row (`setNestedEveryRow`),
  and holds the two to drawing the same at every step, in the click's own
  commit and once its reads have landed; and every window handed on to what
  the seam's `lazy` makes of it — a waiting one mixed as it says, each entry
  it names opened made under the folds now, where its rows stood. Its fold
  over the rows held holds a level folded at a time, Collapse all, a hall
  folded by hand before a level is, a pinned chart's press and a level opened
  over steps held to cutting them in the click — the very rows, none made —
  a group deriving from its rows beneath whose rows go to being made, and a
  level folded or opened while the windows wait to making nothing twice,
  sending an entry the view no longer fills back to wait, and leaving none
  waiting; each rule proved to fail it when taken out.
- **The span.** The collections every series of the canvas reads, shown or
  not (`usePlanNestedSpan`, #1440): their periods across the record's rows,
  each with the items and values touching it, as e3 keeps them in the index's
  span (`<index>_span`, which the binding reads as a summary index, never
  listed) at each period the index keeps the record's totals at (the seam's
  `totals`, #1739). Its key leads with a collection's place and the period,
  so a period's tiles are one search a collection, an exact match on the two
  (`spanRuns`). The span is read at the finest period kept — each
  collection's first tile and its last, in one read — from the first period
  any touches to the end of the last (`spanOf`). The counts are read at the
  period the horizon asks (the read's `totals(period)`, over `spanCounts`:
  one read of the collections' entries, ascending, each collection's kept
  apart), and are the shown series' collections' alone. Switching a series
  asks nothing, and with every series off the strip still spans the data, its
  bars empty. Reported apart (`onSpan`, a `PlanNestedSpanRead`: the span, the
  periods kept and the read of their counts); the horizon spans it beside the
  window shown where no source holds the window, a zoom to a table cell's
  period keeps the window inside it, its row held while it is first read, and
  a read again holds the last — the span, and the counts at the period they
  were read by — until it lands.
- **The horizon's bars** (`shell/horizon-density.ts`, #1438). Over the span,
  the bars count by the finest period the index keeps the record's totals at
  that keeps 4px a bucket on the strip (`horizonUnit` over the span's
  `periods`; the band measures its track, `data-plan-horizon-track`), the
  coarsest where none does, and each bucket is that period's own count as e3
  keeps it (`horizonTotalsDensity`, #1739): an item is in the count of each
  period it touches, once, so a job over a month's end is in both months'
  bars and once in their quarter's, and no finer period's counts are added
  up. The buckets run from the period the horizon begins in to the one it
  ends in, each clipped to it — a period the horizon clips counts whole, as
  e3 keeps no finer count. The strip draws them (east-ui-components'
  `BrushStrip`); the caption's meta line says the largest bucket and its
  period (`max 1,559 items / mo`), or `no data`, and a bar's hover its period
  and count. A horizon over record sources (#1732) draws the totals e3 keeps
  of each record a period, its binding naming them
  (`Data.bindPaged(record, { indexes, totals })`): at the finest of a day, a
  week, a month, a quarter and a year that every source lists and that keeps
  4px a bucket (`horizonUnit` over `shared/time/horizon-totals.ts`'
  `totalsUnits`), each source's read through its record Slice over the whole
  years around the horizon, under its narrowing (`sourcesTotals` over
  `recordSliceTotals`), and summed over the sources (`horizonTotalsDensity`) —
  no event counted, and a pan, or a horizon widening within its years, reads
  nothing. A week's bucket starts on its Monday, as e3's week tiles do. A
  source that lists none, or whose totals do not serve its narrowing, leaves
  the baseline alone. Every bar is one width while the bucket that sets it
  has room for a bar and its gap: the narrowest between the two ends, which
  the horizon may clip to a sliver — with none between them, the wider end's
  (east-ui-components' `brushBars`). Once it has none — under 2px: six years
  by the week on a tablet's strip, where the coarsest period kept is still
  too fine — the whole strip draws flush, its wider buckets too, as months of
  about 2px each do once a February rounds to 1: each bar a pixel at least,
  and buckets on the same pixels one bar, the largest count's, so a long
  horizon on a narrow strip keeps its outline; with every bar its pitch less
  the gap, such a strip drew none.
- **Finding the binding.** The seam names the binding by id; the indexed
  runtime keeps each binding it built by id (`indexedBindingOf`).
- **Drafting.** A gesture drafts each row it touches read whole by key
  (`usePlanWholeRows`, the binding's `rowsAll`), never a window's lean row: a
  row not held yet is read, every row asked meanwhile in one request, and the
  gesture is drafted once it lands; meanwhile the row and every row above it
  draw in flight (the unread skeleton bar, the plot busy: `usePlanEditing`'s
  `inFlight`).
- **Another planner's commit.** A source moving under the drafts reads every
  drafted row whole at the new revision, in one request, and carries the
  drafts over to it where each one's change still applies
  (`EditSession.rebase`): another job of the same machine moved stands
  beside the draft, and both Saves commit. The drafted job itself moved
  leaves the session stale, the banner saying so and Save off. A draft that
  emptied a collection is a whole replace to the session's apply, so it
  stays stale where e3 would take the restated patch.
- **Link ends.** While a links focus is open, a link of its family whose run a
  row read lean does not hold — outside the cells read — has its row read
  whole by its key, every such row in one request, and drawn whole in its lean
  row's place (`usePlanNestedRoot`'s `readWhole`), so the link draws toward
  where its run is. The rows stay whole while the focus lasts. A Save's entries are read back the same
  way. Each drafted row's Save, previewed (#1437), is laid over the cells held,
  so the moved item and every subtotal over it draw before Save.

Tests: `plan/frame/plan-nested.dom.test.tsx`, on e3, over e3-ui's
nested series fixtures (`@elaraai/e3-ui/fixtures/plan/plan-nested`: the
machines, halls, assemblies and ledgers, on no page); the example's own,
`planNestedAll` over the works, in `plan-nested-examples.dom.test.tsx` and
`plan-works.dom.test.tsx`. jsdom mounts the rows the canvas lays out first, in
its index's order; page by an index whose order puts the rows compared first,
and scroll by the canvas's row geometry under `emulateWindowScroll`. A Plan
pans and zooms only through its Slice, which holds the canvas's own window
when no source holds one. A Plan in a bounded frame (one with a toolbar)
mounts no row in jsdom until the frame is laid out: lay it out with the
Sheet's `boundFrame` and `frameScrolls` (`sheet/frame.test-utils.ts`), and
scroll it with the frame's `scrollTo` (`plan/frame/plan-works.dom.test.tsx`).
The benchmark is that file's stress run (`E3_UI_PERF=1`, never in CI): it
commits `E3_WORKS_ROWS` works (2,000 unless given) over ten years, a hundred
to a patch — all of them in one runs past e3's deadline for a mutation — and
times `planNestedAll` over them, paged by rows and by time: opening, a scroll,
a job dragged and saved, a quarter's pan, a zoom to the year and a pan three
years back. e3-web holds the record in the test's process, so its sizes are
what the test's heap holds.
In a browser, the showcase's `plan-nested.spec.ts` holds `planNestedAll` to
#1438's list at 1440 and 390: the area's start within the
start budget, the time it took printed; a scroll, a pan and a zoom moving
nothing as their cells land, the rows waiting drawing their skeleton bar
meanwhile; the rows
shading past the cap at the height of those they stand in for, from the
totals e3 keeps for the period their columns are — a week's at a week, a
month's at a month — hatched at neither, the columns keeping that period, and
under no banner (#1739, #1799); a folded works drawing its crews' sums; and a
crew's week typed. At 1440 it holds the
horizon's bars to the works' own jobs and alarms too (#1739), counted from
the example's generator as e3 counts them: by the quarter at the example's
width, each bar the items touching its quarter, fewer than its months' added
up; and, its frame widened until a month's bar has room, each bar its month's
own. A phone draws no horizon.

### A table cell too narrow for its value (#1269, #1438)

A table cell draws its numerals whole or not at all (#1269: a wrapping line
that drops numerals wider than the column out of sight, the hover saying
them). Where it holds a value it cannot draw, it draws a dot in its place, in
its numerals' ink (`tableCellDot`), so a value never leaves its cell looking
empty at a zoom too dense for it: the row measures its plot beside its cells
(`tableCellMeasure`, `useElementWidth`), and a cell compares its column's share
of it with its numerals' width, the table's numerals being of one width. An
unmeasured plot — jsdom's — draws the numerals. A dotted cell
(`data-plan-dotted`) keeps its numerals, hidden: the tooltip reads a cell's
label (`data-plan-label`) and says it while it is hidden, so the hover says
the value. The dot sits at the cell's centre, off its wrapping line: a 9px
column's padding leaves the line less room than the dot, which would wrap out
of sight as the numerals do. Only a browser lays it out, so the showcase's
`plan-geometry.spec.ts` holds the dot whole and centred in its cell down to
its own width, and its hover saying the numerals.

### Typing a number into a table cell (#1436, #1438)

A table position its row says takes a typed number (`edits.values`, each
`{ position, whole }`) takes one while the canvas's session takes a gesture
(`PlanEditContextValue.typing`). The canvas holds one input in a store outside
React (`plan/edit/typing.ts`); a table row (`rows/TableRow.tsx`) draws it only
while it holds it, over the cell's column (`shared/cell-field.tsx`: the Sheet's
number field, the `cellField` recipe, which an Allocation's bars use too), or below 480px of
main in a popover anchored to the cell — the design system's smallest, xs 240
wide — kept inside the builder's frame while it fits (east-ui-components'
`frameBounds`, #1393). Its bounds are made as Zag
places it (`boundary` a function): Zag copies the positioning it is given as
it renders, which would keep what they read before the popover was there —
the page's.

- **Which cells.** At the Plan's finest zoom, a bucket holding one of the
  position's own values — written at that value's date, so it replaces it —
  or none, written at the bucket's start; every bucket in the window draws a
  cell then. At a coarser zoom each cell is a summary of the values beneath it
  and takes none: its tooltip (`data-plan-note`, said by the overlay's label
  tooltip) says to zoom to the finest, and a double click, Enter or a tap
  below 480px zooms there about its period (`resolution.set`'s `about`: as
  many of the finest as its preset shows about the cell's middle,
  `presetAround`), focus landing
  on the row's cell at the period's middle (`PlanTypingStore.focusOnZoom`,
  `takeFocus`). The zooms are the slice's — its resolution segment's and the
  one the axis opens at (`planZooms`) —, so a Plan without a slice types at
  the one resolution it shows. A parent's position drawing its children's
  subtotals takes none; a bucket folding several values takes none, its
  tooltip naming the resolution they take one at and the Plan's zoom showing
  them apart, where it has one.
- **The look.** A cell taking a number wears a faint well inside its edges,
  about a paper step of ink (`tableCellText`'s `::after`), the column's rule
  around it and the row's wash through it, and an input's edge on hover; a
  summary — a parent's subtotal, any cell at a coarser zoom — stays plain.
- **Keys.** Enter, F2, a double click or a digit opens it (a tap below 480px).
  Enter writes, focus going back to the cell, whose ring is the input's, drawn
  inside it (`tableCellText`: a ring outside a cell as high as its row is cut
  by the row); Esc cancels; a blur writes. Tab and Shift+Tab write and move
  along the row; ↑ and ↓ write and move to the mounted rows above and below
  that take a number at the bucket (found in the DOM: `data-typed`). The
  number field's own stepping never sees them (a prevented key).
- **The text** reads through the position's format (`readTyped`: a percent's
  `82` or `82%` is `0.82`) in the Sheet's grammar; a whole position refuses a
  fraction, in the Plan's words under the field.
- **What it writes** is the session's `value` gesture (`typeValue` on the
  editing hook), one step labelled `Set <row>, <bucket> to <value>`: over rows
  read lean, the row is read whole first, and the preview moves every
  subtotal above it.

Tests: `plan/frame/plan-typing.dom.test.tsx`, on e3, over the ledgers; type
with `fireEvent.input`, as the Sheet's tests do — the field takes no change
event. Only a browser lays the input out: the showcase's `plan-nested.spec.ts`
holds it at its cell's width and its row's height in the table's numerals, and
below 480px its popover under the cell, inside the frame.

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
timeline labels its period and steps it as every layout does (ruled 9 Nov
2026); Today brings the now line into view even if the persisted date was
already today. Do not duplicate the
current date as detached toolbar text. Counts remain a separate folding item.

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
including nested parents. Where parents nest two or more levels deep — halls,
their lines, the lines' presses — the toggle is a level stepper in its place
(`shell/Toolbar.tsx`): Fold a level and Open a level either side of a chip
naming the level the canvas is open down to, whose menu goes straight to any.
A level is what a number of open depths of parents shows (a top-level
parent's depth is 0): every parent folded, the top rows; each fold opened, the
rows beneath; every parent open, the rows beneath the deepest. The depths are
counted from the rows the canvas draws — a block the viewer switches off in the
Series tab adds none (`frame/hidden.ts`' `drawnRowsOf`, the one filter the
canvas and its controller read) — and never read for, so the levels may grow as
deeper parents are read. Over a paged source what each window's rows showed
when it was last read stays known as the window leaves (the controller's
`levels`), so a scroll away from the deep rows neither shrinks the menu nor
turns the stepper back into the toggle, and a window read again — at a new
revision, which a source the canvas composes over another names at every read
of its cells — shows what its rows have now. They start again only where the
windows away may hold other rows: another source, or the same one deriving its
rows another way (`pagedSourceEquivalent`, the driver's own test); another
narrowing, window size or count of entries, as the driver's record of its
windows does; its blocks laid out another way — a section gone, or another in
its place — a window being kept by its block's place (`sameLayout`, what the
driver lays its own windows out again by); the pick showing other series; or
other rows hidden — never a new reading that hides the same rows
(`sameRowsHidden`). A pick's switch moves its state's version before it moves
the rows, which are made again at the next revision the driver reads (the
nested series' wrapper and the event kinds' name the pick in theirs): the
levels start again there, and from the write until then the rows held are the
last pick's — each window shows its levels while it is drawn and none is kept
once it leaves, so the toolbar, told of the write first, never takes them for
the new pick's. A window is kept past leaving only once it has been read since
the levels started (the driver's `landedAt`): rows standing in from the
revision before, gone before their window is read, leave nothing. The view a
result leaves standing while another is read (the driver's `replacing`,
`standing`) is never taken for the new one's levels. Over lean rows (#1847),
whose windows hold only the rows that show and those beneath them, the levels
there are come from the seam's `lazy.levels` instead (e3-ui's
`planSeriesDrawn`): each depth of the rows the canvas draws, by the series
drawn there and the series each nests under — a `kinds` case drawn `row:
false` adding none, a series switched off in the Series tab left out — so
with every parent folded at load the stepper counts and names the levels a
whole build's rows give, and Open a level opens one level (the controller's
`levelsNow`, worked out again only as the seam's answer moves; with no seam,
or below 480px, it is the controller's `levels`). The two differ where the
series nest deeper than any row: a depth no row fills is a level there and
none in a whole build — every parent the rows hold open, the chip names it,
Open a level off — and a depth where a series that holds no rows beneath it
stands beside another names no one series there, so the chip says its number.
A level is named by the title of the one series the rows it
shows belong to — `Halls`, then `Lines`, then `Presses` — which the root
carries for every series, the library's Series tab or none (`seriesTitles`,
e3-ui's `planSeriesTitles`); one no single series names, or one another level's
name would repeat — a series nesting under itself — says where it is: `All
folded` first, `All open` last, its number between them (`Level 2`). Of a
series list known only as the page runs the root names each series whole, so
the levels of the series nested in them, of a `views`' members and of a
`kinds`' cases are numbered, where a list written in place names them. The chip
says how far the canvas is open as the rows held show it — one more than the
depth of the deepest parent open with every parent above it open — so it
follows a parent folded by hand; with every level the rows held show open and
deeper ones seen in windows that have left, those windows are read as they
would draw now — the skeletons their bands are measured from, under what the
viewer toggled, what was left standing and what each row declares (the paging
driver's `openSeen`) — never guessed: parents folded by hand or by their
declaration there are not said open. So too of a view over rows not read yet,
which holds no parent: the stepper stays in the toolbar there, where the
toggle, which acts on the parents held, draws only with one, and a level
pressed there stands for the rows read next. Over lean rows, where every
level the rows read have shown is open and the series nest deeper, the deeper
levels are as what stands has them: a window waiting to be opened holds its
rows a level short, and a level may be one no row fills.
What a level leaves stands as the toggle's
does (#1777), by each parent's depth (`PlanStore.standing`, a number of open
levels; `standingFolds`): a parent read later arrives at it, a value's first
frame draws it so (the canvas's model carries each parent's depth,
`planLevelDepths`), one the viewer toggles keeps its toggle until the next
level, and it is kept under the storage key with the folds. A level sets the
parents whose windows have left as Collapse all and Expand all do — each the
viewer toggled or that declares a fold, at the depth its window showed it (the
paging driver's `depthsSeen`) — so a bound `ui` state, which holds no level,
draws them so after a remount; a toggle of a parent no window of this result
has shown goes, as Collapse all and Expand all take every toggle for their
own, and the parent arrives by its depth when it is read. In the toolbar's
row it takes only the room the toggle had, so every other control stands as
it does beside the toggle at every width (ruled 2 Dec 2026): its whole form
gives way before every other step of the row, the rail's and a key search's
box included (`PLAN_RANK.levels`, below `SEARCH_BOX_RANK`), to its two
buttons, no wider than the toggle's words, which stand where those stood;
where the toggle keeps only its icon the stepper is that icon, Expand all or
Collapse all; and on a time axis's last step it joins the date navigator's
View whole, as the toggle does (`plan-toolbar.dom.test.tsx` holds every other
control to its form beside the toggle). Apply the change atomically,
preserve selection and drafts, and retain overrides for evicted pages. Do not
relabel the old Group/Resource grain selector and leave its different behavior
underneath.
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

`BuilderFrame.loading` is for cold load only (#1398, CL5): a builder's first
read, before anything it shows has landed — the Sheet's and the Plan's paged
rows too. A period step, a narrowing or a new revision never covers: it keeps
the toolbar, panes, selection and Save live, and passes `BuilderFrame.busy`,
which puts `aria-busy` on main while the footer's loading line says what is
read. The frame owns one Chakra Skeleton surface and
its loading slots in the `builderFrame` recipe. Keep its real regions mounted
and measured underneath, inert and hidden from assistive technology; cover the
whole frame rather than letting its toolbar, library and grid appear separately
— all but a `liveFooter`, whose loading line carries the pulse.
The first resolved window also waits for the mounted content's fonts after
layout measurement. Suppress initial pane-width transitions while covered.
Do not use a fixed timeout or a skeleton sized from partial content. Subsequent
loading keeps the frame, canvas, sessions and drafts mounted. Errors leave the
loading state and show the existing error treatment.
Keep the loading surface dense: body placeholders sit at the component's own
row pitch (`BuilderFrame.loadingPitch` — the Sheet's density's, the Plan's row
geometry, the Allocation's 36px rows, the Calendar's hour), each a 12px bar,
all in the shared recipe, so the skeleton matches what it covers.

The Sheet and the Plan draw the rows they have not read as the shared
unloaded run (east-ui-components' `UnloadedRun`, #1398, CL2; `SheetRunRow`,
`PlanRunRow`): rows at the rows' own pitch where the run meets the view — the
Sheet's with its gutter, its columns' rules and a flat sheet's real row
numbers, each cell its column kind's shape; the Plan's with its label bars and
one skeleton bar across its plot under its grid and now line (#1764) — one item of the virtualizer
however long the run, and to the grid one row, its one cell across it, busy
while its windows are read — under the Sheet's lens, while the lens reads its
stretch (`RecordLens.reading`), never one it is not reading, far from the view
or still to be placed, which the footer's line never names either. The Sheet keys a run by the elements it stands for
(`band:<at>:<from>-<to>`), so a run that comes to stand for others — a window
landing beside it, or leaving it — is another item and never keeps the height
the frame measured for the last: on a fractional device pixel ratio a run
measures off its estimate, the virtualizer keeps that height by its key, and
keyed by its side alone a far drag's rows landed a window away from where
their placeholders stood (`sheet-far-moves.spec.ts`). Its pitches — a row's, a
group's band's and a sub row's — are on the device-pixel grid the frame
measures and places its rows on (`devicePixels`), as the Roster's and the
Calendar's row floors are, and so are its runs, its lens's stretches and its
estimates, so a row measures as it was laid out: at a fractional device pixel
ratio a row at a CSS pitch measured a fraction of a pixel off it, kept by its
key — the rows read as a sheet opened leaving the run for a band as a far
drag came to rest took theirs with them, the row at the view's top moving up
6.6px at 110%, and under the lens every row and stretch that mounted was a
compensation of the scroll the view could only round, the view creeping as
the narrowing's rows landed. On the Plan and a flat sheet that row sits at its
first row's place and counts as the rows it stands for, so the grid's
`aria-rowcount` is every row, read or not (CL12; the Plan's `gridPlaces`). A
failed window is said once, in its run's first
row in view, with Retry (CL11). No caption sits in a gap. They read on intent
(CL6): the window under the view once the view has dwelt 100 ms over a run or
slowed below a viewport per 200 ms — by how far it travelled, never where it
ended, so a view sent far and straight back is still on its way
(`VirtualRows` reports such a scroll at rest) — two windows ahead the way it
travels and one behind (`travelOf`). Both drivers, the Sheet's
(`sheet/paging.ts`) and the Plan's (`plan/controller/paging.ts`), do it through
one windowed part (`shared/windowed.ts`): the windows read once each, their
failures and the revision's stand-in — and, while a far key's view stands in,
the windows it drew kept standing in for themselves across another session's
write (`WindowStore`'s `keep`), so putting that view back never draws it as
runs not read — the run around the view and the bands
either side of it, the element a band's report names, a failed window's span,
the demand at rest, the first window, a jump's pin and Retry. The
footer's line and the frame's `busy` follow the windows the view shows, never
those read ahead of it — from the moment the view shows them: the view on its
way over rows not read, or resting there before it has shown the intent their
read waits for, waits for them already, so the reveal clock runs from its
arrival, never from their read (both drivers' `viewLoading`: a window the view
shows neither in nor asked yet; under the Sheet's lens, which hears the view
only at rest, the frame's every report of a stretch in view it has not read).
An empty message, a zero count, `No rows`, `Backlog
clear` or the Sheet's insert strip shows only once a completed read says so
(CL13): until then its slot holds a placeholder — the Plan's narrow tail its
placeholder cards, its Backlog `…` over placeholder cards. A Backlog tab's count
says `…` while what a narrowing hides of it is still counted, too — a cold load
with a narrowing restored draws `Backlog …`, then `Backlog 1 of 8`, never a bare
`Backlog` between (#1424; the Plan's and the Calendar's, each tested by every
state its tab is drawn in). Over a paged source the narrow Plan's tabs count
the source, never what has loaded (ruled 27 Oct 2026, "Exact where it can
be"): Rows its own count, as the rail counts it, and Measures the chart rows
it makes — its count times what each entry makes across the paged blocks,
beside the chart rows of the blocks no entry makes — where every entry makes as
many, as each block says of its series (the IR's `charts`: a chart series' one,
a views entry's chart members, a resource's chart series the
viewer shows), and `not counted`, as the Plan's event counts say theirs, where
a `match` or children decide it by entry; `…` while the source has not counted
itself or a new narrowing's rows are read (`plan-narrow.dom.test.tsx`). The
Rows list's `N more rows` counts the source the same way: the rows read and
not shown yet, and every one the source holds past them (its run not read
after the rows, `PlanNarrowPaging.beyond`), `…` while the source has not
counted itself or where the list is a group's rows running past the windows
read; and a tap past the rows read asks for the next window at once, its
cards coming as it lands (`plan-record-slice.dom.test.tsx`).

A period builder — the Roster, the Calendar, the Allocation — draws its
period through one read state (`shared/loading.ts`' `periodRead`, #1398):
the period as read; a period not read yet — its geometry and what is known
without its read at once (the Roster's people and dates, the Allocation's
lanes, slots and resources, the Calendar's own grid, never the old period's
events under its labels), a placeholder where its content goes, unseen at its
footprint until the frame's one reveal clock says so (`LoadingReveal`), which
the footer's line keeps too, and a region whose items have no known place
washed (`LoadingWash`) — a timeline row's plot taking one skeleton bar across
it instead (`LoadingRowBar`, #1764); or one whose
read failed — its geometry, its cells blank, the failure said once, as a line
in its first row in view (`LoadingFailedLine`: the Roster's first person's
days, the Allocation's lane cells or Table row, the Calendar's timeline row
and agenda) or, where no row can hold one, a box at the grid's top-left in
view (`LoadingFailedBox`: the Calendar's time and month grids), and on the
footer's line — never a "… unavailable" status over the grid. A period not
read gives no issue and counts nothing (`…`); a true empty is said once, only
after its read (the Allocation's `No bookings on …`, `LoadingEmptyLine`). The
Issues list shows a placeholder until the period's rows and the check's record
are read, its count unsaid, and never says there are none (the Roster's and the
Allocation's inspector, over `read`). The toolbar's status, issues, history and Publish hold their slots from cold load
(`heldToolbarSlot`): unread, the status and the issues are placeholders, the
history as the last period read had it, and Publish in its slot, off,
wherever it cannot publish; the rail's summary keeps a narrowed source's place
while its count is read.

The Calendar's timeline shows the period chosen and scrolls only within it
(ruled 9 Nov 2026, over the moving window of 25 Oct), as the Roster's grid
shows its week (`calendar/timeline.ts`): a Day, a Week or a Month, laid out
from the period's first day to its end, each day at least its period's own
width (`timelinePixels`: 1,920px at Day, 216 at Week, 40 at Month) and wider
where the view leaves room beside the resource column (`timelineDayWidth`),
so a period narrower than the view fills it. A scroll never moves the period,
and nothing past its ends is drawn or read: only Previous and Next, Today, a
date picked and a pick of Search Records move it. The view opens its period
once, as the timeline mounts and as its period changes — at Day on the
working hours, at Week and Month on the view's date (`timelineOpensAt`) — and
keeps where it is along the period across a step, a date picked and a
resize; Today brings the now line a third of the way across, and a pick
brings its event's time to the middle. A step to a period not read yet holds
none of the old period's events, as the grids' and the agenda's do: their
columns, and the timeline's days, are another period's. A row's plot fills
its row, as tall as its lanes or its head makes it, and its lanes' bars are a
block in the plot's middle, as far from its top as from its bottom — 7px each
side where the lanes decide the row's height — its shade bars a lane's bars'
height in the middle too (`timelineLanes`, `--calendar-bar`;
`calendar-timeline-bars.spec.ts` measures it, a head made taller included).

The Schematic (#1398) keeps what it drew while a read is in flight: its last
complete drawing, and once it has settled once, a kind's rows as they land,
before their details — each a row drawn before keeping the details it had,
each new one carrying the card roles its details give (`drawn.ts`' `pending`,
from its kind's `roles`). It washes what of the view a kind read by area has
not drawn (`LoadingWash`): each such kind's window whose rows or cells' counts
are in flight, less the reach its drawing holds (`area.ts`' `unreadArea`), in
a layer under the grid, the paint and the cards that follows the camera's
variables (`boxCss`), so what is drawn shows over it. A card draws a
placeholder in each role its details give until they land (the shared `fill`
shape in its dot and its meter's track), the painter a marker whose status is
unread so (`statusUnread`) — hearing the reveal clock through a ref, never a
render of the canvas — and the inspector the fields of a row it has not read
(`Form`'s `pending`). A kind's failed read is said once on the canvas — a
`LoadingFailedBox` with Retry at the top-left of the area it could not read
in view, or the canvas's for a kind read whole — and on the line, never in a
banner; a followed source's failure and a session's keep their banners, as
every builder's do. While a new narrowing is read — a kind's rows, or the keys
a source the frame follows shows — what the canvas drew under the last stands
in (CL8, the loading design's retained card): kept (`data-schematic-stale`),
its grid's rules dashed in the strong rule and its words, the cards' and the
painter's, in the third ink, every item's edge, dot and bar as it was; and
retained, as long as a followed source's new narrowing could not be read too:
`aria-disabled` but while a failure is said on the canvas, panning and
selecting, and taking no edit by any route — no Move, Connect or re-target
starts, no drop lands, and the editing's `available` and `record` refuse Del,
a card's ⏎ and Details — until it lands, the look lifting in the commit that
lands it.

Never stretch a few thin text bars
through a tall host with `flex: 1` on each row. Spare body height stays empty;
short hosts clip the placeholder list. Assert row height and placeholder-to-row
height ratio at desktop and phone widths, not merely skeleton presence.

Calendar waits for every requested event source and configured backlog; Roster
waits for the week's reads — its duties, its own row and its targets — and the
Allocation for the day's (`RosterDataReader`, `AllocationDataReader`). An
unresolved read is not an empty week. Keep these states distinct from a
confirmed absent record and from background refreshes that still have usable
data. Do not hide a missing read behind targets-only content or a zero-event
count. Test deliberately delayed
pages and fonts, retained canvas identity, equal loading/loaded frame dimensions,
no accessible controls under the skeleton, and the first visible layout at
both desktop and phone widths.

Calendar tracks page arrivals in its window reader, a component of its own
outside the frame (`CalendarDataReader`, #1343). Keep the displayed window
stable while partial results arrive: the reader must keep advancing without
rebuilding the toolbar, library and canvas for every page, and it hands the
frame its read only when what the frame shows moves. Loading, errors and the
next complete window still update the frame immediately. It reads in two
tracked reads (#1398): the window — every kind's events, a kind narrowed
through its source its window's rows alone (#1424) — and the backlog of every
kind no source narrows, apart, asked over no window; its first read lands
whole, the frame hearing of neither until both have. The drafts every kind's
seams are given are the shared reader's (`cells.drafts`). Every kind is counted before one of its
events is read (#1424), by the shared schedule reader through the Calendar's
adapter (`calendar/cells.ts`), in the same component: within
`SCHEDULE_EVENT_CAP` over the window the window's read reads it — once its
count there says so (`scheduleWithinCap`), never by what the reader last
decided — and past it none is read or drawn but its drafts and the events
selected there, read by their keys as the inspector reads them, so a pick of
Search Records goes to its event and draws it where it is, the window still
unread (#1398). A view that lays
its resources out — the timeline's rows by its period, the Resources view's
columns by the day — shades each resource of a kind such a kind is placed on
from the kind's source's summary, the Plan's booked-vs-free bar along each
period (`calendarBuckets` cuts the window into whole periods as e3 tiles
them), or hatches it where no summary divides the period; the banner says how
many events there are and where they show; and every figure that would count
them — the toolbar's count, a day's, a resource's booked hours — says they are
not counted (`shared/schedule/words.ts`' `eventsNotCounted`, the Plan's footer
words too), never 0. What the reader read is held with the window's read
(`CalendarData.cells`), so the frame hears of it only as it hears of the
window, whole.

A resource kind may be paged (#1424, `Calendar.resources(Data.bindPaged(…))`):
its resources come a window of 200 at a time (`calendar/pages.ts`), read in a
component of their own (`CalendarPagesReader`, over `shared/windowed.ts`'
store) around the places the views report they show — the timeline's rows by
`VirtualRows`' `shown`, a run under the view's centre by the px of it there,
the Resources view's columns by a range of its own (`COLUMN_OVERSCAN`, a 100
ms dwell) — to a store only that reader and the window's read hear
(`createPagedDemand`), so a scroll renders no frame. The views lay its places
out as stretches (`pagedSegments`), never a line, a column or a grid track a
place: on the timeline each held window's resources are rows and the places
between not read yet are runs — the shared unloaded run (`TimelineRun` over
`UnloadedRun`), as the Plan's and the Sheet's rows not read are: one
virtualizer item however long, at its first place's position, its rows drawn
at their pitch only where it meets the view, keyed by the places it stands for
and their pitch (`run:<result>:<from>-<to>@<pitch>`, a failed window's
`failed:…`), so a window landing inside one makes other items — and a view
resting in one rests on the place there (`useRowAnchor`'s `runs`, which
`VirtualRows` anchors its scroll on too). The Resources view makes each column
as it draws it, by its place, and places it at its own offset
(`--calendar-column-at`) in a content box as wide as every column, drawing
those around the view alone. A window whose read failed is a run that says so
in its first row in view, or a box at the grid's top-left, with Retry; and the
footer's line reads the kind's windows (`pagedLoadingLine`, `Loading presses
401–600`). A count, a
revision or a narrowing of the kind that throws is the source's failure, as the
Plan's and the Sheet's drivers take one: caught inside the reader's read, it
ends the cold load and is said on the line with Retry (`Couldn't read
presses`), the windows it fails said where their places would be — a window
failed before the count is known laid out whole. An event kind
placed on it is read a cell at a time where the view lays its resources out,
by the shared reader through the Calendar's adapter (`calendarCellsPaged`,
`calendarCellSpan`: the first and the last held row among the places shown,
standing while the view shows only places not read): the blocks of fifty
around them by the tiles the window touches, every cell's searches in one
request and the missing cells' entries in one more; a row whose cells have not
landed draws its skeleton bar (#1764) — a Resources view's column the wash —
busy, and its booked hours a placeholder
(`drawnRows`), and while those cells are read — the wait that follows their
windows' as the view reaches resources not read yet — the footer's line says
the events read, as the Plan's does (`Loading print job events…`, the shared
reader's `reading`: a read in flight, never one that threw), and main is busy
(retest C7). The time grids and the agenda count such a kind over the window
first, as any other. e3-ui refuses such a kind read any other way, naming the
series and the summary index to declare. A source of the slice named after the
paged kind's slot narrows its windows themselves: a new narrowing is a new
result, the last view standing in, retained, until its windows land, and the
frame follows no such source (`followedSources`). The inspector's resource
Chooser over the kind is the shared key search (`calendar/chooser.tsx`'s
`PagedChooser`, through `FieldForm`'s `renderControl`): it seeks the kind
through its paged read by key and lists the windows it lands in, each line the
resource's name and its meta, leaving out what the kind's source of the slice
hides, as the other Choosers leave out what the rail hides (ruled 27 Oct
2026) — which of each page it lists the choices hold asked of e3, a request a
page (`recordSliceWithinAt`), the rest dropped but the resource the field
holds, an event's own; a step onto one they hide picks nothing, and its count
is the kind's, searched whole by key. Its box names the resource the field
holds by the windows held, else by the resource's own row, read by its key
through the kind's own read (`byKey`), so a narrowing that leaves the
resource out of every window held never turns its name into its key (retest
C6) — its key only while that read is in flight. An event — drawn, or its
Backlog card — names its resource by the windows held, else by its key
(`model.ts`' `resourceLabel`), reading nothing for a name. A new event takes the resource it is dropped on or chosen;
with none chosen it lands on the first resource of the windows held free then,
as a kind read whole lands on its first free row (`actions.ts`'
`firstResource`) — free only where its events are read: the cells reader's
`drawn`, where it reads them.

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

### Keeping place, seeking and drawing only what moves (#1398)

A collection keeps where its view rests by its top row's key and the px into
it — never a pixel offset of the whole — saved as its scroll settles and brought
back once its rows are laid out (`shared/schedule/row-anchor.ts`' `useRowAnchor`
over `VirtualRows`' `onAnchorChange` and `restoreAnchor`): the Roster's People
rows and cards, the Calendar's timeline and the Allocation's Table, as the
Sheet's and the Plan's are kept. A Plan whose view rests over rows not read — a
run, or a failed window's band — keeps the element under its top and the px into
that element's window, read off the band as it was drawn (the paging driver's
`unreadPlace`), never the run's key, which names only its side and stands for
other rows by the time a remount draws it: the remount opens that window where
it is (`openAt`) and puts the view back on it once it is in, its rows or its
failure's band (`plan-persistence.dom.test.tsx`). A place saved against a
longer source — its row's window, or its element's, past the end of one that
has shrunk since — opens the last window and settles there, on the clamped
index (the controller's `openedWindow`); whatever the window opened for it
brings — no row of its own, or blocks laid out anew — the place settles once
that jump has, and a source counted empty settles it at once, with nothing to
put back: never left waiting with nothing saved again, to send a later
narrowing's view to the row saved under another. A narrowing keeps the Sheet's anchor row by its
key where the narrowing holds it — drawn already, or sought where it is as a key
search's jump is, and put back once drawn — and else starts at the top; the
Allocation's Table keeps the line its view rested on so too, once the
narrowing's rows are in (`useRowAnchor`'s `narrowing`: the board's narrowing as
text, the bookings' own choices and its lanes', resources' and requests'). A
bounded Plan keeps the row at the top of its view across a new narrowing of its
paged rows, the `rows` source's (#1344), by its key
and the px into it where the new rows' first windows draw it, and else starts
at the top, telling the paging driver nothing of where the view rested
meanwhile; it seeks none, a narrowing's searches running in its index's order. The
Calendar's time grid keeps the hour at its top across a step, a layout and a
remount (`gridHour`), never back to the morning, and Today brings the now line
into view a third of the way down, on today too. The People rows' estimates are
their kinds' real rows, measured from the first mounted (`useRowFloors`, on the
device-pixel grid, `devicePixels`), and every row anchors, so a jump past rows
not drawn stays where it was put as they mount — never pulled back.

PageUp and PageDown cross a run not read in the Sheet and the Plan: fetch, then
move — the window a page on asked for and the ring, or the focus, landing a page
on once it is in (the Sheet's `seek.step` with its `page`, the Plan's `page`
intent), never at the loaded edge — as Home and End do for the source's first
and last rows. In the Plan the focus waits on the row it set out from, never on
the run, and the view where it is (`root/keyboard.ts`' `fetch` and `edge`
moves), ↑ and ↓ past the rows read the same; Home and End read the far window
where the view is, pinned as a key search's jump is (the controller's
`jumpToEdge`). A key whose jump takes the rows shown off the run — Home and End
to a far end, the Sheet's ⌘Home and ⌘End — never blanks them: they stand in
where they are, retained (CL8), the focus or the ring where it was, until the
far window is in — the Plan's paging snapshot `standing`, the Sheet's driver
`held`, the windows they were read from kept in the cache meanwhile — and the
far rows are then drawn with the focus or the ring on their first or last row
in the commit that draws them, before paint: `VirtualRows` serves a scroll
request in a layout effect, and the Sheet lands a key's move in one. A step or
a page into the window beside the run keeps its rows drawn, live. The focus
moving on, or a gesture on the ring, meanwhile puts the rows back as they were,
nothing read again for them (`plan-far-moves.spec.ts`,
`sheet-far-moves.spec.ts`). Under the Sheet's lens the keys cross the stretches
it has not read the same way, through the lens's jump: its ends are its own
(`lensEnds`, the bands past the rows it draws), ↓ and ↑ go into the nearest
stretch past them, a page crosses into it at its edge — the lens's rows are no
run of elements — and ⌘End and ⌘Home go to the narrowing's last and first
match; the rows shown stay drawn, live, while the lens reads there, and the ring
lands once the stretch it lands in is read, the lens's view put on its row so
what it read stays read until the frame reports where it rests. A Plan's move
that waits on rows not read goes with the rows it set out among: a new result
— another narrowing, or another source — drops it and the focus owed to them
as the stand-in is drawn, or at the latest as the new rows are (the canvas
watches the narrowing and the source its rows belong to, as a first window can
land before any stand-in is drawn); so does a far key's view standing down
without its window, and Home's or End's wait once the row it set out from is
gone (`resolveNavIntent`). A run that holds the focus — a click into it — hands it, as its
rows land, to the first of them the view shows whole, and a key pressed on it
waits for them and goes on from there (`wait`). Every key that moves through
the rows pressed while a move waits — on the run, on the surface owed the
focus, or on the row a step or a page set out from — waits with it in the
order pressed, and they go on in turn once the rows are in (`goOn`): three
PageDowns move three pages, none lost. A row leaving the grid with the focus
in it hands it to the canvas's surface before its element leaves the page
(`root/grid.ts`' `leave`, a layout cleanup), so an item a landing or the
virtualizer takes off the canvas leaves the focus on the surface, never the
page's body, not for a moment, until a
row takes it — a key that moves through the rows, pressed on the surface
meanwhile, waits there as it does on the run: a run a click focused leaves the
frame before its rows come when windows the page still holds land beside it as
the view comes to rest — and the rows landing never move the view — the browser's own
scroll anchoring, which anchors on the focused run, is off where `VirtualRows`
anchors (`plan-run-focus.spec.ts`). ↑ and ↓ on a person's name in the
People grid step to the next person or the one before, past the groups' bands
and their agency requests, selecting them and focusing their name, its ring
drawn.

A scroll draws only what it brings into view: `VirtualRows` draws a mounted row
again only as its index or `renderRow` moves, so a builder keeps `renderRow` the
same function while what its rows show holds, and a row drawn again only as what
it shows changes is a memo whose props hold — the People grid's rows and days,
its week's duties indexed once by person and day, its Library's cards made once.
A frame drawn again at each of its builder's commits — the Plan's, as a far
jump's window and then its rows' cells land, several commits a landing — hands
its toolbar the same items while what they show holds: the Plan's items
(`shell/Toolbar.tsx`' `usePlanToolbarItems`) are each made again only as the
facts it reads move, never the chrome, which is new each render — the date
navigator's from the window's own (`PlanTimeNavigatorWindow`), the history's
as the history's version moves (the canvas's `historyProps`), the events'
selection read from the rows as it is asked (`selectEvents`) — and the
library reads the plan recipe's styles made once (`useSlotStyles`), so a
landing draws and measures nothing of the toolbar again and works out no
recipe's styles (`plan-landing-draws.dom.test.tsx`).
The Sheet's parts are one object made again at every render of
`SheetProvider` (a hover, a key, the frame's width). The inspector's reads
(`useSheetInspect()`) and the rows as a host's chrome reads them
(`useSheetEntries()`) are each one object while what they hold holds, in a
context of their own (`sheet/index.tsx`), so a part that reads nothing
else — a host's Details and its form, the inspector's tabs — draws again
only as they move (a hand test, 8 Dec 2026: a form of some sixty fields
drawn again at each cell the pointer crossed held each frame some 70 ms).
`record/inspector-quiet.dom.test.tsx` holds it as the pointer crosses the
grid's cells and as the inspector is taken to the frame's whole body and
back.
The Calendar's timeline virtualises its resources' rows in their groups, and
draws each row's events in the period, every one (ruled 9 Nov 2026), as the
Roster's week draws its duties, so a scroll along the period draws none of
them again. An
event's block is a memo of what it shows (`calendar/views.tsx`' `EventBlock`,
`sameEventBlock`): its facts — its selection ring, its overlap mark, its draft
and the optimiser's marks, its drag handle and edges, a pick's reveal, the
window it is clipped to and the handlers it calls (`eventFacts`, each made once
while what it reads holds) — where it stands, and its event as East compares
it; so a step draws only the events it brings in, each
once — a bar guesses which of its parts fit from the box its plot gives it
(`size`), less what a bar the browser laid out showed its measure takes off
its box (`chromeOf`), never the recipe's rule and padding repeated, so its
measure keeps the guess — and a period read again draws none it holds as it
was. A block is measured as the browser hands its box over, once it has laid
the frame out — the views' one ResizeObserver (`BlockBoxes`), every fit a
delivery moves applied in one render before the frame paints — never in the
commit that mounts it, which forced the new blocks' style and layout before
the frame laid them out. It draws plain elements of its slots' classes (east-ui-components'
`useSlotClass`), never Chakra's styled elements, which work their styles out
again at every element they draw: a month of a busy timeline mounts a
thousand blocks — and the footer's legend draws its kinds' icons so too, the
rail drawing again at every step. A row's
plot draws its shading — its weekends, its hours off — once while its bands
hold, of the shade slot's class (`PlotShading`), so its events moving draw
none of it again. A row's events take their lanes once a read, and a time
grid's column's as it draws them, each lane searched by its events' starts
(`shared/time/lanes.ts`' `packLanes`), never the event's cluster swept for
every lane it stretches over: a year-long reservation joins a press's every
job in one cluster, and the Month's whole-day spans join more.
An event keeps its handle, its edges, its draft and its marks through a read in
flight (the views' `grips` and `editing`). The board is held back only while
what it shows is another view's (`shared/view-read.ts`): other choices of the
period standing in, a resource kind's narrowing resolving, a paged kind's last
view. Retained content then refuses the gesture itself — the shared drag
sensors pick nothing up inside the `aria-disabled` main — and the commands are
withheld meanwhile, so no read draws every event off and back on; read again
as it stands, after a Save or another session's write, the board is live; the recipe draws a retained event inert to the pointer, the
default cursor over it and its edges rather than the grab and the resize ones
(the `event` slot's retained rule); where the read failed, main takes the
pointer for its Retry, and the events carry no handle. Its ruler
sticks only the captions about where its view starts (`shared/time/ruler.tsx`'
`TimeRulerRow` over a store of where the view starts, which the timeline
publishes as it scrolls and the ruler's bands alone read): in each band the
caption of the period the view starts in stays beside the resource column, and
its neighbours either side are sticky too, so a scroll the compositor draws
ahead of the page finds the next one sticky already; every other caption
stands where its column starts. A sticky caption is a layer of the
compositor's own, and a band of them, one a period, was most of what a frame
of a scroll spent compositing (`calendar.spec.ts` counts them). Its scroll
draws nothing else: the navigator's label, the count, each row's hours and
the overlaps are the period's, as every layout's are — a row's hours its
events summed once a read, as they are first said (the views'
`TimelineLayout`); the navigator and its popover drawn with their styles made
once for the theme (`useSlotStyles`, `shared/time/navigation.tsx`,
east-ui-components' `SliceEditPopover`), never their recipes' slots worked out
again.

A kind read by its cells (#1039) over a paged kind says which resources' rows
draw what is known of them (the shared reader's `drawn`, through `usePlanCells`;
its `reading` only there, where rows wait on it): a row whose cells never
landed — before the first read, or scrolled into view — or are on their way over
a range they were not read over, a window moved, draws the shared skeleton bar
across its plot under what it holds (`LoadingRowBar`, #1764), busy, on the
Plan's one reveal clock, and the footer's line reads the
kind (`Loading print job events…`); a read again over the same range, a commit's
or another narrowing's, leaves the cells standing in, retained. A window the view
shows and then its rows' cells are one wait: what the view showed at its last rest
that is not read yet — a run on its way, rows whose cells have not landed — keeps
the line and main busy between the two reads (the canvas's `viewAwaits`), which
the cells are asked only once the view has said which rows it shows, so the
reveal clock never sees two waits each too short to say. That wait is the
canvas's view's alone: below 480px the narrow list, which reports no range,
waits on what it reads as the driver and the cells' reader say it, and what the
canvas last waited for goes as the Plan narrows — kept, nothing would report it
over again, and the line would say a read none is making.

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) — east-ui lib-level overview.
- [`../east-ui-components/CLAUDE.md`](../east-ui-components/CLAUDE.md)
  — general renderer patterns (memo, useMemo, interactive-state).
  **All of those rules apply here.**
- [`../e3-ui/CLAUDE.md`](../e3-ui/CLAUDE.md) — the IR types this
  renders.
- [`../../../../docs/conventions/EAST_TS_INTEROP.md`](../../../../docs/conventions/EAST_TS_INTEROP.md)
  — `isValueOf`, `compareFor`, `variant` rules for the East-value
  preview path.
