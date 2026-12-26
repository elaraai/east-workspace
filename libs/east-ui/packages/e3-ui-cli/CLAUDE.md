# e3-ui-cli

Two things in one command. `e3-ui [repo] [workspace]` (the default) is the
**terminal UI** over an e3 repository — `src/tui/`: an Ink app over a
reducer store (`state/`), pure line renderers per view (`ui/views/`,
`ui/widgets/`, `ui/shell/`), a keymap + command grammar + completion
(`input/`), pollers derived from the current view (`data/feeds.ts`), the
dataset / logs / dataflow loaders (`data/`), sessions (local embedded
`@elaraai/e3-api-server`, remote with `e3 auth`'s token store) and the
`Api` seam (`api.ts`) with an in-memory fake (`api.fake.ts`) that every
frame spec drives through `testing/harness.tsx`. Its design documents and
mock-ups are kept outside this repository.

`e3-ui shot` / `shots` is the **renderer**: an East `UIComponentType`
function (or an e3 `ui()` task) → PNG via a pre-bundled React renderer +
managed headless Chromium. Browser lifecycle is owned by `src/browser.ts`
(`install-browser` / `doctor`, launch cascade with env override →
playwright cache → system browser, snap-shim rejection). The terminal UI
never needs the browser.

Tests: `make test` runs every `dist/**/*.spec.js` (pure modules + frame
specs, no PTY); `E3_UI_INTEGRATION=1` adds `src/tui/integration.spec.ts`
over a real server and a repository seeded by `src/tui/testing/seed.ts`
(test-only; the `testing/` tree and the fake are excluded from the
tarball); its goto 10,000 rows into a paged input checks the pages it
reads, and holds its 2 s latency budget only with `E3_UI_PERF=1`. Two specs go
through Ink's real `render()` into a stub terminal
(`testing/ink-probe.ts`): `ui/render.spec.tsx` (bytes a selection move
writes; an idle poll writes nothing) and `perf.spec.tsx`, the performance budgets
measured by `testing/perf-probe.ts` in a child process under
`NODE_ENV=production` as the bin runs: the heap an idle dashboard retains
per poll (nothing; the development build's user-timing entries leak) runs
everywhere, while the CPU-per-keypress budgets are opt-in with
`E3_UI_PERF=1` (scaled to the machine by a fixed calibration workload) and
deliberately not a CI gate — timing on a shared runner is a flaky test.
Tests are named `perf:` for `--test-name-pattern`. A real-terminal smoke: `script -qfec "stty
cols 120 rows 36; node dist/cli.js <repo>" /dev/null` with keys piped in.

The query builder's plans run against e3 in three specs:
`src/query-plans.spec.ts` (`E3_UI_INTEGRATION=1`, in CI) on east-node and
east-c — CI builds east-c for it; its units' peaks are held to their MiB
budgets only with `E3_UI_PERF=1`, as the CPU budgets are;
`src/query-equivalence.spec.ts` (`E3_UI_INTEGRATION=1`, in CI, #942), every
corpus query and benchmark question that splits run as one unit and as forced
pieces, its answers byte-equal (Floats within rounding) and its units' bytes
identical on east-node, east-c and east-py at `-j 1` and `-j 4` — CI builds
east-c and east-py for it, this tree's east-py first on PATH; and
`src/query-scale.spec.ts`, the benchmark at 100 MB to 16 GB
(`E3_QUERY_SCALE=1`, by hand only, on a Release east-c; the README's "Query
plans at scale" says how). The benchmark's data and questions are
`src/testing/query-bench.ts` (test-only, left out of the tarball), which the
scale and equivalence specs share.

## Plugin skill

`SKILL.md` backs the `east:e3-ui-cli` plugin skill (the plugin symlinks to
it) — **DO NOT EDIT casually**; coordinate first.

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) — east-ui lib-level overview.
- [`../east-ui/STANDARDS.md`](../east-ui/STANDARDS.md) — TypeDoc + testing
  standards (shared with east-ui); they apply to this package's public
  surface.
