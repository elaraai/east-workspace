# east-ui-showcase

Showcase + development app for East UI components: every east-ui and e3-ui
example, rendered live. The snapshot pipeline that turns each example into
standalone HTML / PNG (`make east-ui-examples-html-*`) is east-ui-components'
(`scripts/snapshot.ts`).

The app also showcases the **e3-ui** examples ("e3 Components" nav
section) against e3 itself, running in the page (#849, e3-web):
`showcase-e3.ts` starts it the first time an e3 example renders — the e3
worker (`e3.worker.ts`, repositories in memory) and its unit workers
(`unit.worker.ts`). Each area — a category's e3 examples, one directory of
e3-ui's `test/` — has a workspace of its own (#1397), started the first time
one of its examples shows: made from its workspace bundle (at the URL
`virtual:e3-showcase-bundles` gives for it, below), the workspace as the build
made it — its package deployed and its dataflow run once, in an e3 as the
page's runs — so a page deploys and runs nothing, and waits for its own area's
bundle and no other's. Every page shows one category — there is no "All" page — so
its e3 examples are one area's. Edits staged against it are kept in memory
too, so a reload drops them with the e3.
`components/ShowcaseE3.tsx` mounts e3-ui-components' `E3Provider` and
`ReactiveDatasetProvider` beside the app, over the workspace of the area
whose example showed last (their runtimes are process-global, so they serve
one workspace), and gates each e3 example (`E3Gate`): it loads what the
example reads (its manifest's paths, as a UI task's preview does), polls
them while it shows, and renders the example — or its area's start's error,
naming its cause, in the example's place (`data-e3-start="failed"`), with a
Retry that starts the area again (a start that failed made no workspace). What loaded
before renders at once, so a row the doc list mounts again keeps its size;
an area shown again after another loads what its examples read again. A
page with no e3 example starts nothing.
The showcase's own error overlay says what it is (`data-showcase-error`).
`DocList` starts at a deep link before mounting the first window, and keeps
the linked entry mounted wherever the list scrolls: what a link opened is
never dropped while the link stands. Its
virtualizer is keyed by category so navigation cannot reuse another
category's measurements or pending scroll corrections. Overscan
rows keep their headings and source disclosures, while `PatternEntry`
defers IR compilation and e3 subscriptions until a preview intersects the
document viewport. Previously activated examples render immediately on
remount to preserve scroll anchoring. Responsive checks must bring a
preview into view and wait for `settled`; offscreen deferred previews do
not block readiness. `settled` gives what a page starts (East compiling,
e3 starting, builders loading) a budget of its own, apart from the
layout's: a cold e3 deploys a fresh workspace in the page, some 20 s on a
hosted runner. A read in flight keeps a builder's last window painted
while its frame's main (`[data-frame-slot="main"]`) is `aria-busy` (#1398)
— the Calendar's on a query change; `settled` waits for that state to
clear, so assert the new rows after it. A spec that needs a read held or
failed installs the e3 fault hook before the page loads
(`tests/responsive/e3-faults.ts`' `installE3Faults`, an init script setting
the flag `showcase-e3-faults.ts` looks for): the page's e3 `fetch` then goes
through it, and the spec holds, slows, fails and releases the page's requests by
their kind and dataset (`holdE3`, `slowE3` — each request answered that long
after it was asked, as a slow e3 answers, `sheet-far-moves.spec.ts` —
`failE3`, `releaseE3`, `e3Requests`, which
also gives what each batch read asked, its BEAST2 body decoded: the keys or
searches it names, or the runs that name them), and applies a record's mutation of the spec's own as another
session would (`mutateE3`: what the Schematic's budget run fills its floor
of 50,000 racks through, past the hook's holds and its log). A
page a person opens has it only where its address asks every read of its e3
to wait (`?slow=600`, before the `#`; at most 30 s, `slowFromAddress`): the
page's reads then answer that long after they were asked, so a person sees
what a builder draws while one is in flight — a wash, the loading line —
which the e3 in the page answers too soon to see. No published package has
it. While a
spec holds a read on purpose it waits with `settled(page, { holding: true })`,
which does not wait on the busy main the hold keeps;
`builder-footer-line-reads.spec.ts` measures the footer's loading line in
flight and failed through it (#1398). Remount checks must explicitly
unmount and revisit a representative example per category, rather than
sweep a catalog whose scroll height grows as previews load. Relative date
preset tests use a fixed clock. Do not add retries, fixed sleeps or longer timeouts to
cover unnecessary startup work. Touch checks measure an input's own column
inside a compound field; toolbar fit calculations include its focus-ring
padding. Axis alignment uses DOM geometry and computed styles, not pixel
sampling.
The query builder's calls go to that e3 (#1132): `E3Gate` renders each e3
example under an `E3Provider` over it, so a run is a real one-shot call, or
a real split call that e3 cuts into pieces, and a run weighs its datasets by
their statuses there. The e3 worker cuts pieces at 64 KiB
(`showcase-pieces.ts`, `serveE3`'s `pieceBytes`, as `E3_TEST_PIECE_BYTES`
sets a local runner's), and `main.tsx`'s
`QueryPlanOptionsProvider` tells the planner that e3's smallest piece,
16 KiB: the fixture's datasets are one call, and the order history the
query examples' tasks generate when the dataflow runs (36,000 orders, the
accounts that place them and their credit limits) runs as a split call, a
re-keyed join and a join cut at the same keys.
`vite.config.ts` aliases `@elaraai/e3` to the e3-ui-components snapshot
harness's browser-safe shim: the examples only declare what they bind.
`@elaraai/e3-ui` is pre-bundled once when the dev server starts, so a change
to e3-ui's source needs `make showcase` again (it runs `vite --force`). In
dev, `@elaraai/e3-ui` (bare, `/internal` and its JSX runtimes),
`@elaraai/east-ui` (the same three) and `@elaraai/east-ui-components`
(bare, `/fonts`, `/platform`, `/internal`) must all resolve to source
together — a split resolves East's reference-based identities into two
instances: `Data.bind` stops matching its registered platform
implementation, a `Fields` hint made through the bare entry fails
`fieldSpecs`' check through `/internal` ("its hint is one of Fields'
hints"), and a record Slice bound in one copy's registry is one the Sheet's
lens finds in no store (#1443). `tests/tooling/dev-aliases.spec.ts` holds
the dev aliases to it: every subpath of these packages that the page's
modules import resolves to its package's source.

Visual verification is the responsive suite (`tests/responsive/`): after
an east-ui example or component change, rebuild and run it, and land a
visual change with a visual invariant there — computed styles measured in
the page, in the light theme, and in dark too where the check holds a colour
(`tests/responsive/themes.ts`) — and before it is called finished, screenshot
it and read the screenshots: a spec holds only what someone thought to measure.
The design system it measures against is the export in
`../../app_design_system/` (see [`../../CLAUDE.md`](../../CLAUDE.md) › Canonical
design source); `tests/responsive/foundations.spec.ts` reads its `tokens.css`,
`tokens/*.css` and `components/bundle.css`.

## Keep responsive checks economical

CI builds the dependency chain and showcase once, then distributes the same
compiled workspace artifact to all test jobs, including up to 16 browser shards
and four e3 renderer Vitest shards. Renderer Node specs run once in `rest`.
Browser shards use one worker. Each page deploys an independent e3 workspace;
two concurrent browsers made cold starts exceed existing readiness deadlines
on hosted runners. Parallelize across jobs, not cold starts within a runner.
Each job installs its own dependencies; browser jobs install Chromium.
Keep every required runtime `dist` in that artifact;
do not make a shard silently rebuild it.

`scripts/responsive-impact.ts` selects from the complete PR diff (the checked-out
merge's first parent to the merge), or a push's `before` commit to its head.
Do not select from just the latest PR commit: earlier changes still need their
checks. Missing comparison history and manual workflow runs select everything.
Documentation, unit specs and known CLI/native-only changes skip the
browser jobs. A changed responsive spec selects all its applicable projects.
Known e3 component renderer directories select their suites plus every shared
suite; unclassified/new suites remain shared. IR, example data, shared components,
themes, runtime, dependency and tooling changes select the full suite. Examples
share records and task definitions across families, so do not infer isolation
from their directory names. `e3-api-server` stays shared because e3-web imports
its portable routes. New dependencies must broaden this mapping first.

The build records the selected tests and reason in its job summary and build
artifact. `make select-responsive BASE=<ref> OUTPUT_DIR=<dir>` reproduces the
selection locally. `make test-responsive TEST_LIST=<dir>/responsive-tests.txt`
runs it. The job count follows the selection's recorded time, five minutes a
job (at most 24); a documentation-only
change starts no browser runners. Package checks still run. Workflow dispatch
is the explicit full-suite escape hatch.

`make test-responsive SHARD=n/total` uses `scripts/responsive-shards.ts` to
split Playwright's discovered, project-filtered tests across the jobs by the
times CI recorded (`responsive.timings.json`): longest first, each to the job
with the least time so far, a test with none recorded counting as the median.
The public `--test-list` interface selects them. Do not replace this with
contiguous `playwright --shard`, which concentrates adjacent expensive builder
cases in one job, nor with jobs of equal counts, which took 10 to 18 minutes.
In CI the selection step writes each job's list, split the same way
(`responsive-job-<n>.txt`), and each job runs its own (`TEST_LIST`) with no
listing of the suite before it. Each job also writes a JSON report
(`RESPONSIVE_REPORT`), uploaded as `responsive-timings-<n>`; refresh the times from a full run's reports with
`scripts/responsive-timings.ts`, whose header has the commands. A Node check
splits the real suite into 24 jobs, verifies that every test runs exactly
once and that the jobs' times are level, and asks Playwright to resolve the
whole list and one job's list; another resolves a focused list and checks
that its fewer jobs run each of its tests once. Both compare
tests by `testIdentity` (project, file and title path, all a list line is
matched on), never by the position Playwright prints, which can be the
transformed file's. A process's listings keep Playwright's transformed files
in a directory of their own (`listingTransformCache`): Playwright writes the
cache every process shares in place, so two listings at once, as the tooling
specs run, could read a half-written file and fail on a module missing its
exports. Keep workflows independent
under `fullyParallel`; dependent steps belong inside one test.

Batch related read-only catalog routes in one browser context and use hash
navigation so e3 starts once per batch. Each area deploys a workspace of its
own the first time one of its examples shows (#1397), so a batch saves starts
only within an area: a check over several areas' examples — one of each
builder, say — is a test an area, never one test walking them all under a
longer timeout (`toolbar-row-heights.spec.ts`). Use named `test.step` blocks for every
route and retain its full error/containment assertions. Keep mutation workflows
isolated. Test geometry at several widths on one mounted example instead of
repeating a cold e3 deployment for each width. Group inspector selections and
read-only frame checks on one mounted example, closing touch overlays between
steps. A sweep that explicitly sets its viewport and checks both 390px and
360px runs once per pointer mode; do not tag it for a third identical sweep.
Keep explicit remount tests where remount is the behavior under test. Tag desktop-only and mobile-only groups so
project selection excludes them before sharding. Do not trade coverage for
speed with retries or longer timeouts. A test of layout or behaviour runs in
the light theme (`LAYOUT_THEMES`); a sweep that sizes its frame itself runs
under `@desktop`, unless it needs a touch pointer or a phone's viewport.

A stable row layout does not mean a rotating caret has finished: await its
actual animations before comparing bounding boxes. Before a drag driven by
raw mouse coordinates, use locator actionability to bring its card into view
and establish a stable hit target; a previous drop or tab change can scroll it.

## Key scripts

- `scripts/discover-example-files.ts` — finds every `*.examples.ts`
  across east-ui packages.
- `scripts/snapshot-chrome.ts` — boots the dev server and screenshots the
  showcase's own chrome, for a quick look at `App.tsx`.
- `scripts/vite-plugin-example-sources.ts` — exposes example source
  files to the dev server via a virtual module.
- The showcase's e3 packages (#849, #1397) are made by e3-ui's examples'
  package step (`@elaraai/e3-ui/examples-package`, e3-ui's
  `test/examples-package.ts`, #1375): a package an area, of every e3
  definition the area's example modules export (inputs, records with their
  mutations and indexes, tasks, functions) and what its examples bind of
  another area's (found as a UI task's preview finds what it reads), packaged
  with the real SDK and written as a zip an area
  (`node ../e3-ui/dist/test/examples-package.js <dir>`). Two modules
  declaring one dataset, task or function fail it, and so does an example
  binding what no module declares. The renderer's tests on e3-web take the
  same step's package of the modules a test file mounts, so the SDK packages
  the examples in e3-ui alone.
- `scripts/vite-plugin-e3-showcase.ts` — runs that step in a node process
  of its own, then `scripts/e3-showcase-bundles.ts` in another: each area's
  package imported into an e3 as the page's runs (e3-web, units in its thread,
  pieces cut at the showcase's size), deployed to the area's workspace, its
  dataflow run once, and the workspace written out as a bundle
  (`workspaceBundle`). The dev server serves each area's at
  `/e3-showcase-<area>.beast2`, made as it is first asked for (and again, the
  page reloaded to start its e3 over them, after e3-ui's `dist/` or `test/`
  changes — rebuild e3-ui for an edit to reach them), and `vite build` makes
  them all and emits each named by its content
  (`dist/assets/e3-showcase-<area>-<hash>.beast2`); the page imports their
  URLs from `virtual:e3-showcase-bundles`, either way. `tests/e3-package/`
  imports the packages into an in-memory e3 (`pnpm run test`): each module's
  definitions in its area's package, each example's bindings found there, and
  no record its area's modules and examples do not reach; and makes each
  area's workspace from its bundle in a fresh e3, every task up to date.
- `scripts/example-renderings.ts` — joins every Code Reference example
  with the plugins' example index (`libs/east-plugin/index.json`)
  by id, for its python rendering (#655): the index stores each program
  example as IR with the TypeScript and python printed from it. A Code
  Reference example missing from the index fails the build naming it —
  regenerate with `make -C libs/east-plugin index`. The
  TypeScript / Python selector on each Code Reference entry is that
  example's own choice (`code-language.ts`, session-persisted so a row
  keeps it across virtualizer remounts; `?lang=python` opens every example
  in python); Components are JSX and never get the selector.

## Make targets

(Run from `libs/east-ui/`.)

| Target | What it does |
|---|---|
| `make east-ui-examples-html-all` | Snapshots every example to standalone HTML. |
| `make east-ui-examples-html-<pathKey>` | Snapshots one example (e.g. `disclosure/tabs`). |
| `make design` | Serves the design system's export (`app_design_system/`) on :5174. |
| `make test-responsive` | The Playwright suite in `tests/responsive/` (DOM specs over every catalog page, the shell, the code reference, the Plan's geometry, the Sheet's ring under the keyboard, the load, and the e3 the page runs, at desktop + mobile) against the built showcase, exactly as CI runs it; `SHARD=n/total` runs one shard, with an optional `TEST_LIST` from `select-responsive`. Each spec waits for the page to be at rest (`settle.ts`: no e3 example still starting, the layout still), never for a fixed time, and nothing retries. |

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) — lib-level overview.
- [`../east-ui/test/CLAUDE.md`](../east-ui/test/CLAUDE.md) — example
  authoring rules; every example here is reachable from a `.examples.ts`
  file in east-ui's test suite.
- [`../../../e3/packages/e3-web/README.md`](../../../e3/packages/e3-web/README.md)
  — e3 in a browser: `createWebE3`, `serveE3`, `serveUnits`.
