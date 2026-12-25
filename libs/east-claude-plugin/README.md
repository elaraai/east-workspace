# East Plugin for Claude Code

A Claude Code plugin for the East programming language ecosystem.

Runtime code, the skill catalog, index generation and CLI installers are shared with the Codex plugin in [`../east-plugin`](../east-plugin). The plugin ships as the npm package `@elaraai/east-claude-plugin`, assembled at build time from this directory's manifests and bundles, the shared skills and the index — self-contained, with no dependency; users need neither the shared library nor a checkout.

## Skills

| Skill | Package | Description |
|-------|---------|-------------|
| `east` | `@elaraai/east` | Core East language - types, expressions, compilation |
| `east-node-std` | `@elaraai/east-node-std` | Node.js platform functions (Console, FileSystem, Fetch, Crypto, Random, Time) |
| `east-node-io` | `@elaraai/east-node-io` | I/O platform functions (SQL, NoSQL, S3, FTP, XLSX, compression) |
| `east-py` | `elaraai-east-py` | Python runtime - East expressions and East values as plain data, eager methods, @East.platform_function |
| `east-py-std` | `elaraai-east-py-std` | Standard platform functions on the Python runtime (direct `*_impl` calls) |
| `east-py-io` | `elaraai-east-py-io` | I/O platform functions on the Python runtime (direct `*_impl` calls) |
| `east-py-datascience` | `@elaraai/east-py-datascience` | Data science & ML (MADS, Optuna, GoogleOr, Scipy, Sklearn, XGBoost, LightGBM, GP, PyMC, NeuralNet, Causal) |
| `east-llm` | `@elaraai/east-llm` | Language models on llama.cpp and PyTorch (typed answers, scoring, LoRA fine-tuning) |
| `east-ui` | `@elaraai/east-ui` | UI components (50+ typed components for layouts, forms, charts) |
| `e3` | `@elaraai/e3` | East Execution Engine - durable execution for East pipelines |
| `e3-ui` | `@elaraai/e3-ui` | e3 + UI bridge - reactive decision surfaces as e3 tasks (Data.bind, ui(), Diff, Ontology) |
| `e3-ui-cli` | `@elaraai/e3-ui-cli` | Render east-ui / e3-ui components to PNG/HTML (`e3-ui shot`), managed headless Chromium, server setup (`install-browser`, `doctor`) |
| `east-project` | _(plugin-native)_ | Create + manage East/e3 projects — scaffolds via `east-scaffold`, drives the build/deploy/run lifecycle |
| `east-design` | _(plugin-native)_ | Architect a solution before coding — discovery questions, capability→skill mapping, example searches, design doc |
| `east-ontology` | _(plugin-native)_ | Build an Economic Ontology of a business and render it with the e3-ui Ontology editor — elicitation methodology, node/link model, `OntologyType` encoding |
| `east-contribute` | _(plugin-native)_ | Contribute a change to the monorepo from a GitHub issue — triage → lib(s)/skills, anti-duplication discovery, East diagnostics + examples↔tests contract, build/test/lint + CI gates, issue → branch → PR |

## Example Search

The plugin's MCP server serves a searchable index of the East example corpus — every `example()` in the packages' `*.examples.ts` files (#654). It is the API reference an agent is required to consult before writing East code, and it is pull, not push: nothing is injected into the agent's context.

- **`search_east_examples(query, language, format, limit, package)`** — summaries by default (id, description, signature, keywords, the example inputs and result; a few hundred bytes each), `format: "full"` for the code. `language: "typescript" | "python"`.
- **`get_east_example(id, language)`** — one example in full.

Every program example (east, east-node-std, east-node-io, east-py-datascience) is stored as its **IR**, with the TypeScript and the python printed from it by the two printers (`East.toSource`, `to_python_source`) — exact by the codegen round-trip contract — plus its declared types, inputs, expected result and the builtins it calls, which is what the search ranks on. The TypeScript is printed with the libraries of `index.config.json` (`libraries`) given to the printer, so a platform call reads as the library exports it — `Compression.Tar.create(entries)` — and the python names its declarations after the platform function. JSX-authored UI examples (east-ui, e3-ui) are stored as their source and are `tsx` only; the hand-written stubs in `index.static.json` are `typescript` only. Each entry's `languages` field says which.

The `PreToolUse(Edit|Write)` hook is the gate: an East write in a session with no search on record gets the instruction to search first (`EAST_REQUIRE_SEARCH=deny` makes it a refusal); a `Read`/`Grep`/`Glob` over `node_modules/@elaraai/**` or the `*.examples.ts` files gets a reminder that the index is the same corpus, cheaper. Every skill carries the same mandate as its "Before writing code" section.

### Generating the index locally

```bash
make index      # generate-index (the packages' BUILT example modules → IR + TypeScript) + render-python.py (east-py) → ../east-plugin/index.json
```

Build `east`, `east-node`, `east-py-datascience` first (their `dist/test/*.examples.js` are imported), and have `libs/east-py` synced (`uv sync --all-packages`): the python printing runs through `uv run --project ../east-py`. See `../east-plugin/index.config.json` for the package-to-path mappings and which packages are programs (`ir: true`). The index is the one committed artifact; `make build` copies it into the assembled plugin.

> **Use the search, not `.d.ts` files.** The East API is large and idiom-heavy; its `.d.ts` type signatures show shapes but not the runtime constraints and patterns that make East code correct. Learning the API by reading or grepping type definitions reliably produces broken code. The plugin steers both the main agent and subagents (via the SessionStart/SubagentStart hooks) to search the example index first, and gates the first East write on it.

## Diagnostics

The plugin runs preemptive East diagnostics whenever the agent reads or writes an East file (`PostToolUse(Read|Edit|Write)` → `hooks/diagnose.js`), by a file tool or through the shell (`PostToolUse(Bash)` → `hooks/diagnose-bash.js`). In the session a person sits at, a TypeScript edit is left to the language servers Claude Code launches, `daemon/lsp.js` for `.ts` / `.tsx` and `daemon/east-py-lsp.js` for `.py`: they report each edit there, and to nobody else, so a headless run's and a subagent's edits are reviewed by the hook. Either way an `<east-code-review>` block or the server's own diagnostics reach the agent's context, listing:

- **TypeScript errors** for the file (the checker's own semantic + syntactic diagnostics), and
- **East idiom issues** that plain `tsc` can't see — e.g. a redundant cast on a `$.let` value, a hand-rolled variant, `East.<X>Type` instead of a bare import, or `$.const`/`$.let` used inline in an expression.

The rules come from [`@elaraai/east-diagnostics`](../east-diagnostics) and run against a real `ts.Program` (type-aware, not regex). A python file that imports `east` gets the same treatment from the east-py rules (`east.diagnostics`) plus the BUILD's own errors where the project opts in (`[tool.east-py] check = true`). The python language server is a launcher: in a project that depends on east-py (a `pyproject.toml` above the file declares it, or a `.venv` above it has `east-py`, or `EAST_PY_LINT` names the command) it runs the project's own `east-py lsp` — one warm process, rules on every change and the build tier on open and save — and falls back to a cold `east-py lint` per change when that server cannot start; anywhere else it stays a silent null server. The read and edit hooks run `east-py lint --format json` (and `east-py check` where the project opted in) the same way, silently skipped where there is no east-py. `/east:status` reports which of these a project gets. A resident daemon (`daemon/server.js`) holds a warm `LanguageService` per project — started at `SessionStart`, keyed per plugin install so it is shared across sessions and tracks multiple projects at once — so reviews return in well under a second. Reads are reviewed once per distinct file-content (deduped), and vendored/built trees (`node_modules`, `dist`, …) are skipped. The same rule set is available to editors and CI via [`@elaraai/eslint-plugin-east`](../eslint-plugin-east).

Two more checks come with them, in any repository that works with East:

- **The project's own lint.** After the agent writes a file, the nearest `eslint.config.js` above it is run over that file, and what it says follows in an `<east-lint-review>` block. Its rules that read types are left to the project's lint command, since they need the whole program; without them a file takes under a second. It runs where the project has eslint installed, and is silent anywhere else.
- **The design gate.** A repository that draws East's UI and keeps `docs/conventions/EAST_UI_DESIGN_GATE.md` has its steps and its map of reusable parts shown with the first UI file the agent opens. A UI file written before that is refused once, with them. The page says which files it is for: see [East's own](../../docs/conventions/EAST_UI_DESIGN_GATE.md).

## Antigravity

Antigravity runs this plugin as it is, from Claude Code's install, and points its hooks at Antigravity's own tools. Install or update it in Claude Code first, then in Antigravity by the folder of that version, which replaces the one Antigravity has:

```bash
agy plugin install ~/.claude/plugins/cache/elaraai/east/<version>
```

`agy plugin import claude` does the same for every plugin Claude Code has, and skips one it already has, whatever its version, unless given `--force`. Start a new session after either.

The hooks read Antigravity's payload and answer in its words (`../east-plugin/lib/antigravity.ts`): what is said after a call goes on the end of the tool's own result, and what a gate would say before one is held for that result. It has no language server and no subagent event, so the hooks review every edit there, and a subagent is a conversation of its own.

## Installation

The plugin is the npm package `@elaraai/east-claude-plugin`, published by each release on the `@elaraai` lockstep version, and listed by the public catalog [elaraai/plugins](https://github.com/elaraai/plugins) (a Claude Code **marketplace** named `elaraai`) as an `npm` source pinned at the released version. Install it either from inside Claude Code (slash commands) or from a terminal (the `claude plugin` CLI). Node.js 22+ on `PATH` is all it needs.

### From the published catalog

Inside Claude Code:
```text
/plugin marketplace add elaraai/plugins
/plugin install east@elaraai
```

From a terminal:
```bash
claude plugin marketplace add elaraai/plugins
claude plugin install east@elaraai
```

A new release reaches you with `claude plugin update east@elaraai` (or `/plugin marketplace update elaraai`), or without asking once auto-update is on for the marketplace under **Marketplaces** in `/plugin`. Pre-releases are the catalog's `beta` branch (`elaraai/plugins#beta`, named `elaraai-beta`).

The monorepo root keeps a marketplace of the same name whose entry points at the same package, so an install added as `elaraai/east-workspace` keeps updating; the catalog is the documented way in. One name registers once: to move, `claude plugin marketplace remove elaraai` first.

### From a local checkout (development)

A checkout is a local marketplace once the plugin is assembled: `make build` (or `make -C libs/east-plugin package`) writes both plugins and the marketplace files that name them under `libs/east-plugin/marketplace/`, under the catalog's name `elaraai`: one name registers once, so adding the checkout points `elaraai` at it (and adding `elaraai/plugins` again points it back), and `east@elaraai` stays the plugin either way.

```bash
cd ~/src/east-workspace
make -C libs/east-claude-plugin build    # shared runtime + host entry points → .build/*.js → ../east-plugin/marketplace/east-claude-plugin/
```

Inside Claude Code:
```text
/plugin marketplace add ~/src/east-workspace/libs/east-plugin/marketplace
/plugin install east@elaraai
```

From a terminal:
```bash
claude plugin marketplace add ~/src/east-workspace/libs/east-plugin/marketplace
claude plugin install east@elaraai
```

**Iterating on the plugin:** a plugin installed from a local marketplace is read in place, so a rebuild (`make -C libs/east-claude-plugin build`, or `make index` first when the examples changed) is seen at the next session start or `/reload-plugins`. The assembled directory is exactly what the release publishes.

## Project Scaffolding

Create new East projects with a single command (cross-platform, via the
published `npm create` initializers — see [`libs/create`](../create)):

**East project** (AGPL-3.0, Node.js only):
```bash
npm create @elaraai/east my-project
```

**e3 project** (BSL-1.1, Node.js + Python):
```bash
npm create @elaraai/e3 my-project
```

| Initializer | License | Contents |
|-------------|---------|----------|
| `@elaraai/create-east` | AGPL-3.0 | east, east-node-std, east-node-io |
| `@elaraai/create-e3` | BSL-1.1 | Everything in east + e3, east-py-datascience |

Generated projects include:
- TypeScript configuration with strict mode
- Cross-platform npm scripts (`setup`, `build`, `test`, `start`, `watch`)
- Example East function / e3 task ready to build and run

## Local Installation

Install the East CLIs directly on your machine (Linux/macOS):

**For users** (installs CLIs from npm/PyPI):
```bash
curl -fsSL https://raw.githubusercontent.com/elaraai/east-workspace/main/libs/east-claude-plugin/scripts/install.sh | bash
```

**For contributors** (clones all repos and builds from source):
```bash
curl -fsSL https://raw.githubusercontent.com/elaraai/east-workspace/main/libs/east-claude-plugin/scripts/install-dev.sh | bash
```

| Script | What it does | Requirements |
|--------|--------------|--------------|
| `scripts/install.sh` | Installs CLIs globally from npm/PyPI, builds east-c from source | `curl`, `git`, `cmake`, `gcc` |
| `scripts/install-dev.sh` | Clones all repos to `~/east`, builds and tests them | `curl`, `git`, `make`, `cmake`, `gcc` |
| `scripts/update.sh` | Updates CLIs to latest versions | `npm` |
| `scripts/update-dev.sh` | Pulls latest and rebuilds all repos | `git`, `make` |

**Update CLIs** (fetches latest versions from npm/PyPI):
```bash
curl -fsSL https://raw.githubusercontent.com/elaraai/east-workspace/main/libs/east-claude-plugin/scripts/update.sh | bash
```

**Update repos** (pulls latest commits and rebuilds from source):
```bash
curl -fsSL https://raw.githubusercontent.com/elaraai/east-workspace/main/libs/east-claude-plugin/scripts/update-dev.sh | bash
```

Both install scripts install:
- `east-node` - East Node.js CLI
- `east-c` - East C CLI (built from source)
- `e3` - East Execution Engine CLI
- `east-py` - East Python CLI

## Docker Images

Pre-built Docker images provide a consistent execution environment without needing to install Node.js, Python, or any East packages locally.

### Images

| Image | License | Contents |
|-------|---------|----------|
| `ghcr.io/elaraai/east-node` | AGPL-3.0 | Node.js 22 + East + east-node-std/io + east-ui |
| `ghcr.io/elaraai/e3` | BSL + AGPL | Everything in east-node + Python 3.12 + east-py + east-c + e3 |

### Usage

```bash
# Pull images
docker pull ghcr.io/elaraai/east-node
docker pull ghcr.io/elaraai/e3

# Run East Node.js programs
docker run --rm -v $(pwd):/workspace ghcr.io/elaraai/east-node \
  npx @elaraai/east-node-cli run program.east

# Run e3 pipelines
docker run --rm -v $(pwd):/workspace -v ~/.e3:/home/node/.e3 ghcr.io/elaraai/e3 \
  e3 run my-pipeline

# Interactive shell
docker run -it --rm -v $(pwd):/workspace ghcr.io/elaraai/e3 bash
```

### Building Locally

```bash
# Build east-node image (from repo root)
docker build -f docker/images/Dockerfile.east-node -t ghcr.io/elaraai/east-node .

# Build e3 image (from repo root)
docker build -f docker/images/Dockerfile.e3 -t ghcr.io/elaraai/e3 .
```

### Firecracker Compatibility

These Docker images are compatible with Firecracker microVMs via:
- [Kata Containers](https://katacontainers.io/) - Run OCI images in Firecracker
- [Ignite](https://github.com/weaveworks/ignite) - `ignite run ghcr.io/elaraai/e3`
- AWS Lambda (uses Firecracker under the hood)

## Testing

Run all tests:
```bash
./tests/test-all.sh          # All tests including Docker builds
./tests/test-all.sh --quick  # Skip Docker builds
```

Individual test scripts:
| Script | What it tests |
|--------|---------------|
| `tests/test-scripts-syntax.sh` | Bash syntax validation for all scripts |
| `tests/test-project-east.sh` | East project scaffolding, install, build, run |
| `tests/test-project-e3.sh` | e3 project scaffolding, install, build, e3 export |
| `tests/test-docker-builds.sh` | Docker image builds |

## Links

- [East Language](https://github.com/elaraai/east)
- [East Node](https://github.com/elaraai/east-node)
- [East Python](https://github.com/elaraai/east-py)
- [East C](https://github.com/elaraai/east-c)
- [East UI](https://github.com/elaraai/east-ui)
- [e3 Execution Engine](https://github.com/elaraai/e3)
- [Elara AI](https://elaraai.com/)

## Contributing

We welcome contributions! See [CONTRIBUTING.md](CONTRIBUTING.md) for details.

Before contributing, you must sign our [Contributor License Agreement (CLA)](CLA.md).

## License

This project is dual-licensed under AGPL-3.0 and commercial licenses. See [LICENSE.md](LICENSE.md) for details.

**Note:** The `ghcr.io/elaraai/e3` image contains BSL 1.1 licensed components. Production use requires a commercial license. Contact support@elara.ai.

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/)*
