# east-ui

UI components for the East language. The lib hosts an **IR → renderer →
showcase** trio (twice: once for general east-ui, once for e3-specific
UI).

## HARD RULE: the design gate comes before any UI

Before designing, mocking or writing any UI in this lib — a mock, a
renderer, a recipe, a slot — go through
[`../../docs/conventions/EAST_UI_DESIGN_GATE.md`](../../docs/conventions/EAST_UI_DESIGN_GATE.md),
in order, and say in the pull request what each step found, in a
`## Design gate` section of its description (that page › What the pull
request says), which the `Design Gate` check requires of a pull request
that changes a renderer's `.tsx` or the theme:

1. **Look it up in the design system**: `app_design_system/README.md`,
   `guidelines/guidelines/component-rules.md` and the card of each part
   (`guidelines/cards/parts-*.html`), then the departures below.
2. **A mock uses the design system's own styles**: it links
   `app_design_system/styles.css`, with no raw hex and no style of its own.
3. **Find the part that already draws it**, in that page's renderer reuse
   map, before a new React part, slot recipe or piece of state: an anchored
   edit, form or picker is `SliceEditPopover`, a confirmation
   `ConfirmPopover`, a form `Fields.specs` into `FieldForm`, a notice
   `BannerView`, a builder `BuilderFrame`, and a phone docks an editor
   instead of floating it.
4. **Read one sibling** that already does the same thing, in full.

The usual failure is not a wrong token: it is UI built beside the part that
already draws it.

`make lint` holds what of the gate can be checked (that page › What lint
refuses): no dialog or modal and no popover built by hand; one icon set,
Font Awesome's solid (`packages/east-ui-components/eslint/icon-set.js`);
and, in e3-ui-components, a component's styles from its slot recipe, never
a Chakra style prop or a `css` object where the element is written
(`east-ui/recipe-styles`). `make test` holds the reuse map to the code:
every part it names is declared where it says
(`packages/east-ui-components/test/docs/reuse-map.spec.ts`).

## Packages

### General-purpose UI

| Package | Role |
|---|---|
| `packages/east-ui` | **IR layer.** Typed component definitions returning East data structures (`UIComponentType` variant). Backs the `east:east-ui` plugin skill. |
| `packages/east-ui-components` | **Renderer layer.** React + Chakra UI v3 components that consume east-ui values. |
| `packages/east-ui-showcase` | **Showcase + responsive suite.** Demos every component; its Playwright suite (`make test-responsive`) measures them. `make east-ui-examples-html-*` snapshots examples to standalone HTML. |

### e3-specific UI (per `[e3-ui design]` memory)

| Package | Role |
|---|---|
| `packages/e3-ui` | First-class UI in e3 — `e3.ui()`, Data / State platform functions, task-kind metadata. |
| `packages/e3-ui-components` | React renderers for e3-specific previews (DataTaskPreview, TaskPreview, EastValueViewer, etc.). |
| `packages/e3-ui-showcase` | Showcase for e3-specific components. |
| `packages/e3-ui-cli` | Published CLI: `e3-ui [repo]` is the terminal UI over an e3 repository (dashboard, dataflow runs, paged value trees, logs, editable inputs — `src/tui/`; its design documents are kept outside this repository); `e3-ui shot` renders east-ui / e3-ui components (incl. `ui()` tasks) to PNG/HTML via managed headless Chromium. Backs the `east:e3-ui-cli` plugin skill. |

## Commands

`make build`, `make test`, `make lint` from this directory. Plus the
design / snapshot workflow:

| Target | What it does |
|---|---|
| `make design` | Serves the design system's export (`app_design_system/`) on :5174: its spec cards and each part's preview. |
| `make east-ui-examples-html-all` | Snapshots every east-ui example to standalone HTML. |
| `make east-ui-examples-html-<key>` | Snapshots a single example (e.g. `east-ui-examples-html-disclosure/tabs`). |
| `make build-js` | The JavaScript the tests run, and no more: east-ui and e3-ui compiled by tsc (`build-js-ir`), and side by side the renderers bundled with no type-check and no declarations (`build-js-renderers`). CI's test jobs run on it, each half restored from a cache keyed by its sources where they stand. |
| `make build-checked` | Every package a test or lint reads, as `make build` builds it, type-checked and its declarations written: all but the showcase. CI runs it beside the tests. |
| `make check-apps` | Over what `build-checked` built: the showcase type-checked. With `build-js` and `build-checked` it checks what `make build` does. |
| `make build-showcase-js` | The showcase's bundle alone, over what `build-js` built: what CI's browser jobs serve. |
| `make test-group GROUP=components\|ir\|node\|showcase\|e3-components\|rest\|queries` | The CI groups: the shared renderers, the IR, the e3 renderers' Node specs, the showcase's specs, the e3 renderers (`SHARD=n/count`, split by the times CI recorded; `REPORT=file` writes its JSON report), the remaining packages, and the CLI's query-equivalence spec (`PART=k/n`: every n-th query from the k-th). Together they run every package's tests once, as `make test` does, over what is built: no group builds first. |
| `make test-responsive` | The showcase's Playwright suite (DOM specs at desktop + mobile) over the built showcase, exactly as CI runs it; `SHARD=n/total` runs one CI job's share, the tests split by the times CI recorded. |
| `make proof-editing` | The editing core's proof: east-ui-components' harness (`src/editing/model/`) past the budgets the tests run it at, some hours of a core's time, so no part of `make test`. `PART=` runs one of its parts (`make proof-editing-parts` names them), and `LIST=1` says which tests a part runs and runs none. CI runs it, a part a job, for a pull request labelled `proof:editing`, nightly on main and by hand (`.github/workflows/proof-editing.yml`), and its `editing proof` check fails a pull request that changes what the harness loads until the proof has passed on it. See [`packages/east-ui-components/CLAUDE.md`](packages/east-ui-components/CLAUDE.md) › The editing core's proof harness. |

See [`../../docs/conventions/MAKEFILE_TARGETS.md`](../../docs/conventions/MAKEFILE_TARGETS.md).

## Canonical design source

The design system lives in Claude, as the artifact **"East Design System"**,
made from the Design System type. (claude.ai/design, where it lived before,
has closed.) Every change to the design system happens in that artifact.

`app_design_system/` (this lib) is the artifact's export, file for file, last
replaced whole on 20 December 2026:

| Path | What it is |
|---|---|
| `README.md` | The system in one page: its writing style, visual foundations, icons, tokens and composition, and where things are. |
| `styles.css` | The one stylesheet a page or a mock links; it imports the five below. |
| `tokens.json` → `tokens.css` | Every token with its use; `tokens.css` is generated from it. |
| `tokens/colors.css`, `tokens/layout.css`, `tokens/typography.css` | What a token file cannot say: the heat ramp's mixes, the dark focus ring, the font import and the no-ligatures rule. |
| `components/bundle.css` | Base element styles (the old `_ds_bundle.css`). |
| `guidelines/guidelines/` | The rules: `component-rules.md`, `base-components.md`, `app-layout.md`, `charts.md`, `component-review.md` (`guidelines/index.md` lists them). |
| `guidelines/cards/` | The spec cards, one a part (`parts-*.html`). |
| `components/<Name>/` | A part's `README.md` and a `preview.html` that draws its card. |
| `api/` | A generated reference of the tokens and parts. |
| `archived/`, `assets/notes/`, `vendor/` | An older copy kept for history, the type's migration notes, and Font Awesome's files: none of them is a rule. |

It is refreshed the same way it arrived: the folder is deleted and the
artifact's export put in its place, never merged into. A correction made in
the folder first, as the 20 December ones were (no dialogs, no command
palette), is made in the artifact in the same change, or the next export
undoes it. `tokens.css` and `api/` are written by the artifact's type on
every save: a hand edit to either mirrors a change to `tokens.json` or to a
card, and is never the only place the change is made.

The theme follows the export. `packages/east-ui-components/src/theme/`
holds one token for each design-system token (the table in
`semantic-tokens.ts`, `tokens.ts`), and recipes and renderers name those
tokens (`fg.subtle`, `bg.canvas`, `border.strong`, `status.pos`, …), never a
raw value. The token guard
(`packages/east-ui-components/src/theme/design-system.test.ts`, run by
`make test`) reads `app_design_system/tokens.css` and `tokens/*.css` and
fails, naming the token, when a theme value drifts from the design system's
in either colour mode, or when the no-ligatures rule is gone — so after a new
export it names exactly what the theme must follow. A part's sizes are held
the same way where a test reads its card: the button's and the icon button's
by `packages/east-ui-components/src/theme/recipes/button-sizes.test.ts`,
which reads the Button card's own rules (`guidelines/cards/parts-button.html`:
32 tall, the small one 26 with its words at 11.5, a toolbar row's 28, an
icon beside words at the words' size and an icon alone at 14) and fails
naming the size. The
theme's small button is its `xs`; its `sm`, 28, is a toolbar row's control
height. That test says the two differ, never which one is wrong: see the
small button under the departures below.

Visual verification has two halves, and neither stands in for the other.

- **Measure it.** A visual change lands with a visual invariant in the
  showcase's responsive suite (`make test-responsive`,
  `packages/east-ui-showcase/tests/responsive/`), measuring computed styles:
  that is what holds it in CI.
- **Look at it.** Before a visual change is called finished, screenshot it and
  read the screenshots: each state it touches, at each width it has, a phone's
  included. A spec holds only what someone thought to measure: tap targets and
  geometry all pass over a label cut to `No`. What a look finds becomes an
  invariant.

Dark mode is for colour checks. A test of layout, geometry or behaviour runs
in the light theme (`tests/responsive/themes.ts`' `LAYOUT_THEMES`); a test
holding a colour of its own — one that is not a theme token, or that a theme
token's own value decides — runs in both. Measuring against a token, or that
something is not transparent, is no dark-only risk: the token guard above holds
the tokens, and lint refuses a raw colour in a recipe. A sweep that sizes a
builder's frame itself runs under one project (`@desktop`), unless it needs a
touch pointer or a phone's viewport. Phone widths are `builder-frame-phone` and
`toolbar-fit`'s.

A spec there imports `test` from `./kept-page` (#1466): the tests of a spec
file share one page, which the showcase resets between them as a fresh load
would make it, rather than each loading the whole showcase and starting its e3
again. A spec that holds the clock, routes requests, emulates media, listens
to the page's events, reaches its context, reloads, or sets options of its own
(`test.use`) imports Playwright's `test` instead: a page made for it alone.

### Where the code departs from the design system

The design system is followed everywhere. Where the user rules it wrong, the
design system is corrected, in the artifact and in this folder, so the two
agree. A ruling the design system does not carry yet is listed here, and an
audit, a review or a new export never moves the code back towards the design
system's text on it. Today there is none: those below were departures
until 20 December 2026, and stay listed because an older export says
otherwise.

- **The small button is 26 tall with 11.5px words, and an icon beside a
  button's words is the words' size.** An older export says the small
  button is 24 tall at 12.5 with a 14px icon, and a button's icon 16. On
  20 December 2026 the theme was moved to that text, an icon then stood a
  pixel lower against the small button's words, and the user ruled the
  theme right: it was put back and the design system corrected
  (`guidelines/cards/parts-button.html`, `base-components.md` › Buttons,
  `component-rules.md` §2 and §4, `README.md` › Type and Icons). A button
  in a toolbar's row is the row's 28 (`theme/toolbar-row.ts`). Where icons
  sit against words was tuned by eye: a change to a button's height, face
  or icon size is measured in pixels against the words before and after,
  and shown to the user, before it lands. An export that brings the 24 or
  the 16 back is wrong: correct it, never follow it.

- **A size the product already draws stands.** Later on 20 December 2026
  the user ruled the rest the same way: the product was right as it stood,
  and where the design system differs from it by a pixel or two the design
  system is corrected to the product, in the artifact and this folder,
  without raising the difference as a decision. Corrected then: an icon
  alone in a button is 14 (an older export says 16), and every control in
  a toolbar's row stands the row's 28 (`theme/toolbar-row.ts`; an older
  export draws a row's chips at 22 and its seg strips at 24). New UI is
  still built to the design system.

- **No dialogs.** East has no dialogs, no command palette and no portal
  modals, and the design system now says so too
  (`guidelines/guidelines/component-rules.md` §4, `base-components.md` ›
  Overlays). A confirmation, an edit and a picker are each a popover
  anchored to the control that opened it: the design system's Confirmation
  (`base-components.md` › Overlays › Confirmation) and its popover,
  slice-edit and history-bar cards (`guidelines/cards/parts-popover.html`,
  `parts-slice-edit.html`, `parts-history-bar.html`). An export that brings
  a `<Dialog>` or a `<CommandPalette>` back is wrong: correct it, never
  follow it. The code has none either: east-ui's `Dialog`, `Dialog.open`
  and `CommandPalette`, with their renderers and recipes, were removed on
  20 December 2026. Lint holds it in both renderer packages
  (`packages/east-ui-components/eslint/no-modals.js`): a dialog or a modal
  is refused by name from any module, drawn or written there, as the
  `<dialog>` element, as a `modal` overlay, as a package that draws one,
  and as the browser's `alert`, `confirm` and `prompt`. Lint also refuses a
  popover built by hand: Chakra's `Popover` is imported only by the files
  each package's `eslint.config.js` lists (`RAW_POPOVER_FILES`), each with
  what it draws. `Drawer` stays. Popovers render through a portal, as they
  always have.

## Plugin skills (DO NOT EDIT casually)

- `packages/east-ui/SKILL.md` → `east:east-ui`
- `packages/e3-ui/SKILL.md` → `east:e3-ui`
- `packages/e3-ui-cli/SKILL.md` → `east:e3-ui-cli`

## See also

- Per-package `STANDARDS.md` files — mandatory TypeDoc + testing
  standards.
- [`../../docs/conventions/EAST_TS_INTEROP.md`](../../docs/conventions/EAST_TS_INTEROP.md)
  — `isValueOf`, `compareFor`, `variant` rules.
- [`../../docs/conventions/EXAMPLES_AUTHORING.md`](../../docs/conventions/EXAMPLES_AUTHORING.md)
  + [`packages/east-ui/test/CLAUDE.md`](packages/east-ui/test/CLAUDE.md)
  — testing conventions and UI-specific Reactive.Root rules.
- [`packages/east-ui-components/CLAUDE.md`](packages/east-ui-components/CLAUDE.md)
  — renderer patterns, the MANDATORY interactive-state pattern, and the
  builder frame: a builder-style component (one toolbar over panes beside a
  main area, as Studio's builder and the query builder are) is laid out with
  `BuilderFrame` — its anatomy, props, pane modes and scrim are in that
  file's "Builder frame" section.
