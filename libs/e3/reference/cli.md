# The e3 CLI

Part of the `e3` skill.

Every `<repo>` is a local path or a server URL, `http(s)://<host>/repos/<name>`;
where `[repo]` is optional it defaults to `$E3_REPO`, then `.`. Dataset paths are
flat, `<ws>.<name>` — an input or a task output, with "did you mean" suggestions;
a task is `<ws>.<task>` and a mutation `<record>.<mutation>`.

| Command | Does |
|---|---|
| **Repositories** | |
| `e3 repo create [repo] [--exist-ok]` | Create one (`--exist-ok`: succeed if it exists). |
| `e3 repo status [repo]` · `e3 repo remove [repo] [-r]` | Show objects, packages, workspaces · remove (`-r`: its workspaces first). |
| `e3 repo gc [repo] [--dry-run] [--keep-runs <n>] [--keep-days <d>] [--min-age <ms>]` | Drop old run history, then what nothing names (below). |
| `e3 repo list <server>` | The repositories a server holds. |
| **Packages** | |
| `e3 package import [repo] <zip>` · `export [repo] <pkg[@ver]> <zip>` | Import · export (`--quiet`: errors only). |
| `e3 package list [repo]` · `remove [repo] <pkg[@ver]>` | |
| **Workspaces** | |
| `e3 workspace create [repo] <ws>` · `list [repo]` · `status [repo] <ws>` · `remove [repo] <ws>` | `status` shows tasks, datasets and locks. |
| `e3 workspace copy [repo] <from> <to>` | Make `<to>` what `<from>` is now — its package and every input, record and task output, so nothing runs again — made, or replaced whole with its runs. It writes refs only, so its cost follows the number of datasets, never their size; a write to either afterwards leaves the other as it was. Refused while a dataflow runs in `<to>`. |
| `e3 workspace deploy [repo] <ws> <pkg[@ver]>` | Deploy an imported package. It keeps each task output the execution cache serves for the task's code and inputs as they are after the deploy, executing nothing (a local deploy names them); the rest wait for the next run. |
| `… --from-zip <zip>` · `… --from-source <src.ts> [--functions <manifest…>]` | Import the zip (or bundle the source) and deploy, creating the workspace. |
| `… [--schema <policy>] [--inputs <policy>] [--allow-drop-records] [--plan] [--skip-file-sources] [-j <n>] [--memory <size>] [--quiet]` | A record's policy, an input's — `keep-edited`, the default, keeps an input someone set while its type is the package's, and `reset` gives it the package's value; an input nobody set, or whose type changed, takes the package's value under either — and `file` sources; says how far it has got (below), `--quiet` aside. `-j`: the `file` sources taken in at once, and the runner processes their intake units, the migrations and the index builds run on, and with `--from-source` the workspace packages exporting their functions at once; `--memory`: what those may reserve (local). |
| `e3 workspace export [repo] <ws> <zip> [--name <n>] [--version <v>]` | The workspace's state as a package. |
| **Datasets** | |
| `e3 dataset get [repo] <ws.name> [-f east\|json\|beast2] [-o <path>]` | Print a value, or stream it to `<path>` with `-o` in O(1) memory (`-f` defaults to `beast2` when `<path>` ends in `.beast2`). |
| `e3 dataset set [repo] <ws.name> <file> [--type <spec> \| --type-file <path>]` | Write from `.east`, `.beast2`, `.json` or `.csv` (JSON and CSV need the type). |
| `e3 dataset set [repo] <ws.name> --from-file <path.beast2> [-j <n>] [--memory <size>]` | Take a beast2 file in as the value, as a deploy takes a `file` source in, saying how far it has got; `-j`, `--memory`: the budget its intake units run under (local). |
| `e3 dataset list [repo] <ws> [-l]` · `status [repo] <ws.name>` · `find [repo] <ws> <pattern>` | Paths (`-l`: kind, type, status, size) · one dataset · by substring or glob. |
| **Running** | |
| `e3 dataflow run [repo] <ws> [--filter <task>] [--force \| --force-task <task>…] [-j <n>] [--memory <size>] [-v]` | Run what is stale, then print the outputs' paths. `--filter`: one task, by its exact name, and the tasks it depends on. `--force`: re-run every task the run runs (under `--filter`, its task); `--force-task`, repeated for each: re-run the tasks it names, whose dependents re-run when an output changes. A task the graph lacks, or one `--filter` leaves out, refuses the run. A task whose input nothing has set — an input never set, or a record declared with no initial value and not yet seeded — is left waiting, with its dependents (`[WAIT]`, `Waiting:`), and the run completes without them; they run once it is set. |
| `e3 task list [repo] <ws>` | Tasks with the status of each one's latest run. |
| `e3 task logs [repo] <ws.task> [-n <lines>] [--all] [--follow] [--execution <task>/<inputs>/<id>]` | The last 200 lines by default, of the latest attempt over the task's current inputs, or its latest run; `--follow` stays on that execution; `--execution`: one unit's log, as a split task's log names it (local). |
| `e3 run <repo> <pkg[@ver].task> [inputs.beast2…] -o <out> [--force] [-v] [-j <n>] [--memory <size>] [--rack\|--rack-only]` | Run one task ad hoc (a bare package name runs its greatest version). Each input file is taken in as `--from-file` takes one, a collection never read whole, so a task split over it runs in pieces, and any other value as a copy, so the file stays yours to write again; the output is written as the value, a segment at a time, the file at `-o` replaced and never written into (a link there is written where it leads; a file you may not write is refused; a pipe or a terminal, as `/dev/stdout`, is written into; in a directory you may not write, a file nothing else links to is written into, and one another name links to is refused). `--rack`: on an enrolled rack (local; reference/rack.md). |
| `e3 call <repo> <pkg[@ver].fn> [args…] [-o <out.beast2>] [-j <n>] [--memory <size>] [-v]` · `e3 call <repo> -w <ws> <fn> [args…]` | Call a function; each argument is an `.east` literal or a `.beast2`/`.json`/`.east` file, and with `-w` one written `@<keypath>` (`@.inputs.sales`) is that dataset of the workspace, pinned at its hash when the call starts. A function that declares `inputs` reads them from the workspace itself, so it takes its arguments alone and is called with `-w`; without it, it is refused, naming its inputs. The value goes to stdout, and the function's stdout and stderr to stderr. Through a server's workspace the call is the server's, kept for its lifetime: it runs as long as its timeout allows, a call longer than a second is named (`Call <id> runs on`), and Ctrl-C asks the server to stop it (exit 130). `--rack`/`--rack-only`: on an enrolled rack (local; reference/rack.md), its drafts laid here. |
| `… -w <ws> <fn> [args…] --draft <record>.<mutation> [args…]` | Lay an unsaved edit over a record the function lists in `drafts`, and save nothing: the mutation runs as `e3 mutate` would run it, its arguments read the same way, and the function reads the record at the state that leaves. Repeatable, laid in the order written, each over the state the one before it left. `--draft` reads every word up to the next option, so it is written after the call's own arguments, or the drafts are ended with `--`; a draft ends where its mutation's arguments do, and a word that starts with a dash is written `--draft=<word>`. Each draft is read against its mutation before anything runs: one that names no record or mutation of the workspace, or has too few arguments or one of the wrong type, is refused, named by its place (`Draft 2 (jobs.move): …`). A draft the record refuses ends the call before the function runs, and exits 1: `Draft jobs.patch (2 of 3) failed with exit code: 1; the function did not run`, `… had not been laid when the call timed out after <n>ms; …`, `The call's drafts were laid, and its timeout of <n>ms ended before the function ran: …` when laying them took all of the call's time, or, when the record changed under the edit, `Draft jobs.patch (2 of 3) conflicted: … — the edit no longer matches the record; re-read it and call again`. |
| `e3 call <repo> [-w <ws>] --ir <fn.beast2> [args…] [--runner east-node\|east-c\|east-py] [--platform <pkg>…\|none]` | Call the function an IR file holds (`.beast2`, `.json` or `.east`), its signature read from the IR, named by the file's name. It runs on `--runner`'s runtime (east-node by default) with that runtime's standard package, or the packages `--platform` names (`none`: none, a platform-free call). Through a server it needs `-w` and is one of the workspace's one-shot calls, under the caller's grant: a reader runs a platform-free one alone. It reads no record, so it takes no `--draft`. |
| **Records** (`-w <ws>` required) | |
| `e3 mutate <repo> <record.mutation> [args…] -w <ws> [-j <n>] [--memory <size>] [-v]` | Apply a mutation. |
| `e3 load <repo> <record.source> [file\|-\|@<dataset>] -w <ws> [--from-file <path.beast2>] [--hash <sha256>] [--no-wait] [--force] [-j <n>] [--memory <size>] [-v] [--json]` | Load a manual delivery into an external source of a composite record through its durable per-source FIFO queue: streams `.beast2` with `--from-file` in O(1) memory, parses `.east`/`.json`/`.csv` or `-` (stdin) against the source's `deliveryType`, or references a workspace dataset (`@<dataset>`) or stored object (`--hash`). `--no-wait` enqueues and prints the job ID immediately; `--force` bypasses the transform cache. Refuses fed sources (update the feed and run `dataflow run`) and solution sources (use `e3 mutate`). |
| `e3 seed <repo> <record> <file.beast2> -w <ws> [-j <n>] [--memory <size>]` | Commit a record's first state from a beast2 file, as its `$init`: for a record declared with no initial value, unassigned until then (local). The file is taken in as a `file` source is, never read whole; a record that holds a state is refused. |
| `e3 history <repo> <record> -w <ws> [--limit <n>] [--from <hash>] [--delta]` | Commits, newest first (`--delta`: what each changed, per target — a summary's totals added to as `±n`; local). |
| `e3 verify <repo> <record> -w <ws> [--structural\|--segments\|--equivalence] [--history-limit <n>] [--json]` | Verify a plain or composite record in bounded streaming memory: `--structural` (default, 0 segment reads), `--segments` (1 segment in RAM: hashes, order, source-tag purity), or `--equivalence` (re-runs index `buildIr` per segment and checks multiset/summary equivalence; local). |
| `e3 reindex <repo> <record> -w <ws> [--index <name>] [-j <n>] [--memory <size>]` · `e3 compact <repo> <record> -w <ws>` | Rebuild indexes (local) · collapse the history to a `$compact` root, the state kept. |
| **Development** | |
| `e3 watch <src.ts> <repo> <ws> [--start] [--schema <p>] [--inputs <p>] [--abort-on-change] [--functions <manifest…>] [-j <n>] [--memory <size>]` | Redeploy on each change (and run, with `--start`). |
| `e3 convert [input] [--from <f>] [--to <f>] [--type <spec>] [-o <out>]` | Convert between `.east`, `.json` and `.beast2`. |
| `e3 completion install [--shell <s>]` · `uninstall` · `bash` \| `zsh` \| `fish` | Shell completion. |
| **Servers** | |
| `e3 auth login <server> [--no-browser]` · `logout <server>` · `status` · `token <server>` · `whoami [server]` | OAuth2 device flow; credentials per server (`token` prints one for curl). |

**The budget.** `-j`/`--jobs <n>` is the cores — runner processes in flight, a
task or a unit each — and `--memory <size>` (`8G`, `512M`) what they may reserve
between them. The defaults are `E3_JOBS` and `E3_MEMORY`, else what e3 may use:
its CPU affinity capped by a cgroup quota, and the cgroup's `memory.max` or
physical memory, less a reserve. A unit of a split task reserves the largest
peak a unit of its stage has reached in the run. On Linux and macOS a guard
stops the newest unit when the runners together pass the budget, and runs it
again once it fits, so there a stage starts all its units at once, each
reserving the task's last peak or, the first time, what the largest piece
holds of its rows decoded, as its program reads them; on Windows a stage runs
its first unit alone and then fans out. A deploy
takes its `file` sources in `-j` at a time, their pieces' intake units running
under the same budget. A source deploy, or a `watch`, exports the workspace
packages its imported functions come from `-j` at a time, a process each, on
this machine; against a server, as many at once as this machine has CPUs. The
commands that run East — `workspace deploy`,
`dataset set --from-file`, `dataflow run`, `run`, `call`, `mutate`, `load`, `seed`,
`reindex` and `watch` — take the flags for a local repository; against a server the CLI
refuses them, since the server runs the work under its own budget
(`e3-api-server -j`, `--memory`).

**A deploy says how far it has got**, on stderr. Each `file` source prints a
line once it is in: its size, time and rate, and how it was taken in
(`unchanged, already in the store`, `taken in by east-c`, or `carried` for a
value that is not a collection), with why the first time a runner fell back to
another. A terminal also keeps a live line for the files in flight, with their
pieces, the rate and the time left across them. A source deploy prints a line
for each workspace package whose functions it links: `exported <n> function(s)
of <pkg> (east-py export-functions)`, or `reused <n> function(s) of <pkg>,
unchanged since its last export` when the export cache held them. Against a
server, the deploy line
says what the job is doing, such as migrating a record or building an index;
the deliveries then upload a few at a time, each printing a line once it is in,
and the live line says what the server's commit is doing with each in flight.
While a deploy runs, its lock carries the same progress for `e3-ui` or any
client to read (`workspaceLockStatus`). A workspace deployed for the first time
has no status until its deploy ends, so the lock is the only place to see it.

**`-v`** passes `-v` to the runners, which print to the task's logs, identically
on every runtime, how each input was read — opened lazily, and what reading it
came to, or decoded whole, and the resident memory that added — and a timing
and peak-memory block. It never changes hashes or caching (add `--force` to see
it for a cached task), and works against a server.
**Where a task's time goes.** `EAST_PROFILE=1` in the environment of a local
`e3 dataflow run` (or `run`, `call`, `mutate`) has the east-c and east-py
runners profile each unit — the runners inherit e3's environment — and the
task's log (`e3 task logs`) then ends with every East function and platform
function it called, by self time, with its calls and where it was written and
called: the python lines of a function `East.importFunction` linked in
included. Each input read lazily is an entry too, named as `-v` names it
(`input 1`): the time its reads spent decoding segments, a call each — keyed
reads at random beyond the segments the runner keeps, or a scan repeated,
which `-v`'s account counts — and not the reading function's own time. A
python platform function's entry (a solver, a model) carries a `bridge` line:
the time converting its arguments and results across the python bridge, and
the element crossings its body made, so a task bound by the bridge rather than
its library shows it, and wants its data in columns or the C runtime.
`EAST_PROFILE_INTERVAL=300` adds the profile so far every five minutes while a
long task runs. east-node does not profile. Like `-v` it changes no hash: add
`--force` for a cached task.
**`E3_SCRATCH_DIR`** moves a local run's per-execution scratch directories
(default `<repo>/tmp/scratch`, on the object store's disk; on tmpfs, outputs sit
in memory until stored).

**`repo gc`** keeps each workspace's last 10 runs (`--keep-runs`), every run
from the last 7 days (`--keep-days`) and the run its current state came from,
with every execution those runs used; every execution a workspace's current
state is served from, so a re-run stays cached; every execution from the last 7
days; and whatever is still running. An attempt recorded running that the local
runner says cannot finish is recorded interrupted, and goes as any that ended.
It then removes the objects nothing names, and staging files older than
`--min-age` (60 s). `--dry-run` reports what would go.

A package zip names the release of e3 that exported it, and an import refuses a
zip a newer release exported, naming that release: import it with an e3 at least
as new as the SDK that exported it. A dataset upload names the transfer protocol
its e3 speaks, and a server refuses one that speaks another, naming both
releases and which of them to upgrade.
