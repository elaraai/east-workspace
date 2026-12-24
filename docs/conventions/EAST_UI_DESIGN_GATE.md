# East UI design gate and renderer reuse map

<!-- design-gate-files:
  libs/east-ui/packages/{east-ui-components,e3-ui-components}/src/**/*.tsx,
  libs/east-ui/packages/east-ui-components/src/theme/**/*.ts
-->

**Before designing, mocking or writing any UI in `libs/east-ui` — a mock, a
renderer, a recipe, a slot — go through the four steps below, in order, and
say in the pull request what each found.**

The usual failure is not a wrong token. It is UI built beside the part that
already draws it: a second popover, a hand-made form, a banner of one's own.
The gate makes the lookup happen before the first line, and the map says
where each pattern of the design system already lives in the renderers.

This page routes; it does not restate. The rules are in the design system
(`libs/east-ui/app_design_system/`), in
[`libs/east-ui/CLAUDE.md`](../../libs/east-ui/CLAUDE.md) and in the two
renderer packages' `CLAUDE.md`. Where this page and one of them disagree,
that file is right and this page is the bug: fix it in the same pull request.

## The gate

### 1. Look it up in the design system

Read, for the thing you are about to draw:

- `app_design_system/README.md`, and
  `app_design_system/guidelines/guidelines/component-rules.md`, whose
  self-review list is the check you will be held to;
- the card of each part it is made of:
  `app_design_system/guidelines/cards/parts-*.html` (its anatomy, sizes and
  states are the spec);
- `libs/east-ui/CLAUDE.md` › Where the code departs from the design system.
  **There are no dialogs, no command palette and no portal modals.** A
  confirmation, an edit and a picker are each a popover anchored to what
  opened it.

A part that no card and no guideline defines is proposed
(`guidelines/guidelines/component-review.md`), not improvised.

### 2. A mock uses the design system's own styles

An HTML mock links `app_design_system/styles.css` and is written in its
classes and tokens: no raw hex, no style of its own. Its parts match their
cards' anatomy. A mock in another look cannot be told apart from a redesign,
so what it proposes about layout cannot be judged.

### 3. Find the part that already draws it

Before a new React part, a new slot recipe or a new piece of state, find the
row of the map below and start from what it names. A near match is extended
where it lives. A part that only one package has, and a second now needs, is
moved to a neutral owner and its first user moved onto it in the same change:
copying its markup into a new recipe is not reuse.

### 4. Read one sibling that already does the same thing

Open one component that solves the same problem and read it in full before
writing yours. A sibling is a good one when it stands on the map's parts: the
Sheet's action form (`ActionForm`, `e3-ui-components/src/sheet/actions/`) and
its calculated cell (`CalculatedPopover`,
`e3-ui-components/src/sheet/cells/CalculatedForm.tsx`) for an anchored form;
the Plan's inspector (`e3-ui-components/src/plan/frame/inspector.tsx`) for an
inspector. A newly written component is not a reference by being new: one
that wraps a raw Chakra popover around its form has none of what the shared
popover gives, a phone's form among it.

### What the agent is shown

The `east` plugin gives an agent the four steps and the map as it works, in
Claude Code, Codex and Antigravity: with the first file it opens that draws
UI, and again once Claude Code has compacted the conversation, which loses
what was said in it. Each subagent is given them too. An agent that writes
such a file before it has opened one is refused once, with the steps and the
map, and the same write then goes through. After each file it writes, it is
shown what this package's own lint says of that file (› What lint refuses).

The plugin reads this page, so what it shows is what is written here, and the
files it is for are the globs in this page's first comment
(`design-gate-files`), from the repository's root. A test holds them to the
files the `Design Gate` check asks about (`libs/east-plugin/test/design-gate.spec.ts`).
Another repository has a gate of its own by keeping a page of this name: that
comment, a `###` heading for each numbered step and, if it has a map, a `##`
heading that calls it a reuse map. An agent that works in both is given each.

### What the pull request says

A pull request that changes what is drawn carries a section headed
**Design gate** in its description, its four steps numbered, each saying what
it found:

```md
## Design gate

1. Design system: <!-- the cards and guidelines read, and what they say of this -->
2. Mock: <!-- the mock, in the design system's own styles, or why there is none -->
3. Reuse: <!-- the reuse map's row and the part started from, or why none fits -->
4. Sibling: <!-- the sibling read in full, and what was taken from it -->
```

A step with nothing to find says so and why (`2. No mock: a handler's fix,
nothing drawn changes`). A bare `none`, `n/a` or `done` is no answer, and
neither is the guidance left in its comments.

The `Design Gate` check holds it (`.github/workflows/design-gate.yml`, the
check itself `scripts/lib/design-gate.mjs`, its tests beside it). It fails a
pull request that changes a renderer's `.tsx` or a file of the theme
(`east-ui-components/src/theme/`), in either renderer package, tests aside,
until the section is there with each step answered, and it runs again when
the description is edited. A pull request that draws nothing passes
untouched. It reads the description and the list of changed files, and the
check as the base branch has it: a change to the check counts once it is
merged.

The check reads that the steps are answered, never whether an answer is
true. That is a reviewer's: the section says which card, which part and
which sibling the change stands on, so a review starts by opening them.

## The renderer reuse map

`euc/` is `libs/east-ui/packages/east-ui-components/src/`, and `e3c/` is
`libs/east-ui/packages/e3-ui-components/src/`. **Public** parts are exported
from `@elaraai/east-ui-components`; **internal** ones from
`@elaraai/east-ui-components/internal`, the entry a sibling renderer package
uses instead of reaching into private files; **e3 shared** ones live in
e3-ui-components' own `src/shared/` and are not exported.

| The design calls for | Start from | Where | Card |
|---|---|---|---|
| An anchored popover that edits, holds a form or picks | `SliceEditPopover` (public). On a phone it becomes a view over the builder, or the frame's bottom panel, by itself | `euc/slice/edit/` | `parts-popover`, `parts-slice-edit` |
| A confirmation before a destructive act | `ConfirmPopover` with `ConfirmSentence` (e3 shared): a `SliceEditPopover` whose foot holds Cancel and the named verb. Never a dialog | `e3c/shared/library-frame.tsx` | `parts-popover`, `parts-slice-edit` |
| Naming something new | `NamePopover` (e3 shared) | `e3c/shared/name-popover.tsx` | `parts-slice-edit` |
| A form over an East type | `Fields.specs(Type, hints)` (east-ui) into `<FieldForm>` (public). `Fields.specs` takes a struct: wrap any other type in a struct of one field, as the Sheet's actions do | east-ui `src/contracts/fields.ts`, `euc/forms/field-form/` | `parts-input-search`, `parts-checkbox` |
| A notice, in a body or as a band under a toolbar | `BannerView` (public); an edit session's errors and conflicts are `SessionBanners` (public) | `euc/feedback/banner/`, `euc/editing/banners.tsx` | `parts-banner` |
| A button | Chakra's `<Button variant size>`, which takes the theme's `button` recipe; an element that is not Chakra's takes it through `useRecipe({ key: "button" })`, an icon-only one through `useRecipe({ key: "iconButton" })` | `euc/theme/recipes/` | `parts-button` |
| A builder: one toolbar over a pane or two beside a main area | `BuilderFrame` (public), never laid out by hand | `euc/layout/builder-frame/` | `app-frame-roles` |
| A toolbar and what sits in it | `Toolbar`, `ChipMenu`, `historyToolbarItem`, `useKeySearchToolbarItem` (public); `ToolbarMore` (internal) | `euc/toolbar/`, `euc/editing/history-item.tsx`, `euc/collections/key-search/` | `parts-toolbar`, `parts-collection-toolbar` |
| Drafts, Save, undo and redo, a refused write | `EditSession`, `EditHistory`, `useEditSession` (public); `HistoryBar` (internal). Never state of your own | `euc/editing/` | `parts-history-bar` |
| A phone's frame (560px or narrower) | `NARROW_FRAME`, `useContainerWidth`, `useContainerBelow`, `useCoarsePointer` (public). A phone has no anchored popover: an editor docks in the `BuilderFrame`'s drawer or its bottom panel (`phonePanel`), a menu goes through `FrameMenuLayer` and a select through `FrameSelectLayer` (internal) | `euc/layout/builder-frame/`, `euc/contracts/adaptive.ts` | `app-mobile` |
| A menu | Chakra's `Menu` inside `FrameMenuLayer` (internal), which gives it its phone form | `euc/layout/builder-frame/frame-layer.tsx` | `parts-menu` |
| An empty state | `EmptyStateView` (public) | `euc/feedback/empty-state/` | `parts-empty-state` |
| Loading | `BuilderFrame`'s `loading`; `LoadingRowBar`, `PlaceholderCard`, `UnloadedRun`, `LoadingLine` (internal) | `euc/collections/loading/`, `euc/layout/builder-frame/loading-line.tsx` | `parts-skeleton` |
| Which source a loaded row came from | `SourceTag` (e3 shared), beside the row's own title: the tag the page binds its record with. Never a padlock, which is the lock's | `e3c/shared/source-tag.tsx` | none |
| Why an edit was refused, said where it was tried | `refuseEdit`, `useRefusedDrag` (internal), over an element whose recipe spreads `refusedEdit`; what a drop refuses is the drag layer's caption | `euc/editing/refused-edit.ts` | none |
| A status word, a change | `StatusTag`, `MetricChipFrame` (internal) | `euc/collections/deck/cards.tsx`, `euc/display/metric-chip/` | `parts-deltapill-status` |
| A segment strip that switches a view | `Seg`, `SegMenu` (e3 shared) | `e3c/shared/schedule/segments.tsx` | `parts-segment-group` |
| A footer band, paging | `PageFoot`, `PaneFoot` (internal) | `euc/collections/pagination/`, `euc/collections/shared/` | `parts-pagination` |
| A tooltip | Chakra's `Tooltip` over the theme's `tooltip` slot recipe; it takes no pointer | `euc/theme/slot-recipes/tooltip.ts` | `parts-tooltip` |
| A key search over rows or a value | `DatasetKeySearch`, `useKeySearchToolbarItem` (public) | `euc/collections/key-search/` | `parts-input-search` |
| A drag, a pan, a pinch, a lane drawn on | The drag layer, and `useSurfaceGestures` and `followPointer` (internal) for a part's own pointers | `euc/dnd/`, `euc/pointer/` | none |
| A bar of 22px icon buttons over what is selected | The `iconBarSlotRecipe` slot recipe, read with `useSlotStyles`: the SnapGrid's editor tile's, and an Allocation's card's. Its last button may be a danger | `euc/theme/slot-recipes/iconBar.ts` | none |
| A figure in each bin of a bar on a time axis | `BinBar` (the Allocation's own): move it to `e3c/shared/time/` when a second builder needs it | `e3c/allocation/bin-bar.tsx` | none |
| A number typed where it is drawn, over a cell or a bin | `CellField` (e3 shared): the Plan's table cells' and an Allocation's bars'. Its host gives it its step, and why a number is not taken | `e3c/shared/cell-field.tsx` | none |
| A stacked bar in a column of a builder: parts of a whole, against a capacity | `StackedBar` over `useBarRun`, its stages resolved by `shared/bars/stages.ts` (e3 shared): the Plan's bar cells' and an Allocation panel's summary's. The recipe is `stackedBars` | `e3c/shared/bars/`, `euc/theme/slot-recipes/stackedBars.ts` | none |
| What such bars' colours mean | `BarLegend` (e3 shared), in the `BuilderFrame`'s footer, one for every bar the builder draws: never beside the bars | `e3c/shared/bars/bar-legend.tsx` | none |
| Which bands of a builder are folded, kept for its viewer | `useGroupCollapse`, for groups; `useKeptKeys` under it, for any other keys (e3 shared) | `e3c/shared/schedule/group-heading.tsx` | none |
| Links that split or join between two columns | `routeTrunks` over `trunkGroups` (e3 shared), drawn by the one `LinksLayer`; a link of its own keeps `routeLinks` | `e3c/shared/links/` | none |
| A time axis cut into equal steps — 30 minutes, 4 hours, a day | `timeStepOf` (e3 shared): the scale's step, beside its resolution | `e3c/shared/time/scale.ts` | none |
| Any styling | A slot recipe naming theme tokens, read with `useSlotStyles` or `useSlotClass` (internal), never a Chakra style prop or a `css` object where the element is written (`east-ui/recipe-styles`). A place worked out as the component renders goes through `style`, which the lint rule `east-ui/inline-places` holds. A touch target takes `coarseHitArea` (internal) | `euc/theme/`, `euc/style/hit-area.ts` | `component-rules.md` |

The Sheet's phone cell editor (`SheetCellEditor`,
`e3c/sheet/frame/inspector.tsx`) is the Sheet's own part, mounted in the
frame's bottom container: it is an example of docking an editor on a phone,
not a shared part to import.

### Where the longer lists are

- `libs/east-ui/packages/e3-ui-components/CLAUDE.md` › Reuse actual
  implementations: a builder's concerns, each with its starting point (pane
  placement, Slice, drafts and Save, Library, Search Records, a page's scope,
  drag, pointers, typography).
- `libs/east-ui/packages/east-ui-components/CLAUDE.md` › Visual style (tokens,
  inline places, the palette, tooltips), › Builder frame (its props, panes,
  phone frame, shared toolbar items, the editing core) and › Field form.
- `libs/east-ui/packages/east-ui-components/src/internal.ts`: every internal
  export, each with a comment naming who uses it.
- The root [`CLAUDE.md`](../../CLAUDE.md) › behaviour lives in shared, tested
  layers: the layers a rule belongs in, lowest first. The map above is for
  what is drawn; that rule is for what is decided.

### What lint refuses

Most of the gate is an instruction. These parts of it fail `make lint`, in
both renderer packages unless one is named:

- **A dialog or a modal of any kind**: by name from any module (`Dialog`,
  `AlertDialog`, `Modal`, `CommandPalette`, a hook or a part of one), drawn
  or written in the package; the `<dialog>` element and `showModal()`; a
  `modal` prop that is not `false`, `aria-modal` and `role="alertdialog"`; a
  package whose one job is to draw one; and the browser's `alert`, `confirm`
  and `prompt`. The lists are east-ui-components' `eslint/no-modals.js`,
  with their own tests (`test/lint/no-modals.spec.ts` beside it), and both
  packages' `eslint.config.js` spread them. `role="dialog"` stays: it is a
  popover's ARIA role.
- **A popover built by hand**: Chakra's `Popover` is imported only by the
  files a package's `eslint.config.js` lists in `RAW_POPOVER_FILES`: the
  shared popovers themselves, and a few parts each listed with what it
  draws. A file joins that list with what it draws and why no shared part
  draws it, never to get past the rule.
- **A place composed from numbers in a style prop**: `east-ui/inline-places`
  (the map's last row).
- **A style written on an element**, in e3-ui-components:
  `east-ui/recipe-styles` (east-ui-components' `eslint/recipe-styles.js`,
  its cases in `test/lint/`) refuses a Chakra style prop on an element
  (`gap`, `color`, `fontSize`, a condition such as `_hover`), one a spread
  of the file's own carries onto it, and a `css` object written in place,
  alone, in an array beside a recipe's styles, or as an arm of a choice.
  The style moves into the component's slot recipe and is read as
  `css={styles.slot}`. What stays: a recipe's variant props (`size`,
  `variant`) and `colorPalette`, a prop a component declares itself, and
  `style`. Every builder holds none. The files written before the recipes
  (the task and dataset previews, the Decide loop, the Ontology) each have a
  ceiling in `eslint.config.js` (`RECIPE_STYLE_CEILINGS`), the number of
  such styles the file holds: one more fails, and one fewer fails until the
  number is lowered to match, so the list only shrinks. No file is added to
  it. east-ui-components is not under the rule: its east-ui renderers draw
  the style values an app gives them. The rule tells a style from a prop by
  its type, so `make lint` is its word. What the plugin shows as a file is
  written goes by names alone: most of them, never a component's own prop.
- **An icon from another set**: Font Awesome 6 Free, solid only
  (`app_design_system/README.md` › Icons). east-ui-components'
  `eslint/icon-set.js` lists Font Awesome's other styles and the other icon
  sets, each refused where it is imported
  (`test/lint/icon-set.spec.ts` beside it).

### Keeping the map true

A row names a symbol and the folder that holds it, never a line. When a part
moves, is renamed or gains an owner, its row changes in the same pull
request, and so does any card it points at. A name in this page that the code
no longer has is a bug in this page.

`make test` holds it (east-ui-components'
`test/docs/reuse-map.spec.ts`): it reads the table above and fails, naming
the row, when a path under Where is gone or is a file where the row writes a
folder, when a part under Start from is declared nowhere under the Where of
a row that names it, or when a card under Card is not one of the design
system's.
