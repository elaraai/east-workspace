# __DISPLAY_NAME__

An e3 project (BSL-1.1) — typed East logic, durable dataflow execution.

East turns inputs and logic into **decisions**. This starter ships one: `reorder_qty`
in `src/index.ts` recommends how many units to reorder to bring stock (`on_hand`) up to
its target (`reorder_to`), never negative. Edit it, add inputs and tasks, and grow the
package from there.

## Setup

```bash
npm run setup     # install dependencies (npm install, plus `uv sync` if you kept the Python runner)
```

## Run

```bash
npm run start     # deploy from ./src/index.ts, then run the dataflow once
npm run watch     # re-deploy and re-run on every save
npm run deploy    # create the repo (if needed) and deploy without running
```

The package is the default export of `src/index.ts`; the e3 CLI deploys it straight from source.

A deploy keeps an input you set in the workspace (with `e3 dataset set`, or from a UI) while its
type is the package's, so a value you entered survives a save; an input you never set takes the
package's value, so a default you change in source lands. To give every input the package's value
again, deploy with `--inputs reset`. A deploy also keeps each task output whose code and inputs
have not changed since it last ran, so those read at once; the rest wait for the next run.

## Test

```bash
npm run build     # compile TypeScript
npm run test      # build, export the IR, and run the tests
```

`npm run test` is present if you scaffolded with tests. With the Python (east-py) runner it also
runs the exported IR through the Python runtime; without it, tests run on Node only.

## Other

```bash
npm run lint      # lint sources
npm run clean     # remove build output, dependencies, and the local repo
```

If you scaffolded with UI, `src/ui/index.tsx` holds a decision surface — a `ui()` task an operator
uses to observe and act on the recommendation, registered in the package next to the decision.
Render it to a PNG with `npm run shot` (first time on a machine: `npx e3-ui install-browser`
downloads the headless Chromium it renders with; `npx e3-ui doctor` diagnoses browser problems).
`npm run shots:png` sweeps `src/` for EVERY renderable UI export (surfaces and `example()` defs
alike) into git-ignored `.shots/<path>/<export>.png` + a `manifest.json` of what rendered and why
anything was skipped; `npm run shots:html` adds a standalone HTML beside each PNG.

If you scaffolded with `--platform`, `src/platform/` holds project-owned TS-East platform functions
(exported via `./platform`) and `platform_module/` holds the Python ones — replace the generated
`example` functions with your own native code, called from tasks like any East function.

If you scaffolded with `--python-packages` / `--node-packages` / `--c-packages`, each package under
`packages/` is its own execution environment, and every python and node package crosses the language
boundary both ways: a platform function (`example.py` / `src/platform.ts` — native code the task's
runner needs installed) and an East function (`functions.py` / `src/functions.ts` — East IR the app
imports with `East.importFunction`; e3 embeds it at export, so it runs anywhere). The app-side wiring
of each package is `src/packages/<name>.ts`.
