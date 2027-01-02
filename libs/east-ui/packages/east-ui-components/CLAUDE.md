# East UI Components

React rendering layer for East UI types. Converts East variant/struct
values into Chakra UI v3 React components.

## HARD RULE: East values through East

An East value is printed, read, compared, ordered, collected and typed
through East's utilities — never a JavaScript stand-in — and tested over
real, decoded East values. `make lint` runs `east/east-rules` (the
host-value rules) over source and tests and fails on a JavaScript stand-in;
[`EAST_TS_INTEROP.md`](../../../../docs/conventions/EAST_TS_INTEROP.md)
§7–§11 names each utility and the rule that enforces it. In short:

- print with `printFor(T)`, or the locale formatters for a person; read
  text with `parseFor(T)` and act on `success`;
- compare with `equalFor` / `compareFor`, and use `Object.is` only where
  you mean the same object (a memo, a cache);
- key a Set or Dict by a struct, variant or DateTime with `SortedSet` /
  `SortedMap` and `compareFor(K)`;
- type decoded values `ValueTypeOf<…>` and narrow on `.type` — never a
  `{ type, value }` cast or a `*Like` mirror;
- build variants with `variant()` / `some()` / `none`, in tests too, and
  assert over whole values (`toEqual(variant(…))` checks East's brand).

## HARD RULE: the design gate comes before any UI

Before a renderer, a recipe, a slot or a mock is designed or written here, go
through [`EAST_UI_DESIGN_GATE.md`](../../../../docs/conventions/EAST_UI_DESIGN_GATE.md),
in order: look the part up in the design system, mock it in the design
system's own styles, find the part that already draws it in that page's
renderer reuse map, and read one sibling that does the same thing in full.
This package holds most of the map's parts (`SliceEditPopover`, `FieldForm`,
`BannerView`, `BuilderFrame`, `Toolbar`, `HistoryBar`, …): a new React part,
slot recipe or piece of state comes only after the map shows none fits. Lint
refuses three things outright (`eslint/no-modals.js`, `eslint/icon-set.js`,
`eslint.config.js`): a dialog or a modal of any kind, an import of Chakra's
`Popover` outside the files `RAW_POPOVER_FILES` lists, each with what it
draws, and an icon from any set but Font Awesome's solid one. The rule's full
text is [`../../CLAUDE.md`](../../CLAUDE.md)'s first section. This package's
`eslint/` holds the rules both renderer packages run, each with its cases in
`test/lint/` (`inline-places.js`, `recipe-styles.js`, which e3-ui-components
runs, `no-modals.js`, `icon-set.js`), and `test/docs/reuse-map.spec.ts` holds
the gate page's reuse map to the code.

## Visual style

**Canonical design source: the East Design System**, an artifact in Claude
whose export is `libs/east-ui/app_design_system/` (see
[`../../CLAUDE.md`](../../CLAUDE.md) › Canonical design source). Do not
maintain a copy of its tokens anywhere else in prose — the theme is the copy,
and the token guard holds it to the export. It has no dialog, no command
palette and no modal: a confirmation, an edit and a picker are each a popover
anchored to the control that opened it (that file › No dialogs).

The theme (`src/theme/`, exported as `system`) holds one token for each
design-system token — `fg` … `fg.faint` (`--ink` … `--ink-5`),
`bg.surface` / `bg.canvas` / `bg.subtle` (the papers), `border.subtle` /
`border.strong` (the rules), `brandMark` / `brand.solid` / `brandPressed` /
`brandTint`, `status.pos` … (valence bases: marks, fills, edges) and
`fg.success` … (their text steps: words), `heat.1` … `heat.5`, the
`fontSizes` `label.*` / `body.*` / `title.*` / `num`, the radii, the focus
rings `focus` / `focusInset`, and the motion tokens — and
`src/theme/design-system.test.ts` fails, naming the token, when one drifts
from `app_design_system/tokens.css` and `tokens/*.css`. Recipes and renderers name these
tokens, never a raw hex, a raw palette step (`brand.600`) or a size outside
the scale.

**A computed place is written inline (#1440).** A position or size a
renderer computes — a bar's left and width, a row's height, a grid's
template, a clip — goes through `style` (or a CSS variable set there), never
a Chakra style prop. A prop mints an emotion class for each distinct value,
each carrying a copy of its element's recipe, and the page never removes
one: a canvas that zoomed or panned grew its style sheet by thousands of
rules a gesture (planNestedAll's Year zoom alone, 57,000), every frame's
styling slowed with it, and past about 262,000 rules Chrome applies no new
one, so whatever then draws at a new place draws unstyled. A value from a
bounded set — a token, a state's literal — stays a prop, and so does a
number passed through whole, which Chakra may read as a token (`w={10}` is
2.5rem). The lint rule `east-ui/inline-places` (`eslint/inline-places.js`,
its cases in `test/lint/`) refuses a Chakra style prop given a number worked
out as the component renders — a sum, a template, `Math.round(x)`, or a
local or helper of this code holding one — and the responsive suite's
`plan-geometry.spec.ts` holds planNestedAll's rule count still across zooms,
pans and strip drags.

| Target (from `libs/east-ui/`) | What it does |
|---|---|
| `make design` | Serves the design system's export (`app_design_system/`) on :5174. |
| `make test-responsive` | The showcase's responsive suite — where visual changes are measured. |
| `make east-ui-examples-html-all` | Snapshots every east-ui example to standalone HTML. |
| `make east-ui-examples-html-<key>` | Snapshots a single example (e.g. `east-ui-examples-html-disclosure/tabs`). |

Visual verification measures and looks: a visual change lands with a visual
invariant in `../east-ui-showcase/tests/responsive/`, computed styles measured
in the page, and before it is called finished it is screenshotted and the
screenshots read (see [`../../CLAUDE.md`](../../CLAUDE.md) › Canonical design
source).

**Reduce Motion.** Under `prefers-reduced-motion: reduce`,
`theme/global-css.ts` gives every element no transition at all
(`transition-duration: 0s`, `transition-delay: 0s`) and runs a keyframe
animation to its end at once, after its own delay. Never a short duration in
place of none: `transition-property` is `all` on every element that names
none, so any duration above zero makes a transition of each place a renderer
writes inline — a row window's `translateY`, a bar's `left` — and iOS applies
it a rendering update late, drawing a scrolled list's rows where their window
had stood until the scroll rests (found on an iPad, 1 Dec 2026). A delay
makes a transition by itself, its value held and then put where it goes, so
there is none either. Chromium draws so short a transition at once, so no
test here sees the fault itself; it does make the transition, and sends its
events: the showcase's `reduced-motion.spec.ts` holds that a change of an
element's place starts none, whatever the element asks for itself, and
`theme/reduced-motion.test.ts` the rule's values. What waits on a
transition's end is told of the viewer's choice itself, since no end
arrives: the Map makes its Leaflet map with Leaflet's own animations off
(`collections/map/leaflet-setup.ts`' `motionOptions`), or a zoom would end
only by Leaflet's 250 ms timer, a second press in that time dropped.

**Palette (#1091).** Brand is the default `colorPalette`.
`theme/global-css.ts` sets it on `html`, where Chakra sets its own `gray`.
A renderer passes `colorPalette` only when the East style names one, so a
part with none takes the brand. A part the design system draws neutral
keeps the gray palette in its own recipe, and a prop still wins over it:
- badge, tag, avatar, kbd and code set `colorPalette: "gray"` on their
  root;
- the button sets it in every role but the primary (`outline`, `ghost`,
  `subtle`, `surface`, `plain`);
- a container pins the colour itself, never its palette: the tabs'
  underline bar, the table's selected and hovered rows, and the progress
  track. A palette set on a container is inherited by every part inside
  it (a primary button in a table cell would draw gray).

A variant that fills from the palette reads only the roles every palette
defines: `solid`, `contrast` and `solidHover`. It never reads a numeric
stop. A stop is the same colour in both modes, and the valence palettes
have none, so the brand's would be inherited from `html`.
`test/theme/palette.spec.ts` holds every palette to those roles.

**A tooltip takes no pointer.** It says something of its trigger and holds
nothing to press, so what lies under it stays live: the `tooltip` recipe's
positioner, the box that places the chip, takes no pointer events, as the
chip itself takes none. Left to take them, a button a tooltip opened over
needed a second press, once the tooltip had gone — Save's `Choose 1 conflict
to save` over the banner's Choose (hand test, 13 Nov 2026; the showcase's
`sheet-conflicts.spec.ts`). A tooltip whose content is to be hovered
(`interactive`) keeps its content's own pointer events.

## Stack

- **React 19.2** with `react-dom` 19
- **Chakra UI 3.30** (Ark UI / Zag.js state machines)
- **TanStack Table 8.21** (sorting, column sizing, row selection)
- **TanStack Virtual 3.13** (row virtualization)
- **TanStack Query 5.90** (async data fetching)
- **TypeScript 5.9** with `exactOptionalPropertyTypes`
- **Vite** builds, **ESLint** lints
- **use-local-storage-state** for opt-in persistence

## Commands

`make build`, `make test`, `make lint` from this directory. See
[`../../../../docs/conventions/MAKEFILE_TARGETS.md`](../../../../docs/conventions/MAKEFILE_TARGETS.md).

`build` type-checks before vite bundles: `pnpm typecheck` runs `tsc` over
`tsconfig.typecheck.json`, which covers `src` (tests included), `test`,
`scripts` and the configs — vite and vitest strip types without checking
them, so this is the only gate that sees a type error (#589).

The bundle keeps React, Chakra and react-aria's locale (`@react-aria/i18n`)
external: each is a context the host and the sibling renderer packages share.
Bundled, the package would hold a copy of its own, and a host's one
`I18nProvider` would reach it or e3-ui-components' renderers, never both
(#1206).

## Architecture

### Rendering pipeline

East programs produce **values** (variant/struct data). This package
renders them:

```
East value (VariantType) → EastChakraComponent (match) → Specific renderer (memo) → Chakra UI JSX
```

`EastChakraComponent` in `src/component.tsx` is the top-level dispatcher.
It matches on the East variant tag and delegates to the appropriate
component.

### File structure

```
src/
  component.tsx              # Top-level variant dispatcher
  hooks/usePersistedState.ts # localStorage persistence hook
  platform/                  # East state management (UIStore, DatasetStore)
  collections/               # Table, Matrix, TreeView, DataList (the Plan's, the Sheet's, the Flowchart's and the Schematic's renderers are e3-ui-components')
  disclosure/                # Tabs, Accordion, Carousel
  layout/                    # Box, Flex, Grid, Stack, Splitter, Separator
  forms/                     # Input, Select, Checkbox, Switch, Slider, etc.
  overlays/                  # Drawer, Popover, Tooltip, Menu, HoverCard (no dialog)
  display/                   # Badge, Tag, Avatar, Stat, Icon
  typography/                # Text, Heading, Code, CodeBlock, Link
  charts/                    # Sparkline, Area, Bar, Line, Pie
  feedback/                  # Alert, Progress
  container/                 # Card
  buttons/                   # Button, IconButton, CopyButton
  utils/                     # RowStateManager, RowSortManager
```

## Builder frame

A builder-style component — one toolbar over a pane or two beside a main
area, as Studio's builder and the query builder are — is laid out with
`BuilderFrame` (`src/layout/builder-frame/`, #1125), never by hand: it names
its regions, and the frame lays them out. The frame holds no content of its
own and draws no outer border, so a host frames it or places it bare. It is a
React part for renderers, exported as `DockPane` and `Toolbar` are: no East
component, nothing in east-ui.

```
┌───────────────────────────────────────────────────────────┐
│ toolbar   (Toolbar: one row, folding)                     │
├───────────────────────────────────────────────────────────┤
│ banners   (in-flow, full width)                           │
├────────┬────────────────────────────────────────┬─────────┤
│ start  │ main  (children: always present; its   │   end   │
│ pane   │        content scrolls itself)         │   pane  │
├────────┴────────────────────────────────────────┴─────────┤
│ footer                                                    │
└───────────────────────────────────────────────────────────┘
```

- **Props.** `children` is main, the one region every frame has: the room
  the panes leave, a bounded box its content scrolls in. `toolbar` (the
  shared `Toolbar`'s items), `banners`, `start`, `end` and `footer` appear
  only when given. `storageKey` is where each pane keeps its open tab, and
  its collapsed state when it persists; `minMain` (480px by default) is the
  narrowest main may get beside pinned panes; `label` is the frame's
  accessible name; `ref` is its root (the bounds of a popover inside it) —
  `rootCss` and `rootProps` a host's own styles and attributes on it, for a
  slot of the host's over the frame's content (the optimiser's landing,
  #1409) — and
  `toolbarRef` its toolbar's element (where a host finds its items' controls:
  the search box a key focuses); `onKeyDown` hears keys from anywhere in the
  frame, the panes included. A key a builder acts on — there, in its canvas
  or grid, a radio group's arrows (`radioGroupKey`), a Library card's ⏎ or a
  drag's keys — is taken (`takeKey`: its default prevented, its propagation
  stopped), so it goes no further than the builder: a page's own shortcut on
  the same key, the showcase's `[` that folds its sidebar, never hears it
  (#1398). While a drag is in flight its sensors hear its keys on the
  document ahead of everything under it, so a builder's own Escape or arrows
  never take one the drag needs. A key it leaves goes on as it came.
- **Loading (opt-in).** `loading` covers the complete frame with shared Chakra
  Skeletons for its cold load only — the first read, before anything it shows
  has landed (#1398, CL5) — its body rows at `loadingPitch`, the component's
  own row pitch, each a 12px bar. Its actual regions stay
  mounted, measurable, inert and hidden from assistive technology; a
  `liveFooter` stays live under the cover, so the footer's loading line and its
  Retry carry the wait. On the first
  resolved window it also waits for the mounted content's fonts after layout
  measurement; no timeout or initial pane animation. After cold load a read in
  flight is `busy`: `aria-busy` on main, nothing covered, the toolbar, panes
  and Save live. The `builderFrame` recipe
  owns these states and skeleton geometry. Existing callers that omit `loading`
  retain their own loading behavior. Keep usable cached data visible on refresh;
  surface errors instead of leaving the skeleton indefinitely. The builders'
  integration and evidence are in
  [`../e3-ui-components/CLAUDE.md`](../e3-ui-components/CLAUDE.md#loading-and-bounded-rendering).
- **The footer's loading line** (#1398, CL3, `./internal`). One line in a slot
  of its own at the footer rail's trailing end — `LoadingLine` over a
  `LoadingLineValue` (what is read, or what failed with its reason and Retry,
  in the builder's words), shown on the builder's one reveal clock (after
  150 ms, held at least 300 ms; a failure at once): `LoadingReveal` around the
  builder's frame, which the line and every placeholder read where they show
  (`useRevealed`), so the clock's flips render them and never the frame. It is
  a polite live region that speaks once a load. The rail fits it on one line
  with no word cut
  (`useFooterFit` over `fitFooter`, pure): the legend's items
  (`data-footer-unit`, cut whole by `footerCut`, `FooterMore` ending a cut
  legend), or a footer's hints running on in one item (`data-footer-units`),
  stay whole; the line shows its full text, its short form or its dot alone.
  Its dot form is its floor, and never shrinks: where the rail's own items
  leave even that no room — the Record's counts ending with a save's date
  beside its status line's echo — an item that may be cut gives way, the echo
  with its words in its title, never the dot's link (the showcase's
  `record-footer-earlier-day.spec.ts`, its page's clock held so the footer
  says a date whenever the suite runs).
  Every builder's footer is one slot recipe, `builderFooter`
  (`builder-footer.ts`, east-workspace#1748, ruled 24 Nov 2026: one rail, one
  look): its rail (`FOOTER_RAIL`, the frame's cold-load footer's too) and its
  voices — `item` a status or a legend item, `count` a count or a note,
  `hint` and `hintSep`, `message` (`data-echo` a toolbar status line's echo),
  `spacer`, `legend` and `notices` — each run of words with its capitals at
  the middle of the 27px under its rule (`centredCapitals`). A renderer reads
  it with `useSlotStyles("builderFooter")`; no builder keeps a rail or a voice
  of its own, its recipe only its marks — a swatch, an icon, a chip — an odd
  one beside an item's words taking `RAIL_ODD_MARK` (the showcase's
  `bar-capitals.spec.ts` holds every builder's rail to it). Nothing the fit measures may
  move with the fit: every other item of the rail is weighed at its natural
  width, and one the flex layout shrinks — the Sheet's message, which
  ellipsizes — is marked `data-footer-slack`, fitted at no width, and takes
  what the fit leaves it. An unmarked item that shrinks looped the fit on a
  phone (the showcase's `builder-footer-line.spec.ts` holds every rail to it).
- **The Elara eye** (#1409, `src/optimise/`). What a run of the app's
  optimiser draws in a builder, shared, so each builder lists the parts in
  its frame and draws nothing of them itself: `OptimiseButton` — the eye,
  `optimiseToolbarItem` the toolbar item a builder lists immediately before
  the history item, in every fold of the ladder and never out of the toolbar
  (`toolbar`, 32 × 28 as the builders' rows' controls stand; `md` 32 × 32;
  `sm` 24 × 24), running, blinking and disabled states, its names
  `optimiseMessages`' — a period that cannot be optimised at all lists no
  eye, one whose reads are in flight a disabled one; `OptimiseMenuButton` — the
  eye beside a menu, where the app's optimiser takes one decision at a time as
  well as them all (`optimiseToolbarItem`'s `menu`): the eye starts the run that
  may change everything, or opens the menu where there is none, and the menu lists
  each run by its words and the icons of what it decides, that one first; the
  entry it is on is told to the builder (`onAim`), which marks the heads of what
  the run is about — never what they hold: an item glows only where a run changed
  it; `OptimiseEntry` — the eye
  as an entry of its builder's View, which the row's floor folds it into
  (below), the View's own `xs` button: the same run, its Stop, and while the
  eye is off, off too, saying why (`Read-only`) beside its name; `OptimiseBanner`
  — the result in the banners slot, the `BannerView`'s `elara` tone (`done`,
  `none`, `fail`), leaving over `--dur-base`; `optimiseRunningLine` /
  `optimiseStoppedLine` — the footer line's `busy` kind while the call is out,
  its seconds beside it, and its `note` for 2.5 s after Stop;
  `OptimiseLegendItem` — the legend's `Elara change`; and `useLanding` with
  `useLandingStyles` over the `optimise` recipe's `landing` slot, which draws
  the landing and the highlight from the attributes a builder's entries carry
  — `data-op="add|chg|del|from"`, `data-fill="own|cell"`, `data-opn` on a
  total — and from main's own (`data-optimise-landing` while the result
  lands, `data-optimise-lit` for the highlight's 8 s), the cascade's one
  binding `--optimise-delay` the hook writes. A builder may stage a landing of
  its own (`LandingStage`, `land(run, staged)`): `before` does what comes first
  — the Allocation's panels scroll to what changed in each — with main
  `data-optimise-coming`, in which its recipe hides what the run added, and
  answers what stops it; `stage` then writes each entry's delay over the
  cascade's. The highlight, the totals and every early end stay the hook's.
  The slot goes on a builder's
  own root, or — for a builder with no root of its own around its frame, the
  Sheet — on the frame's root through `BuilderFrame`'s `rootCss` and
  `rootProps`, never on a wrapper of the builder's own around the frame: a
  host sizes and measures a builder through the frame's parent, and a
  wrapper there is either no box at all or a box the host's own then scrolls.
  Every colour is the `elara` tokens'. The `HistoryBar` takes `locked` while
  a run is out: Undo, Redo, Discard and Save `aria-disabled`, their size and
  the focus kept. A button that runs out under the focus — Discard pressed
  from the keyboard — keeps it the same way until the focus moves on, and a
  session banner's action that takes the banners away leaves the focus on
  the frame's main, its first control: never on the page.
- **Panes.** A `BuilderFramePane` is either a description the frame draws as
  a `DockPane` (`BuilderFrameDock`: `label`, `body` or `tabs` — each tab's
  `count`, when given, follows its name, the Calendar's and the Sheet
  builder's `ROWS 11` — `tab` / `onTabChange`, `icon`, `badge`, `detail`,
  `active`, `size` — 320px by default — `mode`, `collapsed` /
  `defaultCollapsed` / `onCollapsedChange`, `persist`, `collapsible`, `whole`), or
  `{ element }`, placed as it is and pinned at its side (a SnapGrid's East
  `Dock` pane, which draws itself). A pane tab that lists cards is a
  `Library` (`EastChakraLibrary`, `toolbar` on for its search), whose
  `empty` words say what an empty tab shows; a search or a filter that
  hides every card says `No matches` itself, in the shared empty state. A
  host may give its own words for the search (`search`) and for a search that
  hides every card (`noMatch`), draw beside each compact card's shared face
  what its domain shows (`extras`: a tooltip, a figure on the name's line, a
  note line in a tone, a dashed or sunken look, an × of its own), and mark a
  group's head (`groupMark`) — the Allocation's Library (#1330). While a
  host's narrowing — a builder's rail — leaves it no item, `narrowing` gives
  its empty state the host's words and a Clear filters (#1339); the Library
  still lists only what its host feeds it. While cards its host is to list
  are still read — the Calendar's Backlog on a step to a period not read yet
  — `pending` draws its pending rows, the paged Library's card-sized
  skeletons, after the cards it holds and says no empty state (#1398, CL13):
  the Library stays mounted, so its search box keeps its text and the focus.
  A tab that also lists cards the
  narrowing does not touch — the Roster's agency requests beside its people —
  says so above them while the narrowing has left none of its own
  (`emptied`), and a narrowing that clears elsewhere (a Find's chip) offers no
  Clear filters (#1342). A tab's search box finds within that tab alone, never
  the rail's search: the Library is a palette (#1340, ruling 11). The paged Library (`PagedLibrary`,
  `./internal`) takes the same `empty` and `narrowing` (#1341), and, given its
  source's part of the rail (`search`, #1346), draws the Library's search box
  over its record (`LibrarySearchBox`, shared with the Library, ⌘ / and all):
  a prefix of the first String field its source lists in `search` that follows
  the rail's choices on one index, or that the rail narrows already, narrowed
  further (`paged-search.ts`), read through the part's `pageWhere` and
  `countWhere`. Its text is the tab's own state, never the rail's, so the rail,
  the board and every count stay as they are; its footer counts what it hides,
  with Show all, and a search the rail's choices block says which, with the
  rail's Clear filters. Over a rail's narrowed source — a live one, its id the
  same under every narrowing (#1354) — it starts its viewport again when the
  source's `query()` moves, as for a new source; a reader that keeps windows
  keys them by `snapshotOf(source)`, the revision and the narrowing together.
  It never blinks (#1398, CL8; #1424): while a new narrowing's count and first
  rows — the rail's, or its own search's — or a new revision's rows in view, or
  a new count's at the same revision (its host's drafts moving its rows), are
  read, the rows that last landed stand in, retained (`aria-disabled` in an
  `aria-busy` region on its rows), and are swapped whole once they land, a new
  narrowing's view starting at its start; a read again of rows it showed — the
  same narrowing, revision and count, its windows let go meanwhile — keeps
  them until they land again. Only its first read, and rows scrolled into view,
  draw pending rows. Its page, `PAGED_LIBRARY_PAGE` (32), is what a host whose figures swap
  with its rows waits on: the Calendar's Backlog hands its tab's count on with
  the list's first page. A tab's count
  while a rail narrows it is `narrowedCount` over resident cards (`10 of 33`),
  or `pagedCount` over a paged record's exact counts (`40 of 2,048`). A collapsed
  pane's rail may carry a `mark` after its badge (`Overdue arrival`).
- **Rail counts.** Pass a numeric `badge` for a count, keeping it numeric until
  `DockPane` formats it with the shared locale formatter's `compact()`.
  Its exact value remains available on hover and to assistive technology.
  Numeric tab counts use the same formatter's full `number()` form. The dock
  recipe bounds badges to the rail, including longer locale abbreviations;
  builders must not implement their own abbreviation or badge styles.
- **A rail's editor** (#1393). Each known value's chip counts its own rows
  under the other fields' choices, the chosen marked, as a faceted search
  counts — never what a click on it would show (east-ui's
  `RecordSliceController.values`). The editor (`SliceEditPopover`) keeps to
  the frame's sides while it fits between them, else to the page's, and down
  the page always to the page's, so it flips above its trigger as it did
  (`overlays/popover/frame-bounds.ts`, read live at every placement: passed
  as a function, since Zag copies a popover's positioning each time it draws,
  so the first open, its content not yet there, keeps to the frame too). A
  choice the narrowing as it stands cannot take names the fields to choose
  first — `Choose Kiln group first.`: those an index taking it needs exact
  choices of, the fewest (east-ui's `recordChoiceNeeds`) — and a String
  field's search offers `All starting with …` only where an index takes a
  prefix of the field, never where none does whatever is chosen first (an
  interval index takes exact values alone on its leading fields). Its box
  stands at its own height in the editor's column (`sliceEdit`'s
  `choiceList`), never the toolbar row's basis taken as a height.
- **A tab row too narrow folds** (`DockPane`, #1210): the counts leave the
  row first, kept in each tab's name; then the trailing tabs fold into a
  `+n` menu after the last that fits, the open tab always on the row, so no
  tab runs under the collapse control. The row measures its tabs drawn whole
  before it paints, again when its room or its tabs change or fonts arrive;
  the decision is `fitTabs` (`src/layout/dock/fold.ts`), a pure function.
- **Modes.** `pinned`: in the flow; opening it pushes main aside over the
  design system's `--dur-base` on `--ease-in-out`. `overlay`: its 44px rail
  stays in the flow, so main never moves; open, the pane floats over main
  from its edge, full height — never wider than the frame's width less what
  the other side keeps in the flow (its rail, or a pinned pane), less 48px
  (`MIN_SCRIM`), so a 48px strip of main always shows beside it, as a
  phone's drawer leaves one (`paneWidths`, a pure function: on a 324px
  phone Studio's palette and inspector are each 232px). Esc closes it before
  anything else in the frame hears it, and puts the focus on its rail — but
  a layer open in it that takes Esc itself and says so, `data-escape-layer`
  (the shared Chooser laid in a pane, given `onClose`), closes first, as a
  popover portaled out of the frame does; one
  overlay pane is open at a time. `auto` (the default): pinned while main
  keeps `minMain` beside the pinned panes, the start pane placed first;
  overlaid otherwise, and always at 560px and narrower — the frame's own
  width, not the window's (`placePanes`, a pure function). An `auto` pane
  that starts to overlay closes, and opens again once it is pinned again,
  unless it was opened or closed meanwhile — or it is the one the viewer has
  just stepped back from the whole body. A pane that never collapses is
  always pinned. A pane that persists (`persist`) keeps only the viewer's own
  collapse or opening: what the frame does for lack of room is never
  written, so a reload restores the viewer's choice at any width.
  A pane given `whole` (`BuilderFrameDock.whole`) offers, while open — never
  in a phone's frame — a control beside its collapse that takes it to the
  frame's whole body (a hand test, 8 Dec 2026): it lies over main from the
  other pane's edge to the frame's own edge, the other pane staying live
  beside it — open, on its rail, or floating — and main inert under it. Main
  keeps no room while it does: the pane stays in the flow, and the other pins
  wherever the pane keeps its own width beside it, and floats over it
  otherwise (`place.ts`' `placePanes`, `PaneWeight.whole`) — so the Columns
  pane opened beside a whole inspector in a frame too narrow for both beside
  main sits pinned at the inspector's edge rather than closing it (a showcase
  spec, 8 Dec 2026). Its collapse, a press on its row's own room, or Esc steps
  it back (Esc closes a floating other pane first). Stepped back to a width
  the frame cannot pin it at, it floats there open — the viewer asked for it
  at its width — as the pane open last, rather than closing as an `auto` pane
  that starts to overlay for lack of room does.
  What main holds hears whether such a pane covers it (`FrameMainCovered`,
  `layout/builder-frame/main-covered.ts`, `./internal`), so a part of main that
  reads its own width to decide what it shows keeps to what it read while it
  was seen: the Record's held columns never wait for a wider frame in a main
  squeezed under the cover, which nobody sees.
  What the pane holds steps it back through
  `DockWhole` (`layout/dock/whole-context.ts`, one object for the pane's
  life, its `restore()` doing nothing at the pane's width) before it sends
  the viewer to main — Details' Edit in sheet. `DockPane` takes `whole` and
  `onWholeChange`; its widen control is `data-dock-widen`, labelled
  `Expand <name> to full width`, and its collapse reads
  `Restore <name> width` while whole. While a pane's geometry moves
  (collapse, expand, whole and back, a placement change), its open body is
  laid out not at all — `data-dock-settling`, `content-visibility: hidden`,
  no height — under the cold load's bars (`DockPane`'s `settling`
  placeholder, `data-pane-settle`), until the motion has played and a frame
  is drawn; jsdom has no animations and draws no placeholder. A pane that
  moves again meanwhile waits on where it went, never on where it stood: a
  wait it outran is let go, so a pane the frame floats open for an instant
  and closes as the frame narrows, opened again from its rail, shows its
  bodies (`settle.dom.test.tsx`, which gives jsdom an animation API and a
  frame clock). Main's content
  is held at the wider of its widths while a pinned pane's width moves
  (`data-holding`, `--frame-main-hold`), laid out once. (A hand test, 8 Dec
  2026: on a full page a pane's opening and closing lagged.)
- **A head's band that pins** (`PinnedBand`, `./internal`; the designer's
  Details steps card, 8 Dec 2026). The top line of what a pane's body shows
  — an inspector's eyebrow, its marks and its controls — pins at the body's
  top as a compact bar while its own place has scrolled wholly out, its title
  after its lead, and stands in its place again as soon as any of it is in
  view. It is one element, pinned or not, so its controls keep the keyboard,
  and it keeps its place in the flow, so nothing moves under it. Whether it is
  pinned is read where its place ends, against what scrolls it: as it is
  drawn — so a band drawn over a body scrolled past it already pins before it
  paints — then by an `IntersectionObserver` rooted there, which speaks once
  as the place's end mark leaves the body: out of the body, the mark left by
  its top or by its bottom, and which half of the body it left by is all that
  is asked, never half a pixel allowed (a bug fixed 8 Dec 2026: a head ending
  on a half pixel, 100.5px tall, its body scrolled to the next whole pixel,
  101, was read as not out, and no later scroll said so again, so its bar
  never pinned; `pinned-band.dom.test.tsx`' half-pixel case, and in a browser
  the showcase's `inspector-pinned-bar.spec.ts`, which scrolls each body to
  the first whole pixel past its head). A pane's body that
  holds one keeps what comes into view clear of it (the `dock` recipe's
  scroll padding, the band's 37px cover) and draws what it holds in a
  stacking context of its own; while pinned, the band's own controls are
  spared that padding, so a Tab onto one scrolls nothing. It pins within the
  box that holds it, so an inspector's root that holds one grows with what it
  holds. Its title, and a lead that may run long, are `WordsLine`s
  (`./internal`): one line that ends at its last whole word and `…`, the
  words whole in the page and the cut drawn as a clip, measured as the page
  lays it out (`useMeasureAgain`). Its words — its lead, and its title while
  pinned — sit in one box (the recipe's `words` slot, `data-pinned-words`)
  that shares the room its marks and its controls leave: a grid of a column
  each, no wider than its words (`grid-auto-columns: minmax(0, auto)`), the
  room dealt evenly and a column that needs less than its share leaving the
  rest to the other. So both show whole where both fit, and where they do
  not, the one that needs more than its even share is cut at a whole word.
  The lead was held to half the bar before, which cut a long lead beside a
  short title with room to spare (a hand test, 8 Dec 2026: the Sheet's
  `line 1 of WO-2201 · Kitchen, oak` beside `WO-2201`); the showcase's
  `inspector-pinned-bar.spec.ts` reads it laid out, all whole where they fit
  and one within its even share never cut. The Sheet's and the Record's
  Details draw their head on it; any pane's content can
  (`pinned-band.dom.test.tsx`, and in a browser the showcase's
  `record-inspector-whole.spec.ts`). The title under the band is the
  inspector's shared part `headTitle` (`inspector.ts`), named apart from a
  builder's own `title`: the Roster and the Calendar draw
  their inspectors with the Plan's inspector's styles spread over their own
  builder's recipe (`{ ...builder, ...planInspector }`), where theirs is a
  line's label, and a shared `title` took its place in the Roster's proposal
  heading, its group and shift lines and its target lines.
  `theme/inspector-slots.test.ts` holds the slots the Plan's inspector's
  recipe shares by name with `rosterBuilder` and `calendar` to the ones their
  inspectors draw with on purpose.
- **A head's bar that pins** (`PinnedBar`, beside `PinnedBand` in
  `layout/pinned-band/`, `./internal`; 8 Dec 2026). The same compact bar for
  a head that keeps its own look — a schedule builder's, a Flowchart's or a
  Schematic's — drawn right after the head, taking no room: a mark of no
  height where the head ends, then an anchor of no height. While the head has
  scrolled wholly out of its scroll body the anchor stands at the body's top
  (sticky) and the bar is drawn over it across the body, over what scrolls
  under it: the head's eyebrow (`lead`, optional) and its title, each one line
  cut at a whole word (`WordsLine`), its words sharing the bar as a band's
  do — a copy a screen reader passes over (`aria-hidden`), the head itself
  still in the page. As soon as any of the head is in view it is gone.
  Whether it is pinned is read by the band's rule, where the head ends. In a
  phone's drawer (`FrameDrawer`) it draws nothing, as a band's head there is
  drawn with none.
  It carries `data-pinned-band` as a band does, so the pane's body keeps its
  scroll padding and its stacking context, and the inspector's root that holds
  it as a direct child grows with what it holds (`inspector.ts`' root,
  `&:has(> [data-pinned-band])`): a head's bar is drawn as a direct child of
  its view's root, never inside a wrapper. Its styles are the `pinnedBand`
  recipe's (`words`, `end`, `anchor`, `bar`, `lead`, `title`). Every
  e3-ui-components builder's inspector head but the Sheet's and the Record's,
  which pin the band, draws one (its CLAUDE.md › Frame, editing and narrow
  content), and in a browser the showcase's `inspector-pinned-bar.spec.ts`
  reads it on one example of each builder.
- **The scrim** covers main while an overlay pane is open for lack of room —
  an `auto` pane overlaying, or any overlay pane at 560px and narrower — in
  the theme's `overlay.backdrop`; main takes no pointer, and a tap on the
  scrim — the strip of it beside the pane, 48px at least — closes the pane.
  The other pane's rail stays out from under it. A pane its host sets to
  `overlay` on a wider frame floats over a live main. While a drag is under
  way an open overlay pane slides off main and its scrim lifts, so it never
  hides a drop target; the frame hears of a drag only while one is open
  (`OverlayDragWatch`), so a frame with none draws nothing as a drag starts
  and ends (#1594).
- **A phone's frame** (560px or narrower, `data-phone`; ruled 3 Nov 2026) stacks
  its regions and gives main the frame's whole width. The items that draw a
  `secondRow` (`ToolbarItem.secondRow`: the history's phone form,
  `HistoryBar`'s `phone` — the drafts' count, its number whole or not there,
  Issues off at none, the four buttons at 44px, Discard asking first in a
  band under the row (`FrameSessionBand`) — or, in a row short of Discard and
  Save's chevron both, More in its place, holding the two — and no conflicts button: the row
  holds its five squares whatever waits, Issues counting the conflicts and
  opening them in the bottom panel, the focus back on it as they close — and
  the Elara eye before it) leave the first row for the toolbar's second row,
  44px, always shown. The footer's `LoadingLine` draws itself at that row's
  start in its short form (`SessionRowSlot`), the count stepping aside while
  it shows, and a footer whose line it so takes is not shown, mounted still;
  a footer with no loading line (the query builder's status line) stays, and
  under the cold-load cover the line stays in the live footer. A described
  pane that collapses is a tab of the pane strip on the bottom edge — icon,
  label, detail or badge — and opens as the Filters view does (ruled 3 Nov
  2026): a view over the whole frame, edge to edge, sliding in from the
  right, its `DockPane` a vertical tray: one at a time, Esc and its collapse close it, the
  focus moves in and back to its tab, its open tab and bodies kept across the
  width. What the drawer holds hears `FrameDrawer` (`./internal`), so a pane
  draws its phone form there — the Sheet's inspector its head and each field a
  section of its own at touch size. A pane that never collapses and
  an `{ element }` pane stay pinned. A frame given `phonePanel` (the Calendar,
  the Roster, the Allocation: FR9) hears what main and an open pane open
  through `FrameBottomPanel`: `SliceEditPopover` draws in a slot in the flow
  over the strip, as the Sheet's action bar stands, what is above giving way,
  rather than in a popover; the toolbar's stay views. `phoneViews` opens them
  as views instead, over the whole builder (the query builder), and a dock's `phoneTabs` gives the strip a tab for each of a
  single pane's own tabs. Every builder has a phone-sized example
  (a 390px box) that the showcase's `builder-frame-phone.spec.ts` measures.
- **Styles.** The `builderFrame` slot recipe owns every style the frame has.
  The frame sets data attributes (`data-builder-frame`, `data-frame-slot`,
  `data-pane-mode`, `data-collapsed`, `data-scrim`) and geometry only, and a
  host's own recipe keeps what is the host's (the snap grid's canvas column,
  the query builder's status line). A part drawn often — a toolbar item, a
  rail, a row — reads its slot recipe's styles through `useSlotStyles(key,
  variants)` (`./internal`), made once for the theme and its variants, never
  `useSlotRecipe` an instance, which makes every slot again for each (#1398,
  CL9); the frame's own styles and its toolbar's are read so too. The
  shared rail's and a record rail's toolbar items are made again only as
  what they show moves, and so is the key search's
  (`useKeySearchToolbarItem`: its search, its rank, side and words, and its
  own state); the `Toolbar` draws again only as its items move, so a host
  that hands it the same items while what they show holds — the Plan's
  frame, drawn again at each of its canvas's commits as a far jump lands —
  draws and measures nothing of its toolbar again. An item whose content
  moves inside it is still taken from the row's observer, as a width change
  is; a test walking a toolbar's ladder tells the row's observer of each
  width, as the browser does (`toolbar.dom.test.tsx`' `resize`), never draws
  its host again for it. A part drawn a thousand times at once — the
  Calendar timeline's event blocks, as a month of them mounts — draws plain
  elements of its slots' classes (`useSlotClass`, `./internal`): each slot's
  styles made a class once for the theme, with the rules Chakra gives an
  element drawn with them, inserted in the page's emotion cache once.
  Chakra's styled element works its styles out again at every element it
  draws — its css function keys its cache by the whole style object, printed,
  and emotion serialises and hashes what that gives. The class is the one
  Chakra gives an element drawn with those styles, in the one emotion cache
  every renderer package shares (`@emotion/react` is external to each bundle,
  e3-ui-components' `test/one-emotion.spec.ts`), so a class made ahead serves
  any element drawn with them, plain or Chakra's. What a gesture draws — a
  drag's ghost, a drop's preview — has its class made as the page is drawn (the
  Library's `useCardGhost`, `useSlotClass`'s module docs, #1594): a
  rule added as a drag starts invalidates every font in the page in Chromium,
  since Chakra writes each in a cascade layer, and a first drag worked out
  the whole page's styles and laid all of it out again.
- **Retained content** (#1398, CL8). What a builder keeps on screen while it
  reads again — a period stepped to, a narrowing, a new revision — is
  `aria-disabled`, never `inert`, in an `aria-busy` region: readable,
  focusable, its selection kept. The shared drag layer picks nothing up in it
  and takes no drop there, and a Library card in it places nothing on ⏎, takes
  nothing back by its × and adds nothing (`dnd/retained.ts`' `inRetained`).
  The cold-load cover alone is inert.
- **The row's height.** Every control in a builder's toolbar row is 28px
  tall and centred on it (`theme/toolbar-row.ts`, ruled 23 Oct 2026): a chip,
  a segment strip, a stepper, a tab strip, the key search's box and every
  button (`size="sm"`), the history's and the date navigator's among them. The
  showcase's `toolbar-row-heights.spec.ts` holds every builder to it, unfolded
  and folded.
- **The row's floor** (hand retest, 27 Oct 2026). Below the toolbar's ladder
  lies its floor: a fold step ranked at `FLOOR_RANK` (`toolbar/fold.ts`) or
  past it is one of its rungs, taken only once every step of the ladder — the
  history's last among them, and an item that folds last let go — still leaves
  the row too wide, the fewest that fit, and listed apart from the ladder
  (`data-toolbar-floor`), so the ladder still ends with the history's step. The
  rail's trigger is its filter icon alone, without its caret, at `FLOOR_RANK` —
  a one-affordance cluster's summary chip too — then, where the builder's View
  bundles the period's controls on a phone (the Roster's, the Allocation's),
  the Elara eye goes into that View as its entry (`OptimiseEntry`): the eye's
  step out of the row and the View's step that lists it are one bundle at
  `OPTIMISE_RANK`, so the eye never leaves the toolbar (ruled 27 Oct 2026,
  "Into the View menu"); a builder with no such View gives the eye no rung,
  its row holding the eye at every width. The query builder's Run is its icon
  alone: at a phone's width — a frame a 294px parent holds — every builder's
  row holds what it shows, the history and Save in it, and the eye where its
  View takes it, a run and its Stop from there (the showcase's
  `toolbar-fit.spec.ts`). Past its floor the row clips at its end, which no
  width a builder is held to reaches.
- **Shared toolbar items.** The items more than one builder's toolbar takes
  live here, each with a narrower form for a row short of room: the history
  item (`historyToolbarItem`, folding last, to its buttons; its commit reads
  Save in every builder, #1260), the review's batch verbs
  (`reviewToolbarItem`, `./internal`: the summary goes, then the buttons fold
  into one menu — no builder takes it since the Plan's review went, #1260) and
  the key search over a keyed source's `seek`
  (`useKeySearchToolbarItem`: in the row its box is 28px, the search pill's
  height, its input filling it, while the box its popover opens stays the
  design system's 32px field (the combobox recipe's `search` slot, ruled 23
  Oct 2026, #1404); a pick or a step shows its match in the box — the text
  its host gives the row, else its label — its place counted (`3 of 7`), and
  asked again at a new snapshot the box keeps it while the snapshot holds it
  in place; found, its count shows and Enter jumps at once, the popup saying
  `Searching…` until its lines land — a far match's read through its host — or
  why they could not be read, never `No matches` over a range found (#1398,
  CL10); a pick — a match chosen, or Enter in the box — hands the keyboard
  to its host's view, and a step — Previous or Next match — leaves it in the
  box (`KeySearchJump`): the host wraps its source in `usePickHandOff`'s
  `search` (`./internal`) and lands it where its ring lands, once the match
  has landed and the box has let it go — the combobox gives the focus back
  to its input in the frame after a pick — unless the viewer has moved on,
  a key pressed in a control or the focus taken elsewhere; the box folds to
  its icon, which opens it in the edit
  popover — the same box, its query, its matches and its pick kept: the
  toolbar keeps it apart from the item's forms (`keep`), each form showing it
  where it places it — and while a query stands it keeps its form while
  anything else in the row can fold (`foldsLast`), folding to its icon only
  once nothing else can, so a builder's history and Save stay in the row
  (ruled 26 Oct 2026, "Find folds"); a box that folds away holding the focus
  gives it to the icon; while its list is open, or its popover, it keeps its
  form whatever the width; `focusKeySearch` brings
  a host's key for it, the Sheet's ⌘F, to it in either form). A record
  rail's summary (`12 of 69 people`) folds after every step of the rail and
  before a host's own items (`SUMMARY_RANK`, ruled 18 Oct 2026, #1340). Over
  several records it names only the sources a narrowing hides rows of
  (`2 of 30 print job events`), nothing while none does — a source a
  narrowing is in force over keeps its place while its count is read, the
  count pending, so the toolbar never folds again as it lands (#1398, CL1);
  the Filters editor
  heads each source's fields with its count, as a Library tab counts (`6`,
  `2 of 30`), and keeps a line under them only for the sources no heading
  counts (ruled 19 Oct 2026, #1358). Its head counts the rail's own choices,
  each field it lists that holds one (`2 active`) — never a narrowing it
  leaves out: a source's date window, which a builder's navigation writes,
  or a field it does not offer. Every line of the editor wraps within it at
  its spaces — the summary's in the slice's `editor` density
  (`data-density`), where the toolbar's stays one line — never a word cut
  nor a sideways scroll (the showcase's `plan-filters.spec.ts`). Controls
  that fold into one chip (#1229) fold into the shared `ChipMenu`, whose menu
  does what they do: their steps and the chip's share a `bundle`, so the chip
  draws in the step that hides them, and a popover one of them opens hangs
  from the chip (`SliceEditPopover`'s `anchor`), its item `held` while it is
  open — as the SnapGrid editor's View chip and Studio's and the query
  builder's ⋯ chips do. A held item holds its bundles as they stand — applied
  or not — and nothing else: every other member keeps to its side of its step
  of the bundle and takes its other steps as the row's width says, so the row
  folds what is left around the held one (the Schematic's tools fold to their
  chip beside the box Find's query holds, its View held off, #1404); a bundle
  a member is so kept from crossing is held in turn, so none is split. An
  item held at a form its steps folded it to — a menu open from its chip —
  makes no room for the rest of the row: the steps below that step's rung
  which the row's width alone takes stay applied, so nothing beside it
  unfolds into the room its fold made and the row under the open menu is the
  row it opened from; more room unfolds the rest around it, but on a rung of
  the row's floor, which holds every step below it (east-workspace#1844,
  #1915). An
  item that joins the row while its bundle is held
  takes the bundle as it stands, folded where the bundle applies, so a
  control appearing beside a held chip never pushes the row past its end (the
  Schematic's steps beside the View Find's query holds, #1395). On a
  coarse pointer a control in the row is a 44px tap target by its box or by its
  halo (`coarseHitArea`, #346), never by growing the row (#1193, #1221): a
  segment whose neighbours sit edge to edge takes the halo on the block axis
  alone (`axis: "block"`), and its strip clips nothing that would cut it; a
  search box is a 44px field, its input filling it.
- **One history over several sessions** (`src/editing/history.ts`, #1194).
  A builder whose sources each keep their own editing session — the Plan's
  event kinds, a record each — puts them under one `EditHistory`: each step
  names the sessions a gesture drafted, so Undo and Redo walk the gestures
  in the order they were made whatever their source, Discard drops every
  session's drafts, and Save applies each session that can. While a session
  doesn't know whether its Save is in, Save is Retry, for such sessions
  alone: a request whose answer never came is sent again as it was, and one
  the source can't tell of is looked for in the source first. The history
  reads as one session does, so the history item and the keys take it as
  they take a session; each session keeps its own banners (`SessionBanners`'
  `name` titles them by their source). `useEditHistory` keeps it in the UI store
  per view, beside each source's kept session.
- **A session's drafts, as a preview reads them** (`EditSession.drafts`,
  #1437). The revision of the source the drafts began from, and each entry
  drafted away from its original — its original and its draft as the session
  holds them, and each as the source holds an entry — the same objects until
  a gesture, an Undo, a Redo, a Discard or a confirmed Save replaces one; a
  draft not yet complete is none of them. e3-ui-components' record drafts
  (`shared/records/drafts.ts`) preview each one's Save from it.
- **Drafts carried over a source that moved** (`EditSession.merge`,
  `src/editing/merge.ts`). A source moving under pending drafts carries them
  over to its new base, once each drafted entry is read there (`readIdsAt`, a
  bounded batch a pass): each merged three ways — what both began from, the
  draft, and the source's value now — by East's own patch merge
  (`EntryMerger`). A change of the source's to another part stands beside the
  draft's, and Save sends only what the drafts changed; a part both changed is
  a conflict, the draft's value standing there until a person chooses
  (`settle`), Save waiting; a draft the source now holds whole is a draft no
  more. A conflict the draft leaves by a gesture — its part put at the
  source's value by hand, or the row removed as the source removed it, no
  choice made — began from the source's value once the drafts are carried
  over again (`EntryMerger.began`): the source's next change there is the
  source's to make, never a conflict over a change the person no longer has.
  A gesture that leaves a conflict the other way — the draft put back, there,
  at what both began from: a value typed back, a new row removed again, a
  removed one put back as it was — makes no choice either, and leaves its
  person no change there (hardened 12 Nov 2026, `EditSession.overConflicts`).
  The draft is carried over again as the gesture ends (`EntryMerger.merge`):
  the other side's value stands wherever the draft holds what both began
  from — at the conflict, and at each place that goes with it, so times put
  at the other side's by hand take the other side's shift with them — and
  each conflict left so is settled for the other side, one step with the
  gesture: Undo takes both back, and the conflicts popover settles it the
  other way. Left as the gesture had it, the three values read no conflict
  while the draft still differed from the source's, so Save was on and wrote
  it over the other side's: a value its person was never asked about; a row
  another session added, removed by the removal of one's own new row under
  its key; a row another session removed, added again. What both began from
  follows the conflicts an entry still reads from then on (kept in the step,
  for Undo), so a later change where one was left is a change of the value
  shown there.
  A choice a Save has taken is no conflict to bring back: Undo past it puts
  back the versions its step moved, nothing of the conflict. A Save takes the
  choices of the steps done as it was sent (`Submission.took`), and no
  other's: read back, it once forgot every step's choice with its own — one
  made while it was out among them, after an Undo back past the first — and
  an automatic Save then offered to send a row as it stood before an
  optimiser's result, in a conflict no Save had taken. A session bound
  `carryOver: false` goes out of date instead (`stale`, Save off). The
  carry-over starts the history over at the drafts — unless it moves none of
  them (`EditSession.unmoved`, 12 Nov 2026): a source that moved by another
  write of other entries holds every entry the session knows of as the
  session's original has it, so no draft, no conflict that waits and no step
  moves, and Undo and Redo stand, with what a person's Save has taken and
  what an automatic Save may send. Started over regardless, the history went
  whenever anyone saved anything. (Still to close: a write of an entry the
  session holds, whose steps' versions are to be carried over as the draft
  is; and a source that moves while nothing waits to be saved, where the
  session reads no entry and starts the history over still.) A keyed source's entry
  stands in its key's order whatever version the session makes of it, so the
  other side taken of a row both sessions added is no change of its place
  still to save. Fields that are one value (the binding's `ranges` and
  `together`: a shift's times with the shift, a quantity with its split) are
  one conflict, also where each side changed another of them, and a choice
  leaves one side's whole, the person's as it stood before any choice. What is
  changed by hand at a conflict after its choice is the person's (`byHand`):
  every conflict chosen one way (`settleAll`) turns the earlier choices but
  that one, and a choice made at it takes that side's whole, which Undo takes
  back. A choice turns while the entry holds what it asks about (`turns`): at a
  line of a list changed since, or in a row removed since, only Undo does. A
  conflict of a whole entry — one side removed it while the other changed it,
  or both added it — reads on its card as what was changed
  (`conflict-view.ts`): the side that holds the entry, each field it changed
  (`Hours: 450`, the first three, then that there are more) against
  `Removed`, with what those fields began as; both added, the fields the two
  hold otherwise — never the entry's first fields, which may hold nothing of
  the change. A collection's own words for a value (`conflictValue` — a date
  as its column writes it, a lane by its label) are asked the same for a
  part's conflict and for each field of a whole entry's: over the value
  itself and its own type, at its place in the entry's draft — under its
  draft's `value` case, never the draft's wrapper, which no collection reads
  — and never of a field its draft holds no value for. What is written in
  full, because two readings were alike, is written as the card reads it: a
  collection's words have no fuller form to tell two values apart. A whole
  entry's field is written in full where its own two readings are alike, the
  fields beside it as they read. Discard
  while the drafts are being carried over — kept drafts restored as a page
  loads, not yet read at the page's revision — leaves the session holding no
  row: put back as they began, they would be the rows of the page before,
  held as the session's own, and a row saved since would show as it stood.
- **What a Save landed, until its rows are read again** (`EditSession.landed`,
  `src/editing/landed.ts`). A Save's confirmation reads its entries by their
  keys. A host whose rows are read apart from it — a paged source's pages, a
  window, a kind's cells — holds them as they stood until they are read again
  at the commit, a round trip a deployed server makes long. Such a host binds
  with `drawsLanded`, draws each landed entry as the Save left it over rows
  read before the Save, and lets it go (`shown`) in the commit that draws rows
  read since, so no frame draws the entry as it stood. Which rows are from
  before a Save is one rule, `readBeforeSave` (`./internal`): read at another
  revision than the one their source reads at now, or their source still at
  the revision the Save was drafted at. A host keeps no rule of its own: a
  revision names content and has no order, and a rule keyed on the revision a
  Save was drafted at lost a rack saved twice before its window was read
  again, drawing it where it stood before either Save. e3-ui-components'
  Schematic windows (`schematic/drafted.ts`) and schedule cells
  (`shared/schedule/cells.ts`) read by it. A host that knows of its rows only
  whether they stand from before the revision their source reads at now — the
  Sheet's pages (`sheet/use-editing.ts`' `awaiting`), the Plan's windows
  (`plan/use-plan-editing.ts`) — asks the same rule by that,
  `standingBeforeSave`: `readBeforeSave` is it, over rows read at another
  revision. What the session reads as it carries its drafts over to a source
  that moved (`merge`) is held the same way, each drafted entry as the source
  holds it there, from the revision they were carried from: a draft the
  source came to hold whole — a row removed here and by another write — is
  the session's no more, and one whose draft stands may be taken back, and
  either, drawn from rows read before, would show as it stood before the
  other write: a removed row back on the grid until its window was read
  again. Carried over at the revision the session was at already — a Save
  refused there — an entry is held from none (`from` `undefined`): only rows
  read at another revision than the one their source reads at now are from
  before it, and a count read at a revision holds it already
  (`sheet/local-rows.ts`' `layerCounts`).
- **A new entry's key is the session's to make** (`src/editing/keys.ts`,
  `EditSession.mint`; ruled 12 Nov 2026: in the session, never in the
  builders). A session is bound to a rule (`EditSessionBinding.keys`, an
  `EntryKeys`) and makes every new entry's key by it, past every key it knows
  taken: those its drafts hold — one they remove among them, the source's
  until that is saved — those a Save landed that its host has yet to show,
  those it has learned are another write's, every key of a source held whole
  as it was last observed — never the base its drafts stand at alone, an
  older collection while a request is unresolved — and what the gesture says
  it has made already. A new entry under a key a row stands under would begin
  from that row and be saved over it. A key is handled as its id, its text (a
  String key itself, any other as East prints it), so a rule keys a source of
  any key type. The shared rules:
  - `randomKeys`: a UUID.
  - `madeFromKeys`: `<from>-2`, from a template's key or a copied entry's —
    for a source the session holds whole.
  - `drawnFromKeys`: `<from>-` and eight hex digits drawn at random — for a
    source read a window at a time, where the next in a row is as often as
    not an earlier copy's out of view: the session knows none of the source's
    keys but those it has met.
  - `nextIntegerKeys`: one past the largest, the host adding the largest key
    of a source read a window at a time.
  - `placeholderKeys`: a text no key prints as, for a key a person types.
  - `pastKeys`: any of them, past the keys its host shows rows under — what
    a session over a source read a window at a time is bound to, so a new
    entry is never drawn over a row on the page.
  - `onceKeys`: any of them, made once (below).

  A builder whose app gives its own rule binds that (the Sheet's `newKey`,
  given the keys of the rows the Sheet has read). The key is the session's
  own once a gesture records its entry — one asked for and never used, a
  drop refused or a check of whether a copy can be made, is no one's — and
  while its drafts add the entry and no request holds it (`ownKeys`): kept
  through a reload beside the drafts (keep.ts, under a key of its own, so
  kept drafts read as every release wrote them). Where the source comes to
  hold it as another's — added meanwhile by another write, or held all along
  out of view and refused at Save — the session makes the entry another by
  the same rule (`merge`), and never again one it has learned is taken: two
  sessions that each add an entry may be given the same key, and the two are
  two new entries, never one changed both ways — a choice between them would
  lose one. The entry goes on under the new key as its builder says it stands
  there (`underKey`: its projection's id, an identity field its draft
  carries), and the session says so once (`renumbered`), for its builder to
  tell its person, and to move on what it holds by the old key — a selection
  left there would open the other write's entry. These leave the two a
  conflict — or no draft, where the source holds the entry whole: a key the
  session did not make (one a person typed, one an app built from the entry
  itself, a draft's kept by a release that kept none); a key of a request the
  source can't tell of, or refused only as it was sent again after no answer,
  since the source may hold the entry as that request left it, which nothing
  tells from another write's — made another key, an entry whose Save landed
  would be saved twice (over e3 the record mostly tells, after a reload too:
  the key of a Save that is not in is the session's own again); a row saved,
  removed and put back by Undo under its key, which another write took once
  the removal was saved; and a rule that can make no other. `onceKeys` makes
  a key and never another: for entries other drafts name by key (a transition
  its states), whose names a new key would leave on the other write's entry.
- **Where a gesture begins** (`EditSession.startOf`, ruled 11 Nov 2026). An edit starts from the row its person is
  looking at, captured at the entry's first change: the session's own version of it; else what its last Save left of
  it, while its host has yet to show that Save (`landed`) — the host's rows are from before the commit then; else the
  row its host shows. One rule, in the session: a host says only where its rows are (`useEditHistory`'s `original`,
  e3-ui-components' `useScheduleEditing`'s `standing`; `useEditSession`'s `entryOf`, where a collection's windows
  arrive with the stored entries their rows were made from (east-ui's `CarriedWindowType`), as a sheet's and a Plan's
  do — asked by the row's id and its position, the entry a gesture begins from; a Save is read back from the window
  that read holds its entry in (`EditSource.page`'s `EditWindow`, `carried.ts`' `editWindow` and `entryLookup`) —
  never one read on its own at the revision now, on its way while the rows are read again). A start newer than the screen would let an edit overwrite a
  change its author never saw; begun from the row shown, another write's change of another part merges at Save, and
  of the same part is a conflict to choose. The harness's sessions ask the same rule.
- **A Save never stops the editing** (`EditSession`, `src/editing/session.ts`). A session takes gestures, Undo and
  Redo while its request is on its way, while what it saved is read back, while a write has no answer and while its
  drafts are carried over to a source that moved; another view's request for the source holds its Save, never its
  gestures (`writable` says a gesture is taken, `canApply` that a Save can be sent). The request keeps the bytes it
  was sent with. Confirmed, what it left is the original of each entry it held, so what was drafted since is what is
  left to save, each change from what the Save left. A read back that differs — another write beside the Save's —
  keeps those drafts, each merged over the source's value from the version the request sent, a part both changed a
  conflict to choose; what was not drafted since goes with the history, as when the source moves under no drafts.
  Discard stays off until the request resolves. A host that tells a Save's own entries from those drafted since it
  was sent asks `sends(id)` (the Sheet's counts). Over several sessions (`EditHistory`), a session whose drafts fail
  their checks, or that holds a conflict still to choose, holds back its own changes alone: Save sends the others',
  and waits, saying why, only once nothing else can be sent. An entry first drafted while a Save was out began from
  a version read before the revision that Save made: where another write changed the same part of it meanwhile, the
  source refuses the next Save with nothing newer to move to. The session reads a refused Save's entries at its own
  revision too, once (`nameConflicts`), and where a change no longer applies there carries its drafts over at that
  revision, as to one the source moves to — the part both changed a conflict to choose — rather than wait for a
  revision that never comes. A Save refused once its every draft was taken back — Undo while the request was out, or
  while its drafts were carried over — says nothing: no draft is left for a refusal to stand over. A Save the source
  acknowledged is read back at the revision the source answered with — the one it committed, or, for a request the
  source took before and answers again, the one it is at — or a later one; once the source has read at that revision,
  there or after, an entry it holds as its edit began was put back by another write — a row the Save added, removed
  since — and is acknowledged so, never waited on for a read that would not come (`Submission.reached`). An answer that
  comes after its source has moved on — the page heard of another write while the request was out, and reads it —
  installs no revision (`EditSessionBinding.reads`, hardened 12 Nov 2026): the source may read past the one the answer
  names, and revisions name content, with no order to tell by. Installed, the source was put back at a state its record
  had left. e3 refuses a read pinned to such a state and names the one the record holds, and the page moved on — each
  such read refused (the Calendar's six of its period), every row the page shows read a second time, and what the Save
  landed laid meanwhile over rows read after it. But e3 marks a read pinned to a state as one to keep for good, and a
  browser that holds it answers by itself: where the Save had put the record back at a state the page read before — a
  change taken back by hand, and saved — nothing was refused, and the page showed that past state, the other write
  gone from it (e3-ui-components' `record/remote-edits.dom.test.tsx`, over a browser's cache). The session asks its
  source to follow its state instead (`refresh` given none), as it does when asked again, a Retry; and that source has
  read at or after the commit
  once its host says it has read its state since the answer (`EditSource.followed`, handed to `reconcile` as `settled`
  by `settledRevision`), wherever it then reads — until then only an entry that reads as the request left it is
  acknowledged. That word is taken of any source read a revision at a time, asked to follow or not: e3's paging layer
  installs no revision over a source that moved in the very turn it was asked (`PagedRuntime`'s `refresh`), and the
  session is not told — left to a read at the revision it had asked for, a row another write put back exactly
  meanwhile left its Save saving for good (the harness's `deliverPast`). A source asked to follow whose host says
  nothing any more has the Save's revision installed after all. e3's hosts say it of every record read a window at a
  time (e3-ui-components' `readSinceAnswerOf`); a host that says nothing (`reads` undefined) installs as before. A
  session takes its
  snapshot apply (`Editing.apply`) when a snapshot is first applied — one over a source at a revision, as every
  paged record's is, takes none — and an apply is compiled once for the types it applies over, East's own equality
  telling two alike, and kept for every session over them (`transformOver`). What the tab keeps of the drafts through a reload (`keptEntries`, `keep.ts`) counts a
  Save the source has acknowledged as saved, whatever of it is still to be read back: an entry it held began from
  what it left, so one unchanged since is no draft to keep, and one changed since — put back by Undo among them — is
  kept as a change from it. Kept from its original, a saved entry another write then changed came back as a conflict
  over a change already saved, and an Undo made meanwhile was not kept at all. A record slice's Save is prepared
  before it is sent (`prepare`): the request is made as Save is pressed and sent once the preparation is done, so
  nothing done meanwhile goes with it, and one that fails sends nothing and keeps every draft. Over a source read
  whole — its base the collection, with no revision to read at — a Save is read back once any entry of its shows the
  collection was read after it landed (`landedIn`): one commit lands whole, so an entry as the request left it, or as
  neither side of its change — the same part changed again by another write, or the entry removed — says it for
  them all, each acknowledged as the collection holds it. Waited on until every entry read as the request left it, a
  Save another write overtook on the same part before the source was read again waited for good, Save and Discard
  off. And a draft made while that Save was read back, from a row the collection it is acknowledged at no longer
  holds so, is carried over to that collection there and then (`draftedBehind`) — a part both changed a conflict to
  choose — where left as it began its Save was refused over the session's own base, nothing newer to move to and
  nothing to choose. A collection does not say which state of its source it is: every part a Save wrote put back
  exactly as it was by another write, before the source is read again, reads as one from before the Save, and waited
  until the page was reloaded. Only when it was read tells the two apart, and a host that knows says so
  (`platform/settled-source.ts`, hardened 12 Nov 2026): its runtime registers what its sources hold, by their ids
  (`registerSettledSources`) — the collection, once the host has read the source since it last answered a Save of the
  page's. The hooks hand the session that collection while a Save is read back (`settledCollection`, a tracked read),
  and the session acknowledges the Save at a collection that is the one its host holds (`reconcile`'s `settled`) —
  each entry as it reads there, one put back among them — or at one that holds the Save's every entry as it was left,
  which says for certain that it was read after the Save whenever its host says so; never at any other. e3's record
  runtime says it of every record a page reads whole (e3-ui-components' `record-runtime.ts`, `settledOf`). A host that
  cannot — a collection of the page's own, held at another type than the session's, or one entry's rows of a record
  (the Sheet's `entry`) — leaves the Save to what the collection's entries show, as before.
- **A Save with no answer** (`EditSession.unconfirmed`, `keptRequest`; hardened 12 Nov 2026). A write that throws, or
  answers with no revision, leaves its request unresolved (`unknown`): its source has said nothing of it yet, so Retry
  sends the same bytes, under the same request id. Over e3 the page itself asks the record what became of the Save
  (e3-api-client's `record-line.ts`), and the session hears of it only once that is known: `applied`, with the revision
  the record is at as it answers, and nothing applied twice; `not_saved`, with why, where it isn't in and never will be;
  `unknown` where the record can't tell any more. `applied` after other writes is then the source's own word that the
  Save landed, and it is read back as any Save is. That revision is at or after the Save's commit, so an entry read there as its edit
  began was put back by another write, and is acknowledged so (`Submission.reached`) — at that very revision too, where
  a row the Save added may be gone again. And a revision names content, as an e3 record's state hash does: a record
  put back exactly is at the revision it was at before, so a source that answers with the very revision the Save was
  drafted at, or reads there once it has read at the one it answered with, holds that content again, and the Save is
  read there (`EditSession.putBack`) — waited on for the source to move, it stayed saving for good. A request the
  source can't tell of is not sent again: Retry reads the source first, and sends only what isn't in
  (`EditSession.look`). So does any Save after it, a person's or an automatic one, also where every change of the
  request was taken back and so nobody was told (2 Jan 2027). Sent beside it, the later one was the request that a
  reload kept, or took its place as it was not known either: what the earlier one had written stood, and what its
  person had put back was gone, with nothing asked. A source that
  takes a request it has forgotten checks it afresh, and refuses one that had landed over what its own first sending
  wrote. Neither is taken at its word. Taken so, a new row the first sending saved read as another write's under the session's key, was
  made another key and saved twice, and a row it removed, put back by Undo since, was gone. Each entry of such a
  request is judged by what the source holds of it as the drafts are carried over (`merge`), a part at a time
  (`EntryMerger.eitherBegan`): held as the request left it, it began from what was sent, and a draft made since is a
  change from that; held as the edit began, from that; held as neither — another write's value — from whichever makes
  the draft's difference a conflict to choose, never given up for the other write unasked. Where a conflict already
  waits on the entry, the candidate beside what was sent is what both sides began from (`beganOf`), never the entry's
  original alone: a later Save of the entry, read back beside another write, leaves the source's value for its
  original, and judged from that the conflict went — after a Save lost, retried and refused, an Undo, a Save and a
  Redo, the next Save wrote the person's value over the other session's (the every-state walk of a source read whole
  found it; its replays are `session-model.test.ts`'s). A whole new row or a
  removal is judged whole, never merged with another row a part at a time. A new entry of the request's is made no
  other key, and a key a request leaves a row under is known taken. The tab keeps the request beside the drafts, under
  a key of its own (`keep.ts`, `<key>:request`): the page that loads puts the session back as it stood and asks the
  source what became of the request, whichever way the source is read, so a
  reload while a Save has no answer loses nothing drafted since and asks of nothing the Save had saved. What was in
  counts as saved, also where another write has taken it out since (`keep.dom.test.ts`). A later Save
  that lands says nothing of an earlier request that its source refused only as it was sent again, and that is still
  to be judged — a source checks a row's change against that row alone — so the earlier one's rows stay as their person has them and are read once it has. Its tests: the harness's
  named replays (`model/`), `session.test.ts`, `merge.test.ts`, `keep.dom.test.ts`, and on e3 itself, e3's answers
  lost at the harness's fetch, e3-ui-components' `record/unanswered-save.dom.test.tsx` — a Save e3 remembers,
  answered: saved once, an Undo since still to save, another session's change of the same part no conflict; and one
  of a page it has forgotten, sixty-four other pages on, `unknown` and judged by evidence: taken out, the Record there
  saves a new crew member twice — and `record/remote-edits.dom.test.tsx`, a Save whose row another session put back
  exactly before its answer. What stays, by design: of a request the source can't tell of, nothing it holds tells
  whether it took it — so a row another write changed meanwhile may be asked of where its person has nothing to save.
- **The editing core's proof harness** (`src/editing/model/`, in the unit suite). It runs the code itself through
  what can happen to it, never examples (`explore.test-utils.ts`):
  - **Every ordering to a depth** (`everyOrdering`): each from a fresh model, two operations whose order is no matter
    in one order only, and seeded random runs past the depth — each checked after every operation and again once
    brought to rest (`session-model.test.ts`, `history-model.test.ts`).
  - **Every state** (`everyState`, `states-model.test.ts`): a model whose people are budgeted — so many gestures and
    choices, so many requests, so many of another session's writes — can be in finitely many states. Each is told by
    its print (`fingerprint`): every field the record, the sessions, the history and their people's steps hold,
    private ones too, each object once and what is shared read as shared, ids drawn at random named by their order.
    Every operation is run from every state until none is new, so what the harness holds then holds of every state
    the code can reach under those budgets, however many operations away. A field added to `EditSession` or
    `EditHistory` is in the print unless it is named as no state (`SESSION_NO_STATE`): a cache, or a counter that
    only counts.
  - **One session** (`world.test-utils.ts`, run by `session-model.test.ts`). `record.test-utils.ts` is a small record
    that checks a Save's batch as `Record.onApply` does — East's patch apply a row, a revision a commit, a Save its
    page's name and a number, so one sent again is answered at the revision the record is at, as e3 answers one, and
    never applied twice (`remembers`: how many pages it remembers, 64 by default, as e3 does; 1 for a record that
    forgets a page as soon as another writes, and then can't tell of its Saves, which the families of a Save with no
    answer are run over too) — and the world is sessions over it, each with a screen of its own, driven as `useEditSession`
    drives one, with every operation that can meet in one: gestures — a row changed, removed and added, a removed key
    added again and an added row changed and removed, by its person and by another session alike — an optimiser's
    result, Undo, Redo, Discard, a
    conflict's choice — one at a time, or every one — a Save prepared before it is sent, its preparation failing, its
    answer, an answer lost and asked again, an automatic Save, the page reloaded with its drafts kept, another
    session's write, a revision heard of before its rows are read, reads landing a row at a time, a screen redrawn
    late — over a source read a revision at a time, or read whole (`inline`), its base the collection itself. It
    holds, of every ordering: a gesture is taken and changes what it names alone; a Save writes what its
    person's screen showed as it was pressed, and changes a field only from a value they had been shown; an automatic
    Save writes the screen as it stood before an optimiser's result no person's Save has taken, and nothing from
    where Undo or Redo left the steps, and is there exactly while it has something it may send; a Save changes a
    field only from a value its person's screen showed, or the card of a conflict they chose at — a conflict that
    waits shows nothing by itself, so a change taken back by hand while one waits (`revert`, `restore`, a new row
    removed again) leaves nothing of the other side's to be written over; no change is lost,
    and none is sent twice; while a conflict waits no Save is
    offered and no request made, a person's or an automatic one, of the row in conflict or any other of its record;
    a conflict is asked only of a change still to save, and never again once chosen; Undo then Redo is where it was; and answered, read and
    chosen, every session is idle with its screen the record.
  - **One history over a session a record** (`desk.test-utils.ts`, run by `history-model.test.ts`): one person over
    two records, as the Roster's duties and weeks are — a gesture in one record or across both, an optimiser's
    result in either, Undo, Redo, Discard (the history's, or one record's banner's), Save, an automatic Save, each
    record's request answered, unanswered or lost and asked again, and each record's reads landing late. No one else
    writes there, so what the person should see is known exactly. It holds: one step a gesture, taken back and
    replayed whole, and each session's own steps the history's steps' parts in it; the screen the person's steps,
    through every Save; each record's request what its person saw; an automatic Save stopping at the first result
    that waits in any record, in the order the gestures were made, and there exactly while it has something it may
    send; one request a record at a time; and at rest each record holding what its screen shows.
  - **A screen never goes back**, held of every ordering and state since 11 Nov 2026: a field never shows a value
    the record held before the one the screen last showed there — which of the record's writes a shown value is,
    read no later than the newest revision its source has read at, or its own Save.
  - **What it only counts**, and holds nothing of yet: the orderings in which a session's steps went under its
    person as the source moved, those in which a person was asked
    to choose, with nothing to save, over a row of a request that had no answer and was refused when sent again, or
    that the record can't tell of (above: one it never took, or one of a page it has forgotten — never one it took and
    remembers, which it answers: held of every world read a revision at a time), those in which a Save over a
    source read whole whose host cannot say what it read (`says` false) waited for good, every part it wrote put back
    exactly, and those in which a Save's late answer put its source back at the revision the Save committed, its rows
    drawn there (`lateAnswer`, `readEarly`: counted only of a host that cannot say, `says` false). Each is a fault
    still to close, never a behaviour to keep. A source whose host says when it has read since an answer — every world
    but those run with `says` false, as e3's record runtime and its paging runtime say it of a record — has its Saves
    read back once its host has read the record since the answer, and is never put back at a revision it has passed:
    a Save that still waits then, or an answer that takes a screen back, is a fault the harness holds. The read a
    host makes after an answer is an operation of its own (`see`, there whatever the record's revision: a request
    answered again leaves it where it was), and so is the record taking a Save apart from the answer's arrival
    (`land`, then `deliver`), so another session's write and the page's read of it fall between the two — or the
    answer arrives in the very turn its source is told of the record's state now (`deliverPast`): the revision the
    session asks for is installed no more, as e3's paging layer installs none over a source that has moved since it
    was asked, and the session is not told.
  - **A new entry's key** (`keys-world.test-utils.ts`, run by `keys-model.test.ts`): sessions that each make their new
    rows' keys by one rule — the next in a row, or the next Integer — beside another session that saves rows of its own
    under the very keys that rule makes, over a source read a revision at a time — where such a row may stand out of
    view, shown by no page, found taken only as a Save is refused — or whole: rows made, changed and removed, Undo,
    Redo, Save and every way its request can go, and the page reloaded with its drafts and its keys kept. Every row carries a tag nothing changes, so it is followed whatever key it comes to stand under. It holds: a
    key made is free — never one the session holds a row under, one its last Save landed, one the page shows a row
    under, nor, read whole, one the collection as last read holds; no row is saved over one someone keeps, and none
    twice; a key the session made for a row still to save is never a conflict to choose; each row a person made is on
    their screen under one key, at the value they put it at; and at rest every row made and kept is in the record
    once, every row another session added there as it was added. A person is asked to choose only over a key their
    session does not hold as its own — after a page reloaded with a Save unresolved, and where a row saved, removed
    and put back by Undo finds its key taken — and a world where someone was is held to this alone: no row is saved
    twice, and it converges.
  - **What it does not model yet:** a source that is an ordered list (an Array with an identity field, its entries
    placed before and after one another), and revisions that name content — its record's
    are a count, where an e3 record's is its state's hash, so a record put back exactly is at the revision it was at
    before: held by `session.test.ts` and on e3 itself (e3-ui-components' `record/remote-edits.dom.test.tsx`).
  - **Using it.** A change to what the harness loads — `session.ts`, `history.ts`, `merge.ts`, `keys.ts`, `landed.ts`,
    `draft.ts`, the harness itself: `model/proof.json`'s `reads`, which `test/editing/proof-reads.spec.ts` holds to
    the harness's own imports — is proved before it lands. The proof is `make proof-editing` from `libs/east-ui`: the
    harness past the budgets the unit suite runs it at, some hours of a core's time, in the parts that
    `PROOF_EDITING_PARTS` lists in `libs/east-ui/Makefile` (`PART=` runs one, `LIST=1` says which tests it runs).
    `orderings` is every ordering an operation deeper with twenty times the random runs, of one session, of one history
    over two records and of the choices (`EDITING_MODEL_DEPTH=1 EDITING_MODEL_RUNS=20`, some 40 minutes); `keys-1` … that
    of new rows' keys, with their every-state walks; `states-fields-1` … and `states-whole-1` … every state under each
    family's larger budgets, a draft shape each (`EDITING_MODEL_STATES=1`). A numbered part is a share of its group's
    tests, dealt out by their places (`share.test-utils.ts`, `EDITING_MODEL_SHARE=2/6`), so how many parts there are is
    that list's alone to say: a group runs whole in however many it has. A test of a file dealt out is registered by its
    dealer, never by Vitest's own `it`, and `test/editing/proof-parts.spec.ts` fails where the parts together do not run
    each test of the harness once. The longest walks come first in `states-model.test.ts`, which brings the shares
    nearest to one length; no share is shorter than its longest walk. It runs with
    `--silent=false --reporter=verbose`, which shows what each exploration covered, and the walks left to another share
    as skipped. CI runs it, a part a job, for a pull request labelled `proof:editing`,
    nightly on main and by hand (`.github/workflows/proof-editing.yml`), never at every push: a proof that passed is
    recorded against the content it read — the git ids of the paths `proof.json` names, what the harness loads and
    what it is run on — so the same content is proved once, and the workflow's `editing proof` check, seconds on every
    pull request, fails one that changes any of `reads` until the proof has passed on what it holds, saying to label
    it. A fault the harness finds is added to its replays, by name, each proved to fail over the code as it stood. A
    check added to it is proved to bite: the code broken by hand where the check should catch it, the harness run,
    the break put back.
- **An automatic Save** (`src/editing/autosave.ts`, `use-autosave.ts`, `autosave-choice.ts`). Where a builder keeps a
  session or a history (`useEditSession`, `useEditHistory`), the history bar's Save is a split button: its chevron opens
  the choice — one switch, Autosave (ruled 11 Nov 2026: the theme's switch and its one word, never a pair of choices to
  read). It begins where the builder's author says — `useEditSession`'s and `useEditHistory`'s `autosave`, which each
  builder gives its payload's (ruled 11 Nov 2026: a Boolean the author writes or data drives); off, said nothing — and
  follows the author's word as it moves, until its viewer flicks it: the viewer's own choice is then kept for the
  builder in the browser, by its data set (`EditingScope`) and its view, and stands over the author's, so a choice made
  over one data set never saves another's (`autosave-choice.ts`' `beginAutosave`; kept state's `useKeptValue` reads a
  choice as kept, nothing while none is). The switch is within reach in every form of the bar, so an author's on is
  never one nobody can turn off: a phone's row shows the buttons themselves where they fit — Discard, and Save's chevron
  a square on Save's edge — and where it is short of them (ruled 11 Nov 2026) More, an ellipsis square in Discard's
  place, which opens the switch and Discard changes in the frame's bottom panel; the row is its five squares either way
  (`HistoryBar.tsx`' `MoreControl`, the `editHistory` recipe's `whereRowIsShort`). On, the changes are sent a pause (two seconds) after
  the person's last act — a gesture, a key pressed, a pointer let go — one request at a time; never under a held
  pointer, a drag, an open editor (the bar's `editing`) or a run of the optimiser (`locked`); at once as the tab is
  hidden. What fails is tried again, each wait twice the last up to a minute: a Save that could not be sent, one that
  is not in for want of a connection or of a person signed in, or for no reason its source gives, a write with no
  answer, and a read back that failed. The rest waits for its person (`EditSession.canAutosave`): a Save the source
  refused, or one that is not in for any other reason, for their next change or their Save, and one the source can't
  tell of for their Retry, while something is left to save. One timer a session or history, shared
  by every form of the bar its toolbar draws, there while a bar shows it. It sends through the session itself, never the
  bar's `onAction`, so it commits no open editor. An optimiser's result is never sent by itself
  (`EditSession.heldFrom`): what was changed before it goes, and the result and every change made after it — in any
  session of a history, in the order the gestures were made — wait for a person's Save, which takes every step done so
  far; an Undo of the result ends the wait too. While one waits, the split button — Save and its chevron, one outline —
  wears the Elara ring (`theme/elara-ring.ts`), and Save's tooltip and the panel say why. Nor is an Undo or a Redo
  ever sent by itself (ruled 11 Nov 2026, `EditSession.stepped`): an automatic Save sends only from where the last
  change left the steps, so a person who steps back to look has saved nothing, and one who wants an earlier state
  saved presses Save, which takes where the steps stand as theirs — Save's tooltip says so meanwhile. Back where the
  last change left them nothing waits; the next change is saved with what stands under it; over several sessions the
  step is the history's; and where the history goes, or the page reloads, what Undo left waits as it did. Where the history that held a result goes — a carry-over, a read back beside
  another write, a reload — every draft waits. An automatic Save shows on Save alone, its live dot: its words in the row
  would come and go every few seconds. A collection whose every Save is a person's keeps no choice
  (`useEditSession`'s `manualSave`): the query builder, whose Save asks a new query its name, which an automatic Save
  would pass by — so a host whose Save asks the person something first opts out, never the bar. The chevron draws
  in Save's own ink (ruled 11 Nov 2026: one button, one ink): the bar's while Save would save or shows a Save out,
  the tick's quiet ink — at full strength, the chevron live still — while there is nothing to save, and no colour of
  its own while Autosave is on, which the switch says. The chevron is named
  `Automatic saving`: beside Save, no second button holds `Save` in its name, so whoever asks the page for Save by a
  part of its name — a script's `getByRole("button", { name: "Save" })`, a voice — finds Save alone. The two parts
  stand edge to edge, the edge between them the chevron's, and the bar is no wider for the chevron: with the split
  its five squares stand 4 apart in place of 8 and the chevron takes the 16 that leaves (12 where the bar is its
  buttons alone), so no toolbar's row folds sooner than it did — a row may have a few pixels to spare at a width
  that matters, as the Calendar's has at 768. Under a touch pointer each square, and the chevron, takes its target's
  height alone, none a tap meant for the one beside it (`editHistory`). In a phone's frame the chevron is a square of the second row on Save's edge, there
  where the row holds its six squares whole — the recipe's rule over the row's own width (`ROW_HOLDS`: 280px of the
  row's content, the five squares and its own, the eye's 48 more while it is in the row; so from a 308px frame, 356px
  with the eye) — and its choice opens in the frame's bottom panel, as the row's conflicts do. The drafts' count gives
  way to the six until the row holds its room too (`ROW_COUNTS`: 310px; a 338px frame, 386px with the eye): between
  the two widths it is a pixel wide, its words wrapped under its clip, and takes none of the row. Short of the six
  (ruled 11 Nov 2026: the buttons themselves wherever they fit, More only where they do not) there is no room for a
  sixth square of any kind: the chevron is not there, Save is a whole square
  and More stands in Discard's place: one press opens the Autosave switch and Discard changes in the bottom panel, and
  Discard changes discards at its one press — the press of More came first, as the row's own Discard asks first in its
  band. Both forms are in the page and the recipe shows one (`whereRowIsShort`, the exact other side of the chevron's
  width); a bar no row asks its width — outside a frame, or in a page that lays nothing out — draws the buttons
  themselves. Each square's icon stands at its middle on whole pixels: the `iconButton` recipe's glyph is an even 14px
  in its 28px square, and Save's tick and its chevron stand higher by what Font Awesome draws them below their boxes'
  middles. The browser suite holds all of it on the page's e3 (`autosave.spec.ts`, `builder-frame-phone.spec.ts`).
- **The data set editing belongs to** (`EditingScope`, `src/editing/scope.ts`).
  A host whose sources are one data set's names it — e3-ui-components'
  `E3Provider` names the server, repository and workspace — and each
  session, history and draft kept through a reload is held under it, so the
  same view over another data set in the tab, its sources of the same names,
  never takes them. With none named, a page's sources are its own.

## A part's own pointers

A part that takes pointers of its own, off the shared drag layer, takes them
through `src/pointer/` (exported from `./internal`) — never pointer handlers
or window listeners of its own, and never an owner, a finger count or a
"pressed" flag kept in the component (ruled 12 Nov 2026, after a phone's
canvas was left zooming under one finger). One rule holds every such gesture,
in one place:

- `gestures.ts` (`makeGestures`, pure): one gesture in flight on a surface,
  and whose it is. A press begins it and its pointer owns it — that pointer's
  moves alone drive it — and it ends once: released by its own pointer, when
  it lands, or let go of, landing nothing — a second finger put down, a new
  press while it is in flight, its pointer taken back by the browser or its
  capture lost, a mouse moved with its button no longer held, the window
  losing the page. Two fingers pinch, between a start and an end; a third
  does nothing. Its tests walk every state two fingers and a mouse can bring
  a surface to — each event heard or never heard, in every order.
- `touches.ts` (`makeTouches`, pure): the fingers a surface holds and the
  pinch between two of them. A finger is gone as it lifts, is taken back or
  loses its capture, and one whose end is never heard is let go of as the
  page's next first finger lands or the window loses the page.
- `surface.ts` (`useSurfaceGestures`): the handlers a surface's element
  carries, over that rule — every pointer it takes captured, the window
  listened to only while it holds one, and a surface inside another keeping
  its own pointers' events (`contained`). A surface whose children are
  pressed in their own right — a list of cards — captures none
  (`capture: false`): a captured pointer's click is the capturing element's,
  never the child's it pressed. A part says only what a press begins, what
  its drag draws, what its release lands and what letting go puts back.
- `follow-pointer.ts` (`followPointer`): a drag begun on one of many
  elements — a resize handle, a line drawn out of a port, a card carried
  across a canvas — handed its press and followed at the window, by the same
  rule.

The drag layer's sensor holds its drags to the same (`src/dnd/sensor.ts`).
Two parts here follow a pointer of their own: the Matrix's slice resize
(`collections/matrix/`) — left on window listeners with no cancel, a touch
the browser took back left every later pointer resizing the slice — and the
SnapGrid's three resize handles (`layout/snap-grid/editor.tsx`): left on
listeners of the handle's own, another pointer's move over a handle snapped
the tile and its lift landed the resize, and a resize whose handle went under
it — the selection let go mid-drag — never ended, its preview left standing.
Esc lets go of a resize in flight, landing nothing, before it lets go of the
selection.

There are still three handles (#1962 L15), on a selected tile and on a group
a host's inspector selects (`editor-tile.tsx`, `editor-cells.tsx`): the width
handle (`data-handle="span"`, at the middle of the right edge) drags the right
edge, the height handle (`height`, at the middle of the bottom edge) the
bottom edge, and the corner (`both`, at the bottom right) both. The other three corners are marks
and drag nothing. Each move snaps to the grid, a whole number of cells, and
previews as it goes; letting go writes one step (`layout.ts`' `sizeBy`).
Along its group, with a neighbour after it, the room moves between the two,
neither going under its least size. Otherwise the node alone changes, growing
no further than the group's empty room, or than the group's room across it: a
tile as tall as its row grows no taller by its height handle. A move that
snaps to nothing writes nothing and adds no step to the history. `[` and `]`
move the width handle one cell, `{` and `}` the height handle. The showcase's
`snap-grid-handles.spec.ts` drags each handle and holds that edge to the grid.

The page's held pointers are read through the same record. The automatic
Save waits while a pointer is down (`editing/use-autosave.ts`), and counts
the fingers down by `makeTouches`: counted by hand, one finger whose lift a
phone never said held every Save back until the page was left.

Which of e3-ui-components' builders are surfaces, and what a test of one
fires, is in its CLAUDE.md › A part's own pointers.

## Field form

A builder's inspector shows the selection as a typed form: east-ui's
`Fields.specs(R, hints)` resolves a struct's fields into specs, and
`FieldForm` (`src/forms/field-form/`, #1147) draws each one as the shared
`Field` around the shared input its East type takes (`isTypeEqual`) —
`StringInput`, `IntegerInput` / `FloatInput`, `Checkbox`, `DateTimeInput`,
`Select`, `TagsInput` — a variant of up to four `NullType` cases a
`RadioGroup` instead of a `Select`, in every form (#1473) — each mounted with a payload built from East's
`defaultValue` of its type, never a control of its own. What is typed is one
edit when the focus leaves the field or on Enter, and Esc puts it back; a
choice is an edit at once. A field that differs from `baseline` is tinted
(`data-dirty`; the `fieldForm` recipe lays the fields out). It is a React part
for renderers, as `BuilderFrame` is. Inside a `Field`, the shared date input
takes the field's label and read-only as the Ark inputs do.

Every field is one column (#1220): its label, its control's line — the
input filling it, an Option's Set or Clear at its end (`data-field-line`,
`data-field-side`) — and its help line. Each input is the design system's
Input size, so every kind stands on one 32px line (44px on a coarse
pointer); fields sit 16px apart, a nested struct's head 8px over its first
field. A text, a choice or a printed value longer than its box ends in an
ellipsis, its control titled with the whole (#1250). The showcase's
`inspector-form.spec.ts` measures it in the Sheet's, the Plan's, the
Flowchart's and the Schematic's inspectors.
In a pane taken to the frame's whole body (`[data-pane-whole]`,
`theme/pane-whole.ts`' `IN_WHOLE_PANE` and `WHOLE_PANE_GRID`; a hand test,
8 Dec 2026), the form lies on a grid of as many columns as its width holds,
each at least 280px wide and 32px apart: a plain field a cell, a group a
band across the grid under a rule with its fields on the same columns, a
line field's label over its choices, a block (a case's fields) a band of
its own. The showcase's `record-inspector-whole.spec.ts` measures it.

The field a host names (`focus`: an issue gone to, a new row's title) takes
the keyboard and comes into view whole by the least scroll that shows it —
in a pane's body from the pane's start, as a pane opened afresh shows it.
`DockPane` marks its bodies (`data-dock-body`): a body shows a subject at a
time and keeps its scroll from one to the next, and begun from where the
subject before left it, a field already in view scrolled nothing — the
banner of the issue that named it left out of sight above its ringed field
(hand test, 13 Nov 2026). What scrolls outside the pane, the page, begins
where it stands. One rule, in the form (`scrolledFrom`), for every builder's
inspector: `field-form.dom.test.tsx`, and in a browser the showcase's
`roster-inspector.spec.ts`.

A field an issue names (`issues`) takes the warn wash; given the issue's words
with it — a map from the field's key to what its issues say — it says them
under it, after its help, on a line of its own in the warn's ink
(`data-field-issue`, ruled 13 Nov 2026). The reason is then where the
keyboard is when the issue is gone to, whatever of a banner over the form is
in view: a panel too short to hold a refusal's banner and its field together
showed the field and cut the banner, and nothing by the field said why it was
ringed (hand re-test, 13 Nov 2026). A bound the field's number breaks is said
once, by its help line: an issue that only repeats the bound — a builder's
readiness raises a breach in the bound's own words — is dropped.
`field-form.dom.test.tsx`, `field-form-bounds.dom.test.tsx`, and in a browser
the showcase's `roster-inspector.spec.ts`.

The shared inputs' sizes are one line each — `theme/field-chrome.ts` ›
`fieldHeights`: `sm` 26px, `md` 32px, `lg` 44px — set on each control's
bordered box (the input, the select's trigger, the number's root, the date's
shell, the tags' control) with what it holds centred. Chakra's default
recipes merge beneath ours and give their sizes a `textStyle` (14px on 20px)
that outranks a size's own `fontSize`: a size variant that sets a font clears
it (`textStyle: "none"`). `field-heights.spec.ts` holds every kind to its
size's line.

## Platform function registration

East programs declare platform functions (e.g. `Clipboard.copy`,
`State.bind`, `Slice.bind`) in `@elaraai/east-ui`'s `src/platform/`. Each
declaration is just a typed signature — the actual side-effecting
implementation lives **here**, in `east-ui-components`, and must be
**registered at module load** before any East IR that calls it gets
compiled.

Without registration the runtime errors with
`Platform function '<name>' is not available`.

### How it works

`src/platform/registry.ts` holds a single list of registered
`PlatformFunction[]`. The IR compiler queries it via
`getRegisteredPlatformImplementations()`. Modules add to the list by
calling `registerPlatformImplementation(...)` at top level — pure module
side-effect, no factory, no provider.

```ts
// src/platform/clipboard/index.ts — minimal pattern
import { type PlatformFunction } from "@elaraai/east/internal";
import { Clipboard } from "@elaraai/east-ui";
import { registerPlatformImplementation } from "../registry.js";

export const ClipboardImpl: PlatformFunction[] = [
    Clipboard.copy.implement((text: unknown) => copyToClipboard(text as string)),
];

registerPlatformImplementation(ClipboardImpl);
```

### Three impl flavours

1. **Pure / browser-API only** — `src/platform/<name>/index.ts`. No
   React, no store. Examples: `clipboard`, `download`, `share`.
2. **Stateful (needs reactive store)** — alongside
   `src/platform/state-runtime.ts`. Pulls in `UIStore` and
   `registerReactiveTracker` so reads register dependencies and writes
   notify subscribers. Reference: `state-runtime.ts`'s `StateImpl`.
3. **UI-bound (needs React component context)** — co-located with the
   component, registered the same way. Reference:
   `src/feedback/toast/index.tsx` (`ToastImpl`) and
   `src/overlays/overlay-manager.tsx` (`OverlayImpl`).

### Ensuring the side-effect runs (TWO re-exports required)

`registerPlatformImplementation` only fires when the containing module
loads, and a module only loads if something in the bundle imports it.
A new platform impl therefore needs **both** re-export hops — missing the
second is the classic *"Platform function 'xxx' is not available"* runtime
error even though the impl file exists:

1. **impl module → `src/platform/index.ts`**

   ```ts
   export { ClipboardImpl } from "./clipboard/index.js";
   ```

2. **`src/platform/index.ts` → `src/index.ts`** (the package barrel) — this
   is the hop that's easy to forget. `src/platform/index.ts` is not itself
   pulled into the bundle; the top-level `src/index.ts` must re-export the
   impl symbol so the module actually loads:

   ```ts
   // src/index.ts
   export {
       StateImpl, StateRuntime,
       SliceImpl, SliceApplyImpl,   // ← add the new impl here too
       ClipboardImpl, DownloadImpl, ShareImpl,
   } from "./platform/index.js";
   ```

**Checklist for any new `*.bind` / platform call:** declare in
`@elaraai/east-ui`'s `src/platform/<name>/` → implement +
`registerPlatformImplementation(...)` here → re-export the impl from
`src/platform/index.ts` → re-export it again from `src/index.ts`. Skipping
the last step compiles fine but fails at render with
`Platform function '<name>' is not available`.

For UI-bound impls inside a component module (`Toast`, `OverlayManager`),
make sure the component is imported from `src/index.ts`.

### A host's own platform functions (#1870)

A host may compile a page with platform functions it registers nowhere (an
app's navigation). A core component's callbacks were compiled with the page;
an extension's payload is decoded as it renders (`extension/registry.ts`), so
its callbacks are compiled then. The host passes its platform to
`EastChakraComponent` as `platform`; the root provides it beneath
(`platform/host-platform.ts`' `HostPlatform`), and the dispatcher decodes with
`platformWith(host)`: the host's implementations over the registered ones, one
list a host's array while the registrations stand, the decode memo keyed on
it. With none given, the registered implementations alone, as before.
`extension/host-platform.dom.test.tsx` holds it.

### Re-registering a pure impl shipped from `@elaraai/east-ui`

Some pure-JS impls live in `@elaraai/east-ui` (e.g. `SliceApplyImpl`).
The shim here just re-exports and registers:

```ts
// src/platform/slice/index.ts
import { SliceApplyImpl } from "@elaraai/east-ui";
import { registerPlatformImplementation } from "../registry.js";

registerPlatformImplementation(SliceApplyImpl);
export { SliceApplyImpl };
```

Then add `export { SliceApplyImpl } from "./slice/index.js"` to
`src/platform/index.ts`. Stateful platforms (e.g. `slice_bind`) still
need a runtime impl written here in the flavour-2 style.

## React best practices

These rules apply to every component in this package. They reflect
React 19 conventions and the patterns established in this codebase.

### Memoization

Every component MUST be wrapped in `memo()` with a custom equality
function using East's `equivalentFor`:

```tsx
const fooEqual = equivalentFor(Foo.Types.Foo);

export const EastChakraFoo = memo(function EastChakraFoo({ value }: Props) {
    // ...
}, (prev, next) => fooEqual(prev.value, next.value));
```

**Why:** East values are immutable, so a structural comparison prevents
re-renders when nothing changed. It must be `equivalentFor`, not
`equalFor` (#809): `equalFor` treats every pair of functions as equal, so
a value whose only change is a callback that captured new data — an
`onClick` over a new selection, a Plan resolver over a new lookup — would
bail here, and the renderer would keep calling the stale closure.
`equivalentFor` compares a function by its IR and its captured values.

Include additional props (e.g. `storageKey`) in the comparator:

```tsx
(prev, next) => fooEqual(prev.value, next.value) && prev.storageKey === next.storageKey
```

#### Data changes vs closure changes

Because the memo lets a closure-only change through, a new `value` does
not mean new data. Anything that RESETS local state or re-derives from the
value's data keys on the DATA, never on `value`'s identity:

- `useValueSync(value, fooDataEqual, sync)` — the interactive-state
  re-sync (below): runs `sync` only when `fooDataEqual` (the type's
  `equalFor`) says the data changed.
- `useDataStable(value, fooDataEqual)` — a value whose identity changes
  only with its data. Key memos, effects and overlay resets on it (read
  only data through it — its closures may be stale).

Callbacks are always taken from `value` itself, so the latest closure runs.

### useMemo

Use for:
- Derived props from East values (`toChakra*` conversions).
- Extracted callbacks from East style options
  (`getSomeorUndefined(style.onFoo)`).
- Computed data (column definitions, date ranges, slot positions).
- Reactive state slices when destructuring consolidated persisted state.

Do NOT use for:
- Simple property access (e.g. `value.items.length`).
- Already-primitive values or stable references.
- Object literals used once in JSX (inline instead).

### useCallback

Use for:
- Event handlers passed to child components or DOM.
- Callbacks that update persisted state.
- Handlers passed to TanStack Table (`onSortingChange`,
  `onColumnSizingChange`).

Wrap East-side callbacks with `queueMicrotask`:

```tsx
const handleClick = useCallback((details: { value: string }) => {
    setPersistedState(prev => ({ ...prev, selectedValue: details.value }));
    if (onClickFn) queueMicrotask(() => onClickFn(details.value));
}, [onClickFn, setPersistedState]);
```

### useState vs usePersistedState

`usePersistedState` (with `storageKey`) for **user layout preferences**
that should survive reloads: sort config, column widths, splitter
positions, expanded/collapsed state.

Plain `useState` for **transient interaction state**: row selection,
hover, loading indicators, drag state, scroll position.

`usePersistedState` accepts a single consolidated state object per
component — avoids sync issues between independent localStorage keys.

### Props pattern

Components receive East values via a `value` prop typed
`ValueTypeOf<typeof Foo.Types.Foo>`. Extract optional style fields with
`getSomeorUndefined`:

```tsx
const style = useMemo(() => getSomeorUndefined(value.style), [value.style]);
const onFooFn = useMemo(() => style ? getSomeorUndefined(style.onFoo) : undefined, [style]);
```

### Interactive-state renderer pattern (MANDATORY)

Per `[UI controlled components]` memory. Canonical reference:
`src/forms/input/index.tsx` — every interactive renderer must mirror its
structure (local `useState` + `useValueSync` re-sync + `queueMicrotask`
for callbacks).

```tsx
const fooEqual = equivalentFor(Foo.Types.Foo);   // the memo
const fooDataEqual = equalFor(Foo.Types.Foo);    // the re-sync gate

export const EastChakraFoo = memo(function EastChakraFoo({ value }: EastChakraFooProps) {
    // 1. Local state, initialised from the East value prop.
    const [state, setState] = useState(toInitial(value));

    // 2. External DATA changes push into local state — a closure-only
    //    change never resets it (#809).
    useValueSync(value, fooDataEqual, () => setState(toInitial(value)));

    // 3. Callbacks extracted + memoised.
    const onChangeFn = useMemo(() => getSomeorUndefined(value.onChange), [value.onChange]);

    // 4. Event handler: compute next OUTSIDE any updater,
    //    setState THEN queueMicrotask as two top-level statements.
    const handleChange = useCallback((next: T) => {
        setState(next);
        if (onChangeFn) queueMicrotask(() => onChangeFn(next));
    }, [onChangeFn]);

    return <ChakraFoo value={state} onChange={handleChange} />;
}, (prev, next) => fooEqual(prev.value, next.value));
```

**Six renderer-bug violations PRs MUST NOT land with:**

1. `onXxx` callback exists but no local `useState` for the state it
   drives.
2. `useState` exists but no `useValueSync` re-sync — stale when the
   parent's data changes. (A bare `useEffect(..., [value])` is wrong too:
   it resets on a closure-only change, #809.)
3. Callback fired synchronously (no `queueMicrotask`).
4. `queueMicrotask` (or any side effect) placed **inside** a
   `setState(prev => ...)` updater — StrictMode invokes updaters twice
   and fires the callback twice. Always compute `next` outside the
   updater; `setState(next)` and `queueMicrotask(...)` are separate
   statements.
5. Handler bypasses `setState` and relies solely on
   `callback → State.write → Reactive.Root → new prop → UI update`
   (widget is inert without a bound callback).
6. `onXxx` used bare from `value.onXxx` instead of `useMemo(() =>
   getSomeorUndefined(value.onXxx), [value.onXxx])`.

**For `next = !prev` (Toggle-style):** read `prev` from the closure over
the state variable and add it to the `useCallback` deps. Do not read
prior state inside the updater.

**Applies to:** `Toggle`, `Accordion`, `Tabs`, `Carousel`,
`SegmentGroup`, `Collapsible`, `Disclosure` (show-more), `Steps`,
`OptionList`, every `forms/*` renderer (`Input`, `Select`, `Combobox`,
`Slider`, `Switch`, `Checkbox`, `TagsInput`, `TextArea`, date/time),
`TreeView` (expand/select), `DataList` (selection). Any future
interactive primitive.

### Controlled vs uncontrolled

When adding persistence to Chakra components that support both
`defaultValue` and `value`:

- **Without `storageKey`:** pass through the East value's
  `defaultValue` / `value` as-is (uncontrolled).
- **With `storageKey`:** switch to controlled — pass
  `value={persistedState.x}` and update via `onValueChange`.

```tsx
{...(storageKey
    ? { value: persistedState.selectedValue }
    : { defaultValue: getSomeorUndefined(value.defaultValue) }
)}
```

### A Table's and a Value tree's phone form

At 560 px of its own width or narrower each draws its phone form by itself, no flag (FR10, ruled 4 Nov 2026): the Table pins one column and pages the rest (`collections/table/phone-fit.ts`, pure), no sideways scroll, every word whole; the tree's rows are measured, a branch 44, a field at least 36. The showcase's `visual-invariants.spec.ts` holds both.

### Virtualization (Table, and the Plan and the Sheet in e3-ui-components)

Row virtualization via `@tanstack/react-virtual`:

- The Table's rows: `RowStateManager` tracks loading/loaded/unloaded per row,
  and visible rows trigger loading with a configurable delay (`loadingDelay`)
  — the Table's alone.
- The Plan's and the Sheet's rows not yet read are the shared unloaded run
  (#1398, CL2: `UnloadedRun` over `runRows`, `collections/loading/`, through
  `./internal`): rows at the collection's real pitch, drawn only where the run
  meets the viewport, the virtualizer counting the run as one item. `VirtualRows`
  draws again only as its mounted range moves, so a run follows the view itself
  through what scrolls the frame's rows (`useRowsScroll`, `rows-scroll.ts`): a
  run the frame positions reads its part in view as it renders, from the
  frame's scroll offset and where it placed the run (`useRowTop`,
  `RowsScroll.viewAt`), so a window landing above it draws it there in that
  one commit; one in flow is placed before paint. Either is drawn again only
  as a row comes into the view or leaves it. A row's plot whose items have no known position yet
  takes one skeleton bar across it (`LoadingRowBar`, #1764 — ruled 25 Nov 2026, a washed plot read
  as a broken one), a run's rows the same through `UnloadedRun`'s `rowBar` cell; any other such
  region — a day column, a month cell, a lane-hour cell, a canvas's area — takes the shared wash
  (`LoadingWash`). When a placeholder's fill and the footer's
  loading line show is the builder's one reveal clock (CL4, `LoadingReveal`
  around its frame, read where it shows with `useRevealed`): after 150 ms, held
  at least 300 ms; geometry draws at once, and a shape keeps its footprint,
  unseen, until then (`data-unrevealed`). A row's bar the theme reveals too,
  where the clock cannot (#1764): unrevealed, it is drawn at no opacity and
  shown once the clock's delay has passed since it was drawn, by an animation
  the compositor runs (`loading-reveal`, the `loading` recipe's
  `ROW_BAR_REVEAL_MS`, which a test holds to the clock's delay; a reveal given
  other `timings` hands its delay to its bars, `--loading-reveal-delay`) — so
  it shows through a wait that holds the page's thread, a window's rows made
  as their cells land, where the clock's timer would fire only after the wait
  was over; the clock's own reveal, where it comes first, shows the bar at
  once. A run's rows draw their bars at once for the same reason, unless their
  host says the run is not filled (`filled={false}`) or its read failed; the
  run's other shapes wait for the clock. Once shown, a bar stays shown while it
  is drawn: the clock hiding again, its hold over and the row still unread,
  marks it no more, since a mark put back starts the delay over and the bar
  blinks out. So a host keeps one bar drawn through its row's wait, never one
  bar taken away and another drawn — the Calendar's timeline row draws one
  through a period not read and a resource whose cells have not landed. A failure is said once in place
  (`LoadingFailedLine` in a row, `LoadingFailedBox` where no row can hold
  one, CL11), and a region its read found empty once, only after the read, in
  the failed line's slot and shape (`LoadingEmptyLine`, CL13: one line, its
  hint dropped whole where it does not fit). A builder's toolbar slots held
  from cold load — its status, issues and Publish — take the loading recipe's
  `heldToolbarSlot` (CL1).
- A count that lands before its rows sizes the ledger at the rows' declared
  pitch (`createLedger`'s pitch), never at its starting 32px an element (CL1).
- A scroll draws only the rows it brings into view (#1398, CL9): `VirtualRows`
  draws a mounted row again only as its index or `renderRow` moves, so a
  collection keeps `renderRow` the same function while what its rows show
  holds; a row that says something once, in the first row in view, reads which
  that is itself (`useRowsTop`). A collection whose estimate cannot know its
  rows' heights measures its kinds' first rows on the device-pixel grid the
  frame places them on (`devicePixels`) and lets every row anchor, so a jump
  past rows not drawn is never pulled back as they mount; `rootProps` names a
  bounded frame's scroll element.
- A scroll the frame asks of its virtualizer — a request, its follow, an
  anchor brought back — is reported to the virtualizer at once, read back live
  through its own offset callback as the scroll's event would report it
  (#1398): what mounts before that event arrives — a window landing where the
  view was, its rows measured off their estimate, as every row is on a
  fractional device pixel ratio — is placed from where the view went and never
  takes it back there, nor does a correction the virtualizer held back at the
  scroll's end; and the range reported meanwhile says where the view is. A
  request (`scrollToIndex`) and an anchor brought back (`restoreAnchor`) are
  served in a layout effect of the commit that asks for them, so the rows they
  bring into view are drawn before paint: a builder that lands the keyboard's
  far move with the rows it reads (the Plan's and the Sheet's Home and End)
  never paints a frame of them at the old offset, no rows where the view went.
  The request's effect is declared after its follow's: a requested row is in
  the virtualizer's range at once but mounted, and measured, only in the
  render the scroll asks for, so the follow takes it up from that render's
  commit — settled in its own, a row measured taller than its estimate was
  never brought wholly into view.
- A frame that anchors its own scroll (keyed, given `anchorable`, its rows
  positioned) is the only one to: the browser's scroll anchoring is off on its
  scroll element, or at scale on its root (`overflow-anchor: none`). Left on,
  the browser anchors on the focused element first, and a window landing that
  moved it — a Plan's run not read that a click focused, its rows replacing
  it — moved the view by itself, by as much as the run (#1398).
- An anchoring frame told to stay on its start (`startStays`: the Sheet's,
  and the Record's through it) does so at the rows' very start — nothing
  scrolled past, its anchor the first row — as a browser's own anchoring does
  at the top of a page: a row landing above the anchor is the rows' new first
  row, and is shown. Kept in place, the anchor took the view past it, and a
  row put back first, or added there, stood under the pinned header (hand
  test, 13 Nov 2026: `virtual-rows.dom.test.tsx`, and in a browser the
  showcase's `sheet-conflicts.spec.ts`). Past the start its anchor keeps its
  place. A frame not told so keeps its anchor at the start too: a block of
  rows shown again above it — a Plan's hidden series — leaves the view on what
  it showed, and its cells are read once, beside the view
  (e3-ui-components' `plan/frame/plan-nested.dom.test.tsx`).
- A collection that draws the rows it has not read as one run — keyed by the
  rows it stands for, so a window landing in it makes other items — names
  where its rows stand in its runs (`runs`, `RowRuns`; the Calendar's timeline
  over a paged resource kind, #1424): an anchorable run covering the view's top
  anchors the frame on the row inside it there, by the key that row takes once
  read, found again on its own line once its window lands, or in the run that
  then holds it — so the rows landing around it never move it, however their
  heights part from the run's pitch.
- A bounded frame of measured rows sticks the first rows of each of its
  sections under its header (`sections`, `StickySection`, #1568: the Roster's
  People bands with the work requirement under each). Each head row sticks
  under the stuck rows above it, in a rail of its own from its place to where
  the stuck head, whole, meets its section's end (`stuckRows`, pure), so the
  next section's start pushes the head out at once and CSS alone holds it: a
  scroll draws nothing again. A head taller than half the view keeps only its
  rows that do not `yield`, in order, while they fit in that half; the rest
  scroll with the section. The head of the section the view is in stays
  mounted however far in the view goes — the range extractor puts it first,
  so the rows stay in index order — and the next section's head carries its
  rails as soon as it mounts. A row a request brings in at its start lands
  under a stuck head, as it lands under the header — a head row that yields
  too — and so does an element the focus or a scroll into view brings in:
  each place names what covers its row (`--virtual-cover`: the header and the
  stuck rows over it, or above a stuck row), its elements' scroll margin, so
  the keyboard never lands under the head (WCAG 2.4.11) and a stuck row takes
  the focus where it stands. Each row there is two boxes, its place, which the
  frame moves by its `top` — never a transform: a browser sticks a row where
  layout puts it, before its place's transform, which doubled each stuck
  row's offset — and the row, the one measured (`data-index`), so a row that
  comes to head a section, or ceases to, keeps its element. The host's recipe
  paints a stuck row (`[data-virtual-stuck] > [data-index]`), opaque as its
  header is: the Roster's `scroll` slot. An anchoring frame whose anchor went with its section's rows
  keeps the head's first row where it showed: a band folded from its stuck
  place stays at the view's top, the focus on it.
- A row an anchoring commit mounts above the view, measured off its estimate —
  a stuck head's, an overscan row — moves the virtualizer's offset on by as
  much as it grew, and the offset the commit writes is the anchored one with
  that correction (`virtualizer.scrollOffset ?? anchored`), never the render's
  alone, which took the view back by as much as a remount drew it (#1568).
  Every anchoring frame takes it: the Roster's, the Sheet's, the Calendar's and
  the Plan's.

**Persist scroll as a clamped ROW INDEX, never a pixel `scrollTop`.** The
top visible row index survives data changes (restore clamps to the current
row count); a raw pixel offset does not. The `Table` does this via its
consolidated persisted state (`scrollIndex`, restored once on mount — #143).
Do **not** persist a pixel offset.

### Module-level constants

Pre-define equality functions at module scope (outside the component):

```tsx
const fooEqual = equivalentFor(Foo.Types.Foo);   // the memo
const fooDataEqual = equalFor(Foo.Types.Foo);    // a data gate, when one is needed
```

Also define pure conversion functions (`toChakra*`) at module scope.
They're called inside `useMemo` but defined outside the component to
avoid re-creation.

### Exports

All public components and types are exported from `src/index.ts`. When
adding a new component or hook, add it to the appropriate section in the
barrel export.

Two more entries serve the sibling renderer packages, never apps:
`src/internal.ts` (`@elaraai/east-ui-components/internal`) re-exports the
renderers' shared building blocks a component made of the same parts needs
(e3-ui-components' Plan, Sheet, Flowchart and Schematic, #1177, #1179, #1243, #1384), and `src/testing.ts` (`/testing`) the
renderer tests' DOM helpers — React's `act` and the DOM, no test framework —
and the editing words (`editingMessages`), which a browser spec names the
history item's controls by: unlike the package's own entry, it loads in Node.

## See also

- [`../../../../docs/conventions/EAST_TS_INTEROP.md`](../../../../docs/conventions/EAST_TS_INTEROP.md) — `isValueOf`, `compareFor`, `variant` rules
- [`../east-ui/CLAUDE.md`](../east-ui/CLAUDE.md) — East-side component definitions (the IR layer this package renders)
- `src/forms/input/index.tsx` — canonical reference for the interactive-state renderer pattern
- [`../east-ui/STANDARDS.md`](../east-ui/STANDARDS.md) — TypeDoc + testing standards (shared with east-ui)
- `libs/east-ui/app_design_system/` — the East Design System, the export of its artifact in Claude (tokens, guidelines, spec cards)
