# Task Execution Design

This document specifies the task execution system for e3, covering single task execution, execution history, tasks whose work is split into pieces, loops, and dataflow DAG orchestration.

## Overview

Tasks are computations that read input datasets and produce output datasets. The execution system:

1. **Memoizes** results - same inputs produce same outputs, cached by execution hash
2. **Streams logs** - stdout/stderr captured in real-time for debugging
3. **Splits work** - a task marked to split over an input runs a unit per piece of it, each cached on its own
4. **Orchestrates DAGs** - runs tasks, and the units of split tasks, in dependency order with parallelism

## Execution Identity

An execution is uniquely identified by:

1. **Task hash**: The hash of the TaskObject (defines runner + paths)
2. **Inputs hash**: `SHA256(inputHash1 || inputHash2 || ...)` - combined hash of all inputs

Same task + same inputs = same execution = cache hit.

```ts
function inputsHash(inputHashes: string[]): string {
  const data = inputHashes.join('\0');
  return computeHash(new TextEncoder().encode(data));
}
```

## Execution Storage

Executions are stored in `executions/<taskHash>/<inputsHash>/<executionId>/`, one directory per attempt (`executionId` is a UUIDv7, so the latest sorts last):

```
executions/
└── <taskHash>/
    └── <inputsHash>/
        ├── plan.beast2         # A split task's execution: the $plan of the stage it is in; a loop's: its list of steps (a String)
        └── <executionId>/
            ├── status.beast2   # Execution status (ExecutionStatusType)
            ├── owner.beast2    # The orchestrator that launched the runner (ExecutionOwnerType)
            ├── stdout.txt      # Captured stdout (streamed during execution)
            └── stderr.txt      # Captured stderr (streamed during execution)
```

Every record is an East value in beast2; the logs are the runner's own text, appended as it arrives and read by byte offset. The output hash is the `success` status's `outputHash`, and nowhere else.

This organization provides:
- Easy lookup of all executions for a given task
- Natural grouping for `e3 exec list --task <hash>`
- Simpler GC - can delete all executions when a task is removed

The `plan` record names the `$plan` of the stage a split task's execution is in, from its first stage until the execution ends, when it is removed (see Split Tasks). A loop's execution's names the list of its steps (`$steps`) the same way, from its first step (see Loops).

Every store also indexes the attempts recorded running, which `RefStore.executionListRunning` reads: a task's running attempts, whatever it has run before. The store keeps the index in its own `executionWrite`: a `running` status adds the attempt, and any other status, or the attempt's deletion, takes it out. A local repository keeps an attempt's place at `running/<taskHash>/<inputsHash>.<executionId>.beast2`, an East `null`, written before the `running` status and removed after any other, so the index holds every attempt recorded running; a place a crash left between the two writes is passed over by a read, which reads each named inputs' latest attempt, and taken out by gc's sweep.

Every store indexes each task's runs too — its own attempts, never a split task's units — which `RefStore.executionListRuns` reads a page of, the latest first: what a task's history lists (`GET …/tasks/:task/executions?limit=&before=`), and the run `executionFindCurrent` falls back to when no attempt is recorded over the task's current inputs. So a page of history, and a poll of a task's logs, cost the same however long the task has run. The store keeps the index in its own `executionWrite`, which adds every attempt whose status is no unit's, and `executionDelete`, which takes it out. A local repository keeps a run's place at `runs/<taskHash>/<executionId>.<inputsHash>.beast2`, an East `null` named by the run's id first, so a listing is in the order the runs began; it is written before the run's first status, so a crash between the two leaves at most a place no record backs, which a read passes over and gc's sweep, holding the repository still, takes out.

### Status File Format

`status.beast2` holds an `ExecutionStatusType` value (`e3-types/src/execution.ts`), a variant with one case per state. Every case carries the attempt's `executionId` (a UUIDv7), the `inputHashes`, `startedAt` and `unit`:

| Case | Meaning | Adds |
|---|---|---|
| `running` | the runner has been launched | `pid`, `pidStartTime`, `bootId` (see Crash Detection) |
| `success` | the runner exited 0 and its output was stored | `outputHash`, `completedAt`, `peakBytes`, `plan` |
| `failed` | the runner exited non-zero, a signal ended it, or it could not be spawned | `completedAt`, `exitCode`, `peakBytes` |
| `error` | e3 failed around the runner, or stopped it at its timeout | `completedAt`, `message` |
| `cancelled` | e3 stopped the execution because the signal it ran under was aborted, before its runner started or while it ran | `completedAt`, `reason` |
| `interrupted` | the execution can no longer finish: its runner and its owner are gone, its host says it cannot, or its run yielded mid-stage | `completedAt`, `pid` (the runner's), `reason` |

`reason` (`StopReasonType`) says why a stopped execution stopped, in the same write as the record: its `kind` — `aborted`, `yielded`, `owner_gone`, a host's own reason by its code (`host`), or `unrecorded` — and its `message`, what e3 wrote as the attempt's log's last line after its `e3: `, or the host's words (see Stopped Executions). The API serves it with each attempt a task's execution list names (`reason`), and with a task's status while the task reads `ready` because its latest attempt over its inputs stopped so (`stopped`).

`peakBytes` is the highest peak resident memory a runner process of the execution reached, as the results of its units report it: a unit's, the larger of its run's and its output merge's; a split task's own, the largest of its units'. It is `none` when no runner reported one, as for a command body. The API serves it with each task's status, the peak of the execution the status comes from, and with each attempt a task's execution list names.

`plan` is a split task's: the `$plan` of the last stage it ran, which names the stage before it, and so every unit its output was assembled from (see Split Tasks). A loop's is the last `$steps` of the list of its steps (see Loops). It is `none` for any other execution.

`unit` says whether the execution is a unit of a split task — a piece, or a merge of the pieces' outputs — or a step of a loop, rather than a task's own execution. The one unit of a task whose input closes no piece runs under the task's own identity, and is the task's own execution. A unit is an execution of its task's hash, so what lists a task's runs skips units: a task's history (`GET …/tasks/:task/executions`, `e3 task list`) and `executionFindCurrent` read the index of the task's runs, which never holds a unit, and the workspace status passes them over. A unit's own logs open by its reference (`e3 task logs <repo> --execution <task>/<inputs>/<id>`).

The status is stored state (`docs/conventions/WIRE_MIGRATION.md`), read with `decodeExecutionStatus` in the current form alone. A repository's upgrade steps carry its records into it when an e3 first opens the repository: `execution-stop-reasons` rewrites every record a release before stop reasons wrote, of every case, since a record's beast2 header names the whole status type, and gives a stopped one the reason `unrecorded`; `running-executions-indexed` writes every record recorded `running` again, through its store, which indexes it; and `task-runs-indexed` writes every run's record again, a unit's left as it is, so the store indexes each task's runs. A package import carries a zip's records forward the same way. A record from before repositories recorded their upgrades is refused, saying to re-create the repository.

`taskHash` is not stored in the status file since it is encoded in the directory path (while the input hashes are hashed together into a single hash in the path).

### Crash Detection

The `running` status includes process identification fields to detect crashed executions:

- `pid`: The process ID of the runner
- `pidStartTime`: Process start time in jiffies since boot (field 22 from `/proc/<pid>/stat`)
- `bootId`: System boot ID from `/proc/sys/kernel/random/boot_id`

To check if a running execution is still alive:

```ts
function isProcessAlive(status: RunningStatus): boolean {
  // Different boot? Process is dead.
  const currentBootId = readFile('/proc/sys/kernel/random/boot_id').trim();
  if (currentBootId !== status.bootId) return false;

  // PID doesn't exist? Process is dead.
  const procStat = readProcStat(status.pid);
  if (!procStat) return false;

  // PID exists but different start time? PID was reused, original process is dead.
  if (procStat.startTime !== status.pidStartTime) return false;

  return true;
}
```

This handles: process crashes, machine restarts, and PID wraparound/reuse.

Whether an execution recorded `running` can still finish is its runner's to say (`TaskRunner.executionAlive`), since only the runner that started it knows: the local runner answers as the cache probe judges it (see Stopped Executions), in progress while its runner or the owner recorded for it is alive, and a remote runner from its own compute. The workspace status asks it, so a task whose execution can still finish reads `in-progress` and one whose execution cannot reads `stale-running`, wherever the status is answered. It finds a task's executions recorded running in its store's index of them (`RefStore.executionListRunning`), never in the task's history, so a poll costs the same however long the workspace has run.

## Reading Executions

`e3-core/src/executions.ts` holds the read side: `inputsHash`, `executionGet` and `executionGetLatest` (one attempt's status), `executionGetOutput`, `executionListIds`, `executionListForTask`, `executionList`, `executionFindCurrent`, and `executionReadLog` (a log read in byte-offset pages). Each takes the storage backend and the repository first; the signatures are in the code.

## Task Execution

`taskExecute(storage, repo, taskHash, inputHashes, options)` (`execution/LocalTaskRunner.ts`) runs one execution:

1. **Inputs hash.** `inHash = inputsHash(inputHashes)`.
2. **Cache.** Unless `force`, `probeExecutionCache` serves the latest attempt for `(taskHash, inHash)` when that attempt is a `success`. A success followed by an attempt that failed or was cancelled is not served, so the task runs again. Only `success` is ever served from the cache. A stale `running` record is repaired `interrupted` on the way (see Stopped Executions).
3. **Attempt.** A new `executionId` (UUIDv7) names this attempt's directory.
4. **Task.** The task object is read and decoded (`decodeTaskObject`). One an older SDK exported does not decode, and the execution is recorded `error`, saying to re-export the package. A task whose work is split over its inputs runs on the engine instead (see Split Tasks), each of its units through the steps below. A loop, and the task that collects its steps, run on the loop driver (see Loops), each task of a step through `taskExecute` itself.
5. **Scratch.** A scratch directory `e3-exec-<task8>-<in8>-<pid>-<pidStartTime>-<executionId>`, the id's dashes dropped, is created under `<repo>/tmp/scratch`, or under `E3_SCRATCH_DIR` when it is set.
6. **Inputs** (`marshalInputsToDir`). Each input object is staged as `input-<i>.beast2` without passing through e3's heap: the backend places it (`ObjectStore.materialize`), by a link, a reflink or one kernel copy where its objects are files.
   - A collection stored as a segment manifest is staged as the manifest plus one linked file per segment (`input-<i>.beast2.segments/<hash>.beast2`) for an `east` body on a stock runner, every one of which opens manifests, and spliced into one file for a command, a `customTask`'s or the `custom` runtime's, which reads one ordinary file.
   - Where placing an object is a download (`ObjectStore.placement`), a stock runner's manifests are staged without their segments, and its unit says so (`fetch`): a `SegmentFetcher` (`execution/segment-fetch.ts`) places each segment as the runner asks for it, until the runner has exited, so the unit downloads the segments it reads. A runner that reads a collection asks for one segment at a time and waits for it — a `patch` unit's job asks for every segment its operations land in before it waits for any — so the fetcher reads ahead of one that asks for a manifest's segments in order: once two asks follow each other, it places the segments after the one asked for too, a window that doubles while the asks stay in order, up to 64 segments, at most 16 in flight. A scan of a collection then waits on a request per window, and a read that lands in one segment reads nothing ahead. Where placing is a link, as a local repository's is, every segment is linked as above.
   - A command is given copies, never links, since it could modify an input path.
   - A merge unit of a split task stages its key range, when it has one, and its parts.
7. **Command.** The runner's argv follows from the task's body (`TaskBodyType`):
   - An `east` body on a stock runner is a unit the runner's `exec` runs (`execution/units.ts`; the protocol's `UnitType` in `@elaraai/east`). `stageRunUnit` links the program, and the files the output kind folds with, into the scratch directory, and writes `unit.beast2` naming them and the staged inputs by relative path, and how the runner reads the inputs: the task runner's `decode`, lazily or whole. The argv is `<runner> exec --exit-with-parent unit.beast2`, with `-v` when verbose.
   - A `command` body, a `customTask`'s, is its command IR, evaluated over the staged input paths and the output path. The command is the author's, so it gets neither `-v` nor `--exit-with-parent`.
   - An `east` body on the `custom` runtime is the runner's command given `run`'s arguments: `-i` for each input, `-o` and the program's file. It runs only a program that returns its output.
   - A merge unit of a split task is a `merge` unit for `exec` (`stageMergeUnit`).
8. **Environment.** A task that names an execution environment has it materialized (`materializeEnvironment`, a cache hit after first use), and its bin directory leads the runner's PATH.
9. **Run.** The spawn takes a core of the process's budget, when the runner holds one, whose guard then watches the runner, and where e3's cgroup is delegated to it the runner runs in a cgroup of its own (see The Budget). Once the runner has spawned, the `owner` record and then the `running` status are written. stdout and stderr stream to the attempt's log files (see Output Capture). A unit ends well only when its runner exits 0 and records an `ok` result. A set or dict output its runner left in several sorted runs is merged into one by a second `exec`, of the `merge` unit `stageOutputMerge` writes, on the same core.
10. **Outcome.**
    - On success the output goes into the store through its door. A unit's output (`storeUnitOutput`) is the manifest or file its runner wrote, taken in with each segment file linked as it stands: a value, an array, a fold, or a set's or a dict's one run — the empty collection when nothing was emitted, typed by the program's `emit` parameter. A `command` body's output goes through `storeDatasetFile`: a collection the command wrote is read a segment at a time and written again, and any other value is hashed by streaming and linked. A `success` status is then written.
    - A runner that exits 0 without recording an `ok` result is recorded `error`. Every other outcome is recorded as Stopped Executions describes.
11. **Cleanup.** The scratch directory is removed.

### stdout and stderr

They are kept separate:

1. **Debugging**: stderr often contains warnings/errors that are useful to filter
2. **Convention**: Unix tools expect this separation
3. **Structured output**: Some runners might emit structured data on stdout
4. **Log levels**: Can display stderr prominently in UI while dimming stdout

### Output Capture

Each stream is decoded as whole UTF-8 characters and appended to its log with at most one append in flight; whatever arrives meanwhile is coalesced into the next append. While more than 1 MiB handed to the log has not been written, e3 pauses the pipe, so a runner that floods its output blocks on the pipe instead of growing e3's heap.

**An execution's end follows its whole log.** A runner records how an attempt ended once every append of its log has settled. `ExecutionAttempt` flushes the log (`LogStore.flush`) before it writes the record, so a store that holds appends makes them readable first: one whose storage has no append of its own gathers appends into fewer, larger writes. A split task's own execution flushes its log before its end, and before the `interrupted` record a yielding run leaves. A package import writes an execution's logs, flushed, before its status. So a reader that finds an execution ended reads its whole log, whatever store holds it. A flush that fails is warned of, and the end is recorded all the same, as with an append that fails. The one log this cannot make whole is that of an execution whose host died before its end, which a later probe records `interrupted`: it holds what the store made readable before the host died.

## Stopped Executions

An execution that e3 stops, or whose process dies, is recorded with a status that names the cause: the `cancelled` or `interrupted` case, whose `reason` says why, or a `failed` or `error` that says why.

| Outcome | Status | Last line of `stderr.txt` |
|---|---|---|
| The runner exits 0 | `success` | — |
| e3 stopped the runner because the run was aborted (Ctrl-C, `SIGTERM`, `SIGHUP`, `LocalOrchestrator.cancel()`, the caller's `AbortSignal`) | `cancelled`, reason `aborted` | `e3: cancelled: e3 stopped the runner because the run was aborted` |
| The run was aborted while the execution waited for the budget, so no runner ever started | `cancelled`, reason `aborted` | `e3: cancelled: e3 did not start the runner because the run was aborted` |
| A run aborted a split task's own execution | `cancelled`, reason `aborted` | `e3: cancelled: e3 stopped the task's units because the run was aborted` |
| A run yielded with a split task mid-stage (see Split Tasks) | `interrupted`, reason `yielded` | `e3: interrupted: the run yielded mid-stage, and a resumed run takes the stage up again` |
| e3 stopped the runner at the task's timeout | `error`, message `timed out: e3 stopped the runner after <ms> ms` | `e3: timed out: e3 stopped the runner after <ms> ms` |
| The guard stopped a split task's unit past the budget, or with the machine nearly out of memory | none: the unit runs again under the same execution, which ends as that attempt does, and a dataflow records it (`unit_requeued`) | `e3: the guard stopped the runner at <n> MiB, past the budget of <m> MiB: it runs again once <r> MiB fit`, or `…, with the machine nearly out of memory: …` |
| A unit outgrew its cgroup's cap | none: the unit runs again under the same execution, under a larger cap, and a dataflow records it (`unit_requeued`) | `e3: the runner outgrew its cap of <c> MiB: it runs again under a cap of <c'> MiB` |
| The guard stopped any other runner, or a unit running alone, with the machine nearly out of memory | `failed`, exit code -1 | `e3: the guard stopped the runner at <n> MiB, with the machine nearly out of memory` |
| A signal from elsewhere ended the runner | `failed`, exit code -1 | `e3: runner killed by <signal>` |
| The runner exits non-zero, or cannot be spawned | `failed`, with the exit code (-1 when it could not be spawned) | — |
| The orchestrator, or the browser tab, that owned the execution died before recording the outcome, and its runner is gone too (found by a later probe) | `interrupted`, with the runner's pid, reason `owner_gone` | `e3: interrupted: its runner and the process or browser tab that owned it are gone` |
| The host whose executions run on other machines says one cannot finish — e3-cloud's container stopped (found by a later probe) | `interrupted`, with the host's reason as it gives it (`host`, its code) | `e3: <the host's message>` |

**A cancelled execution is not a failure.** `ExecutionResult.cancelled` (and `TaskResult.cancelled`) is true for the `cancelled` case. `LocalOrchestrator` gives each run one `AbortController`, following the caller's signal and `cancel()`, and passes it to every execution. A task whose result is cancelled goes back to `pending` with no event of its own (the run's `execution_cancelled` event records the abort), `onTaskComplete` receives `state: 'cancelled'` (the CLI prints `[CANCELLED] <task>`), and the run ends through the abort path as `cancelled`. Only `success` is ever served from the cache, so the next run executes the task.

**Runners exit with e3.** On POSIX runners are spawned `detached`, in their own process group, so e3 can stop a whole runner tree — which also means a runner outlives an e3 that dies without warning (a V8 abort, `kill -9`). A stock runner (east-node, east-c, east-py) is therefore given a stdin pipe e3 never writes to and `--exit-with-parent` on its command line (spliced at spawn by `withRunnerLifeline`, after the cache decision, like `-v`): its watcher blocks reading stdin and exits the runner when the read returns end of file, which happens when e3's end of the pipe closes with e3. On Windows the pipe is overlapped (Node's stdio `'overlapped'`): the watcher's read stays pending for the runner's whole life, and a read pending on a synchronous pipe holds the pipe's file-object lock, so any other use of stdin in the runner would wait for e3 to go — east-node opening `process.stdin` when a module first imports `node:process` hung units that way. A `custom` runner keeps an ignored stdin and its argv untouched. (On Windows the job below ends the runner with e3; the lifeline covers an install without the job launcher.)

**Stopping a runner tree.** On POSIX a stop signals the runner's process group; a process that leaves the group (`setsid`) escapes it, a known and accepted limitation. Windows has no process group a signal can address, so there e3 runs each runner through its job launcher, `e3-job.exe` (`libs/e3/native/e3-job`, shipped as e3-core's optional dependency `@elaraai/e3-job-win32-x64`): the launcher joins a new Job Object that allows no breakaway and ends every member when its last handle closes, then starts the runner in it, with the command line e3 would have given the runner, and exits with the runner's exit code. A stop ends the launcher, and with it every process the runner started — including a program Git Bash's exec leaves with an exited parent, which no walk of parent pids finds. The job ends the same way when e3 dies (Node ends its direct children with it) and when the runner exits, so on Windows nothing a runner starts outlives it. The `running` record's pid is the launcher's, which lives exactly as long as the runner. An install without the launcher (optional dependencies omitted) warns `E3_NO_JOB_LAUNCHER`, runs runners directly and stops them with `taskkill /T`, which misses such orphans. On every platform a stop finishes even when a process it could not reach holds the runner's output open: once the runner has exited, e3 reads its output for 5 s more and then closes the pipes itself.

**The owner record, and interrupted executions.** Once a runner has spawned, e3 writes an `owner` record naming itself (`ExecutionOwnerType`: `{ pid, pidStartTime, bootId }`), and then the `running` status (the runner's pid, start time and boot id). So every `running` record e3 writes has its owner, and an e3 killed between the two writes leaves no `running` record at all. Whether a `running` record is stale is the judgement of the runner that started the execution, which the cache probe (`probeExecutionCache`) is given — the caller's `ExecuteOptions.executionAlive`, and a driver's `executionAlive` for each unit it probes — so a backend whose executions run on other hosts passes its own, and a probe never interrupts one running there. The judgement is `true` while the execution can finish, and once it cannot, `false` — recorded with the reason `owner_gone` — or the host's own reason, recorded as given; the probe writes the reason's message as the attempt's last log line, flushed before the record. Without one the probe judges as the local runner does: it rewrites the record `interrupted` when the runner is dead **and** the owner exists and is dead. A live owner may be between its runner's exit and the record's write — hashing the output — so its record is never touched, and a record with no owner, or one whose owner does not decode, is never repaired. A split task's own execution is recorded `running` with the orchestrator as both its runner and its owner, the owner written first too, so it is found interrupted once the orchestrator is gone.

**Scratch directories.** An execution runs in `e3-exec-<task8>-<in8>-<pid>-<pidStartTime>-<executionId>`, named after the attempt and the orchestrator that owns it, under `<repo>/tmp/scratch`, or under `E3_SCRATCH_DIR` when it is set. A runner writes its whole output there before e3 stores it, and writes nothing anywhere else: a set's or a dict's sorted runs, and the merge of them, are files of the same directory. Inside the repository the directory is on the object store's filesystem, so an output never waits in memory on a tmpfs temp directory, and one that is not a collection is stored by a link, never a copy. Two attempts at one execution that run at once, such as two mutations of a record over the same state with the same arguments, each have a directory of their own. The execution removes the directory when it finishes. `sweepScratchDirs` removes the directories whose owner has exited — its pid no longer has the start time in the name, or, where the platform reports no start time for the pid (Windows, a pid `/proc` cannot answer for), the pid no longer exists (signal 0) — and runs before every local `e3 dataflow run` and in a local repository's gc sweep.

## Split Tasks

A task whose work is split over its inputs — an `east` body on a stock runner, with an emitted output (`array`, `set`, `dict` or `fold`) and an input marked with `e3.partition` or `e3.forEach` (`isSplitTask`, `execution/engine.ts`) — is one task node with one output dataset: authored, deployed, cached and observed as one task. Under it, the engine runs a unit per piece or per item of its input and assembles their outputs by the task's output kind. The value work — the program, `merge`, `combine` — runs on the task's runner as ordinary executions. The byte work — cutting pieces, extracting items, grouping and assembling outputs — streams through the storage layer and the store's door. e3 never decodes a piece or a part whole, and never evaluates a `merge` or `combine` function.

### Pieces

`planTaskPieces` (`execution/engine.ts`) plans a task's pieces, for its run, a `first` split call's and an explain alike, and `planPieces` (`execution/pieces.ts`) cuts them. They are cut over the inputs `e3.partition` marks that the program goes over (`inputUses`: one it loops over, or that its runner decodes whole); one it only looks keys up in, or asks its size, its first or its last key, makes no cut, however heavy, so a few rows joined to it by key are one piece. The primary is the one of them that weighs the most in the store — its segments and its manifest (`DatasetSegments.bytes`), the first listed of those that weigh the same — so the pieces do not depend on the order the inputs are listed in, and a small input listed first does not carry a large one whole into its few pieces. The primary's pieces are runs of the segments its manifest names, which the Writer wrote. Each partitioned input's manifest is decoded once per plan, whatever the number of pieces: every piece is stored from the manifest already decoded (`CollectionSource`'s `manifest`), so planning costs about a second at 16 GB. Planning checks the run's signal between pieces, so an aborted run, a cancel or a compute round's deadline stops it there; an explain plans the pieces as the run will, and the run plans them again and finds the objects the explain stored.

A piece is a run of whole segments of the primary, closed by a rule over its manifest (`pieceBoundaries`). The segments are walked in order, with `b` the stored bytes of the open piece, the segment in hand included. A segment closes the piece after it when `b` reaches `max`, or when `b` is at least `min` and the first 32 bits of the segment's SHA-256 — the hash the store names it by — fall under `2^32 × s / D`, where `s` is the segment's stored bytes and `D` is `max` until the piece holds `target` and `min` after. The sizes follow the primary's stored bytes (`pieceSizesFor`, e3-types): an input of at most 16 MiB gets the platform's largest, 16, 64 and 256 MiB (`PIECE_SIZES`), and is one piece; above that the target is the input's bytes over 32, rounded down to a power of two, at least 4 MiB and at most 64 MiB, with `min` a quarter of it and `max` four times it. So 100 MB is cut into some 20 pieces of 4 MiB rather than one or two, 1 GB into some 50 of 16 MiB, and from 2 GiB most pieces hold 64 to 100 MiB, as always. The target steps up as an input passes 256 MiB, 512 MiB, 1 GiB and 2 GiB, where its pieces are cut once more, each then a cache miss; within a step, an append moves only the pieces around it. A test sets `E3_TEST_PIECE_BYTES=n` for `n/4`, `n` and `4n` bytes, whatever the input. Whether a segment closes a piece depends on that segment and on `b` alone, so an insertion moves only the pieces around it, and the sizes on the input's bytes alone, so every machine cuts the same pieces.

- **`by`.** A boundary moves forward to the end of the `by` group it falls in, so rows whose `by` fields are equal stay in one piece. `by` names leading key fields, or, as its last entry, a path through first fields (`at.day`), and the planner reads them from each key by path. A group usually ends inside a segment, and the boundary splits that segment there; equal fences settle a segment without a read.
- **Co-partitioned inputs.** Every other marked input is split at the same keys: at its first row whose `by` tuple reaches that of the piece's first row. A piece that holds more than `max` of another input the program goes over is cut again where the rule starts that input's own pieces, at the same sizes, so rows crowded between two of the primary's keys, or past its last, are not one unit's work. Inputs partitioned together must be Sets or Dicts cut by fields of the same types. An Array is cut by position, so it can have no `by` and no inputs partitioned with it.
- **Unmarked inputs** reach every piece whole.

Each piece of an input is stored through the door as the manifest the Writer writes for its rows: its whole segments are named as they stand, and a segment a boundary splits is re-cut. So a piece copies no more than the segments at its ends, and a piece whose rows did not change has the hash it had. A primary that closes no piece runs the task as one unit, under the task's own identity.

### Per-item fan-out (`e3.forEach`)

`planForEach` (`execution/pieces.ts`) fans out one unit per element or entry of a collection input marked with `e3.forEach`, regardless of byte size, passing the unwrapped item directly into the body: `T` for `ArrayType(T)` (in index order), `K` for `SetType(K)` (in East key order), and `StructType({ key: K, value: V })` for `DictType(K, V)` (in East key order). Every unmarked input reaches every unit whole. At most one input may be marked with `e3.forEach`, and it cannot be combined with `e3.partition`. Collection size is capped at `MAX_FOR_EACH_UNITS` (1,000 items) — larger tables belong on `e3.partition`.

Each non-collection item is encoded and stored in bounded batches; an item whose unwrapped type is itself a collection (such as `Array<Array<Row>>`) is stored through `encodeDatasetBlob` as a segmented manifest. Because an unwrapped item's East type never equals the outer collection's type (and even nested collections carry their own `$segments` manifest), a unit's cache identity `(taskHash, inputsHash(unitInputs))` is disjoint from the whole task's without changing the execution cache wire format.

- **0 items:** no unit runs; `SplitTask.open` writes the empty collection (`storeCollection` over the type of the body's `emit` parameter) or `fold.zero` (through `storeDatasetBytes`), logs `plan forEach=0`, and records the task's `success` directly.
- **1 item:** runs unwrapped (`own: false`) with a `$plan`, never taking the single-piece whole-collection shortcut, so adding a second item later hits the execution cache for the first.
- **Duplicate `Array` elements:** identical item hashes within a stage coalesce onto one in-flight unit execution in both `executeSplitTask` and `LocalOrchestrator`, while assembly (`array`, `set`, `dict`, `fold`) still receives every index's output in order.

### Units

Each piece is a unit: the task's program over the piece's inputs, an execution `(taskHash, inputsHash(pieceInputs))`. A re-run after an edit runs only the pieces the edit touched, and finds every other piece in the execution cache. A merge is a unit too, `(taskHash, inputsHash(['merge', range?, ...parts]))` — the leading `merge` keeps its identity apart from a piece's — and its runner `exec`s a `merge` unit naming the parts, the key range and the output kind. Every unit is spawned as any execution is (scratch directory, a core of the budget, stdin lifeline, owner record, its own logs), and is probed in the execution cache first unless the run is forced. A piece whose set or dict output closed several sorted runs merges them in its own execution, so every unit's output is one manifest.

### Assembly by output kind

- **array:** the pieces' outputs are concatenated through the store's door (`storeCollection`), which re-cuts the seams between them.
- **set and dict:** the outputs are grouped where their key ranges overlap (`mergeComponents`, `execution/steps.ts`). An output's range is its first fence and its last key; ordered by first key, an output joins the current group when its first key is at most the greatest last key the group has seen, and an empty output belongs to none. A group of one is its own result. A larger one is merged over key ranges (`planMergeRanges`): as many as the group's stored bytes over the pieces' middle size (`target`: the one the pieces were cut at, 64 MiB for an input of 2 GiB or more), capped by the segments of its largest part, the pilot, whose fences supply the boundary keys — its segments pack greedily into runs of about equal bytes, and each run after the first starts a range at its first fence. A range is a small object, `Struct{from: Option<K>, to: Option<K>}` over the parts' key type (`[from, to)`, a bound `none` when open), that every merge unit of the range takes beside the whole parts. The runner seeks every part to the segment owning `from` through its fences and stops at the first key at or past `to`, so a unit reads its range's share of every part, plus at most one segment. The groups' results, disjoint and in key order, are concatenated through the door.
- **fold:** the pieces' partials are folded in piece order, as one group over no range.

Each group merges through a tree of units of fan-in 32 (`MERGE_TREE_FANIN`): a level's units each merge a run of up to 32 consecutive entries of a group, a run of one passes through to the next level, and every unit of a level, across groups, settles before the next level starts. A key several parts hold folds with the dict's `merge` in part order, collapses for a set, and is refused, naming the key, for a dict without one.

**Determinism.** The pieces, the groups, the ranges and the tree come from the inputs and platform constants — never from the pool width, the budget or timing — and every unit writes through its runner's own writer. So the same task over the same inputs writes the same bytes, one content hash, on every machine, at every `--jobs`, on every runner. `merge` and `combine` must be associative: a unit may fold part of a key's values before the rest, though never out of piece order. Every output is the manifest the Writer writes for the whole value, however many pieces and ranges it was assembled from.

### Stages and the unit plan

The units run a stage at a time: the pieces, then each level of the merges. Each stage is a `$plan` object (`UnitPlanType`, `e3-types/src/unit-plan.ts`) holding the task's hash, the task's inputs hash, the stage — each piece's inputs, or a merge level: its number, the number of levels, and its groups, each an optional range and its entries in fold order — and the plan of the stage before it (`previous`, `none` for the pieces). It is written as the stage starts and named by the execution's `plan` record, which roots it for GC until the execution ends. A task taken up mid-way still names every stage it ran, through the plans before the one it took up.

While the stages run, the task's own execution, `(taskHash, inputsHash(inputHashes))`, is recorded `running` under the orchestrator, with the orchestrator as its runner and its owner. Its `stdout.txt` names the input the pieces were cut over, once they are planned — its dataset path, or `input-<n>`, its position counted from 1, for an input with no path (a split call's, an index build's), and what it weighs — and each estimate a stage starts with (The budget), and gets one line per unit once the unit's result is known (`combine` names a fold's merges):
```
plan pieces=<n> over=<path|input-n> bytes=<bytes>
plan forEach=<n> over=<path|input-n> bytes=<bytes>
wave <pieces|items|merge level <l>/<levels>|combine level <l>/<levels>> units=<n> estimate=<bytes> from=<previous|rows|run>
piece <i>/<n> <completed|cached|failed|cancelled> task=<hash> inputs=<hash> execution=<id> duration=<ms> peak=<bytes>
item <i>/<n> <completed|cached|failed|cancelled> task=<hash> inputs=<hash> execution=<id> duration=<ms> peak=<bytes>
merge level <l>/<levels> unit <i>/<n> <state> task=<hash> inputs=<hash> execution=<id> duration=<ms> peak=<bytes>
combine level <l>/<levels> unit <i>/<n> <state> task=<hash> inputs=<hash> execution=<id> duration=<ms> peak=<bytes>
rack execution=<id> <timing>
```
A unit's line ends with its peak. A unit a rack ran is followed by a line of its own, `rack`, naming the unit's execution and where its time went on the rack as the rack said it (`ExecutionResult.timing`, such as `granted +12 s · fetched 903 MB (0 B cached) 260 s · booted 3 s · ran 19 s · sent 4 MB 1 s`); a unit run here has none. The ids are in full, so `e3 task logs <repo> --execution <task>/<inputs>/<id>` opens any unit's own logs. `peak` is the runner's peak resident memory, as the unit's result reports it: the larger of the run's and, when a set or dict closed several runs, their merge's. A unit served from the cache has the peak its record holds, and one whose runner recorded no result has none. When the last stage yields the output, the task's execution records `success`, naming the last stage's plan, and its `plan` record is removed, as it is at every other end:
- a unit's failure: `failed` with the unit's exit code, or `error`, naming the stage's lowest-index failing unit, so the cause is the same at every pool width;
- a unit whose executor threw: `error`, naming the lowest-index one, whose error is then raised;
- pieces that cannot be planned, or outputs that cannot be grouped or assembled: `error`, naming why;
- an aborted run: `cancelled`, with `e3: cancelled: e3 stopped the task's units because the run was aborted` as the last line of its `stderr.txt`.

A run that yields leaves the task mid-stage instead: its execution is recorded `interrupted`, for the reason `yielded`, which the last line of its `stderr.txt` names too, and the `plan` record keeps naming the stage's plan.

**Resuming.** A run of the task takes up the stage a plan names — the task's `plan` in the dataflow's execution state, or, for a task run on its own, the `plan` record — when the plan is this task's over these inputs. It probes the stage's units in the execution cache, so the units that finished are not run again. A plan of the task over inputs it no longer has has its `plan` record removed, and one that cannot be read, or is not a unit plan, is replaced: the pieces are planned again.

**Drivers.** `SplitTask` is the stages: it opens the task, reports each unit as it starts and settles, and, once every unit it started has settled, advances to the next stage or to the task's end. Each driver runs a stage's first unit alone and the rest once it has settled, each expecting to need the largest peak the stage has reached — or, where the run starts stages with an estimate, every unit at once, each expecting the larger of the estimate and that peak (see The Budget). The dataflow runs its units beside every other task's (see Running a Dataflow). `executeSplitTask`, which `taskExecute` calls for a task run on its own (`e3 run`), runs each stage's units in a pool of its own, as wide as the budget's cores (4 without one); the pool takes no unit after one fails or throws, or once the run is aborted, and waits for the units in flight. `TaskRunner.executeUnit` runs one unit wherever the runner runs executions: the local runner through `taskExecuteUnit`, and a remote backend on its own compute.

**The scope.** Each execution of a split task is a scope (`SplitTask.scope`, `SplitScope` in `execution/interfaces.ts`), which every driver gives each unit it runs (`TaskExecuteOptions.splitScope`, `UnitExecutor`'s last argument): a random id made afresh for the execution, of nothing the task runs over; whether a later unit reads what this one writes — a piece of a set, a dict or a fold, and a merge below the last level, but not an array's pieces, which are concatenated here, nor the last level; and a signal that ends as the execution does, however it ends — recorded, left mid-stage by a yield, or let go by its driver when advancing it threw. A runner whose units run on another host may keep a stage's outputs there for the next stage, and keeps nothing once the scope has ended (e3-rack's leases, `e3-rack-delegation.md`). It is runtime-only: nothing of it is hashed or recorded, a task taken up again is another execution with another id, the one unit of a task that is one piece runs in none, and a runner that ignores it runs every unit as before.

### Record operations

A record's index builds and its mutations run as tasks e3-core writes from the record's objects (`records.ts`), through the caller's `TaskRunner.execute`, outside the dataflow graph.
- **An index build** is a split task over the record's primary: the index's build program as its `east` body, on the index's runner, the primary as its one input, partitioned with no `by`, into a `dict` output with no merge. The program emits each row's entries as it reads them, and no two pieces emit one entry, since an entry's primary key is in one piece.
- **A mutation** is one unit: its program, or an unkeyed record's reducer, as the body; the record's state and each argument as its inputs; and a `dict` output, the delta, or a `value`, the reducer's new state. The state is staged as its manifest with the segments linked, which the runner opens lazily unless the mutation's runner says to decode its inputs whole. A mutation's `timeoutMs` aborts the unit through the signal a cancellation uses: the execution is recorded `cancelled`, and the mutation reports `timed_out` with the tail of the unit's `stderr.txt`.

Both are ordinary executions, so a rebuild over an unchanged primary, or a mutation over a state and arguments it has run on before, runs no unit. How a mutation's delta is applied is in `e3-records-storage.md`.

## Loops

A loop (`e3.for`, `e3.while`) is a task whose body is a small dataflow, run once per step, each step reading the state the step before it left (`execution/loop.ts`). It is authored as one declaration and deployed as two task nodes:
- **the loop**, `<name>`, a task object whose body is `loop` (`LoopBodyType`, `e3-types/src/task.ts`): which of its inputs is the first state, which the collection it runs over (`e3.for`) or its bound (`e3.while`), its condition, the step's tasks, and which of them leaves the next state and the step's part of the collected output. Its output is the state the last step left. It has no runner: it runs no program of its own.
- **its collect task**, `<name>_output`, for a loop given an output kind: a task object whose body is `collect`, naming the loop's task object and the output's type. Its inputs are the loop's, then the loop's output, so it runs once the loop has; its runner is the one its merges run on.

A step's tasks are ordinary task objects, written with no input or output paths, and the loop's body lists for each where every input comes from (`LoopSourceType`): an input of the loop, the step's state, its item, its index, or the output of a task before it in the step. A task the author's body defined that reads nothing of the step is no step task: it is a task of the package.

### Steps

`executeLoopTask` runs the steps in order. Before the first it reads what the loop runs over: the collection's items, each stored as an object of its own as `e3.forEach`'s are (`collectionItems`, `execution/pieces.ts`), or the bound. Neither may pass `MAX_LOOP_STEPS` (100,000), which is refused as the loop starts, naming the number.

A step is a unit of the loop's task: an execution `(loopTaskHash, inputsHash(['step', state, item?, index?, ...inputs]))`, of the state it runs from, its item, its index when the condition or a step task reads the index, and the loop inputs they read, in input order. The leading `step` keeps it apart from the loop's own execution. Its output is a `$step` object (`LoopStepType`, `e3-types/src/loop.ts`): the state it left, its part of the collected output, and the executions it ran, its condition's first. So a step is found in the cache by what it read, never by its place in the collection: a longer collection runs only the new steps, and a changed item runs from its step on, until a step leaves the state it left before.

For each step the driver probes the cache. A step it holds is taken as it stands. One it does not runs:
1. **Its condition**, for a loop with one: a task named `$condition` over the state and the index, on east-c — or on east-node, for a local runner whose east-c cannot run (`TaskExecuteOptions.anyRuntime`), since `e3.while` refuses a condition that is async or calls a platform function, so every runtime runs it alike. `false` ends the loop, a success. A step the cache holds ran with its condition true, and the condition reads nothing the step is not found by, so it is not checked again.
2. **Its tasks**, each as soon as the tasks it reads have succeeded, so independent tasks of a step run at once. Each runs through the runner's own `taskExecute` — cache probe, body, and the engine for a task whose work is split — named `<loop>.<task>`, so it is cached on its own task and inputs: a step that stopped half way is taken up at the task that did not finish.
3. **Its record**: the `$step` object, and a `success` of the step unit naming it.

The loop ends when it runs out of items, when its condition answers `false`, or at its bound: each a `success` whose output is the very object the last step's task wrote, or, for a loop that ran no step, the state it was given. A first state that is a record is read as its rows, as a task reads one: the first step is found by the rows, as every step after is found by the state it runs from, so the same rows under another index are the same step, and a loop that ran no step leaves the rows.

### The list of steps

While its steps run, the loop's own execution is recorded `running`, the owner written first, as a split task's is. It keeps a list of its steps, a chain of `$steps` objects (`LoopStepsType`) of at most 128 steps each (`LOOP_STEPS_PER_OBJECT`): the loop's task, its inputs hash, the index of the first step listed, each step's inputs hash, the executions the step in flight has started (`started`: each a task and its inputs hash), and the object before it. The execution's `plan` record names the last object of the chain, which roots the list for GC.
- A step that runs is listed before anything of it does, and each execution of it — its condition's, each task's — before that runs. So nothing of a loop runs that the list does not name: gc beside a loop in flight keeps every step that finished, and what the step in flight has finished, however long the loop runs and whatever gc's window.
- A step the cache holds runs nothing, and is listed with the list's next write: before the next execution starts, or as the loop ends. A walk over steps an earlier execution left therefore moves the `plan` record once, however many they are.
- The loop stores two kinds of object for its steps that nothing else names, and the last object of the chain names both while the loop runs, so gc takes neither from under a step that has yet to read it. The items of the collection it runs over, each an object of its own, are listed before the first step, as a chain of `$items` objects (`LoopItemsType`) of at most 4,096 items each (`LOOP_ITEMS_PER_OBJECT`), which `items` names. The index of the step in flight is `index`.
- An object another follows stands as its steps alone, and so does the list the loop's `success` names: it keeps the steps, and no item. The `plan` record is removed once the `success` is written, as it is at a failure and a cancel.
- A loop handed back keeps its `plan` record, since a run takes the loop up again. The execution that takes it up finds that list still named, and leaves it named, with the items, until its own first write, which lists every step it has found by then.

### The collect task

`executeCollectTask` reads the list the loop's latest `success` over the same inputs names, when that execution left the state the collect task was given, and each step's part from the step's `$step`. When the cache no longer holds that run, or one of its steps, it walks the steps as the loop does instead, each found in the cache or run again: recorded `running` while it walks, the owner written first, and listing the steps under its own `plan` record, as the loop's execution does, so gc keeps what the walk runs and reads. It refuses a walk that ends in another state than the loop left: a step task is then no function of its inputs. The engine's `$plan` takes the `plan` record over from the first level of merges, and the list is let go when the engine never wrote one. The parts are then a split task's to assemble (`SplitTask.open` given parts): an array's concatenated through the door, a set's or a dict's merged over key ranges, a fold's combined, by `merge` units of the collect task with their own `$plan`. No step yields the empty collection or the fold's `zero`. Forcing it assembles again and runs no step.

### What a loop logs, and how it ends

The loop's `stdout.txt` names what it runs over, then each task and each step as its result is known:
```
loop steps=<n> over=<path|input-n>
loop steps<=<max>
task <k>/<n> <name> <completed|cached|failed|cancelled> task=<hash> inputs=<hash> execution=<id> duration=<ms> peak=<bytes>
step <k>/<n> <completed|cached> inputs=<hash> execution=<id> state=<hash> duration=<ms>
step <k>/<n> <failed|interrupted|cancelled> inputs=<hash> [task=<name>] duration=<ms>
loop ended at step <k>: <condition false|max reached>
```
A loop with a bound shows `<=<max>` for `<n>`. Its execution ends:
- a step task's failure: `failed` with the task's exit code, or `error`, the message naming the step and the task (`Step 3, task 'made' failed (exit code 1)`);
- a step task handed back by its runner: `interrupted`, as the task was, so a run takes the loop up again — when every task of the step that did not finish was handed back. One that failed beside it fails the loop, as a split task's units do (`SplitTask.advance`);
- a collection or bound that cannot be read, or passes the limit: `error`, `Failed to read the loop's steps: …`;
- an aborted run: `cancelled`, with `e3: cancelled: e3 stopped the loop's steps because the run was aborted`.

A forced loop runs every step, and every task of it, again.

### Drivers

The loop driver is portable (`@elaraai/e3-core/portable`): it reaches storage through the storage interfaces, and is given how a step's task runs (`StepTaskExecutor`), the owner of the loop's execution and the judgement of whether a step recorded running can still finish (`LoopDriver`). `LocalTaskRunner`'s `taskExecute` and e3-web's `WebTaskRunner` dispatch a `loop` and a `collect` body to it, beside `isSplitTask`.
- **Width.** A loop is one task to the dataflow's loop, one of its `width` in flight, and its steps run inside it. A step's split task runs its units in a pool of its own (`executeSplitTask`), as wide as the run: `ExecuteOptions.width`, which `LocalOrchestrator` sets to its own. Every runner still takes its core from the budget.
- **Progress.** Each step is reported through `onPartitionProgress` as it starts and as it ends (`phase: 'step'`; the CLI's `[STEP] <loop> <k>/<n>`), and each unit of a step's split task with the task's name within the loop (`PartitionProgress.task`; `[PART] <loop>.<task> …`). The dataflow's loop keeps each loop's last report in memory while the loop runs, as it keeps a split task's progress, and answers it with the run's progress (`ExecutionProgress.loops`), which the API's poll serves as `loops` (`LoopProgressType`: the steps that have ended, of those the loop may run); an orchestrator that reports none leaves it out, and its poll names no loop.
- **The scope.** Each execution of a loop is a scope (`TaskExecuteOptions.loopScope`), as a split task's is, which every step task is run under: each step reads what the step before it wrote, so a runner whose tasks run on another host may keep a step's state there for the next (e3-rack names it on a step task's lease). It ends as the execution does.
- **On a rack.** A step task is leased whole, by the rule that matches `<loop>.<task>`; the collect task's merges by the rule that matches `<loop>_output`. The loop and the collect task themselves are never a rack's: they run no program.

## The Budget

An e3 process has one budget of cores and memory (`execution/budget.ts`), and every runner process it spawns takes from it: a task of the dataflow, a piece or merge unit of a split task, a function call, a mutation, an index build. A server's is shared by every run and every call it serves, since the machine is one; each CLI command that runs units makes its own. A runner holds a core and a memory reservation from just before its spawn until it has exited. Requests are granted first come first served, but one whose memory does not fit yet lets later ones that fit pass for ten seconds, and then holds the line until it fits; one that asks for more memory than the whole budget runs alone. An execution the run aborts while it waits is recorded `cancelled` without a runner ever starting.

A unit of a split task reserves the largest peak resident memory a unit of its stage — the task's pieces, or one level of their merges — has reached in the run, as its runner reported it or as the record of a unit the cache served holds it (`SplitTask.stagePeak`). How a stage starts is the backend's choice (`ExecuteOptions.firstWave`, `OrchestratorStartOptions.firstWave`):
- **`measure`**, the default, and what e3-web and e3-cloud pass: a reservation is measured in the run, never guessed. Each stage runs its first unit alone, while other work goes on, and fans out once it has settled. Nothing is read from earlier runs: a peak that a changed program or input no longer reaches never sizes a unit. A unit with no peak measured before it reserves nothing: a stage's first, a unit of a stage whose runners report no peak, a task run as one unit, a mutation, a function call.
- **`estimate`**: every unit of a stage may start at once, each reserving an estimate, so no stage waits on one unit's time before it fans out:
  - The task's previous peak — the largest `peakBytes` among its latest successful executions (`refs.executionListLatest`), its own and its units' — when it has run before. It is the same program over other inputs, so it may be off; the stage's measured peaks raise it for the units not yet started.
  - The first time the task runs, for its pieces, what the largest piece holds of its inputs, as its program reads them (`from=rows`). The engine reads the task's program and finds how it uses each input (`inputReads`): only looped over (`$.for`), a scan, which a lazily opened input serves a segment at a time; read by key or position (`get`, `has` and the like), which keeps the segments those reach, up to the pager's 256 MiB of decoded weight; only sized, which its index answers; or any other way — passed on, bound to another name, into any other builtin — which counts as all of it. A scan counts two of the input's segments' rows, a keyed read those plus the pager's 256 MiB at most, and the rest every row the piece has of a partitioned input, or the input has of one it reads whole — counted in its manifest, nothing decoded. Each row counts at what a row of that input weighs decoded: east's decoded weight (`decodedWeightFor`, east-c's layout, so in east-c the memory the rows hold) of its first, middle and last segments, over their rows. A value that is not a collection counts at its stored bytes, and the runner and, for a Set or Dict output, its sorter's buffer at 64 MiB each. A runner that decodes its inputs whole (`decode: 'whole'`), a custom runner, and a program that cannot be read count every input whole. What a body builds from its rows is not counted: it is the guard's to stop. For its merges, the largest peak the task's units reached in the run (`from=run`). Either gives way to the stage's own measured peaks, for the units not yet started, as they come.

  Either way the budget admits only what the estimates fit, and the guard stops a unit that takes the runners past the budget, which runs again reserving what it reached. The local runner opts in where the guard runs — `taskExecute` under a budget the guard watches (`Budget.guarded`), and the root entry's `LocalOrchestrator` for a run whose runner is such a `LocalTaskRunner` (`LocalTaskRunner.firstWave`); a runner whose body is replaced, and Windows, which has no guard, measure. The task's log names each estimate on a `wave` line: the stage, its units, the bytes and where they came from (`previous`, `rows` or `run`).

The drivers hand a unit its stage's peak as `TaskExecuteOptions.expectedPeakBytes`, which the local runner reserves and a remote backend may size the unit's compute by, and say whether it is a guess from what the unit holds of its rows, which no run of the program measured (`expectedPeakGuessed`).

The budget is the local runner's: `LocalTaskRunner` holds it, and `ExecuteOptions.budget` hands it to `taskExecute` for a task run on its own. The dataflow's loop, its steps and state and the `TaskRunner` interface know no budget: they hear of its waits and stops through two callbacks (see What the run shows), and the API server serves the budget its runner holds. The loop keeps `width` tasks and units in flight (`OrchestratorStartOptions.width`, four unless set), which the CLI and the API server set to their budget's cores and a remote backend sets itself. So what is *ready* is decided above the budget — by the loop, and by the pool of a task run on its own, as wide as the budget's cores — and the budget decides what *runs*: a split task's units queue beside the other tasks of the run instead of multiplying with them. The budget is never persisted and never enters an execution's identity.

`-j`/`--jobs` sets the cores and `--memory` the memory, on every command that runs units, on `e3-api-server` and on `e3-ui` for its embedded server; `E3_JOBS` and `E3_MEMORY` stand in for them. The cores default to the CPUs available to the process — `os.availableParallelism()` capped by the tightest cgroup v2 `cpu.max` up the process's hierarchy, as east-c's `east_cpu_count` sizes its pools — and the memory to the tightest cgroup v2 `memory.max`, else physical memory, less a reserve for e3 and the OS: a quarter of it, at most 1 GiB.

Each unit is granted threads from the budget, its `threads`: up to four, and no more than the budget's cores. A runner sizes its own pools to the grant, the frame pool its writers deflate an output's segments on among them, and one thread frames inline. e3's own frame pool, the one the store door frames on, takes two workers, or one on a budget of one core.

**The guard.** On Linux and macOS the budget measures what its runners use every quarter second (`execution/memory.ts`): a runner's cgroup's working set where it runs in one, `memory.current` less its clean file cache (`cgroupWorkingSet`: the inactive and active file pages, less those dirty or being written back, which wait for the disk — a unit's segment reads land on the active list, so the cache a unit streams through is not counted as memory it holds); else, on Linux, the resident memory of its process tree, walked through `/proc` from the runner down, a child list per thread; and on macOS its process group's, from one `ps` of every process. Admission counts a running grant at the larger of its reservation and what its runner uses, so nothing more starts near the budget.
- When what the runners use passes the budget, the guard stops the most recently started engine unit — a piece, or a merge or fold, of a split task — that does not run alone. It stops one at a time: the next waits until the stopped runner's grant is released. The unit's execution then asks the budget again, reserving the larger of its reservation and the most the unit reached, clears what the attempt wrote (`clearUnitOutput`), and runs again under the same execution id, its `stderr.txt` naming the stop. A unit is pure and content-addressed, so it writes the same bytes.
- A user task — a task run as one unit, a mutation, a function call — may touch outside systems, so the guard stops one only when the machine would otherwise run out: no engine unit left to stop, and under 5% of the machine's memory available. On Linux that is `MemAvailable`, or a cgroup limit up e3's hierarchy less that cgroup's working set where that leaves less, as a container's does; on macOS, the kernel's memory level. Some cache the kernel cannot reclaim fast enough, so on Linux a limit's cgroup under memory pressure — its `memory.pressure`'s `full avg10`, the share of the last 10 s every one of its tasks stalled on memory, at 20% or more (`PRESSURE_FULL_AVG10`) — counts as the machine nearly out too, whatever its working set says; a kernel without pressure information leaves it to the working set. The task is recorded `failed`, and so is a unit running alone that the machine stops, since running either again would not change what the machine has.
- On Windows the guard does not run, and the budget admits by reservations alone.

**cgroups.** On Linux, where e3's cgroup is delegated to it — it may write the cgroup's `cgroup.procs` and `cgroup.subtree_control`, the memory controller is available there, and no other process shares it, as under `systemd-run --user --scope -p Delegate=yes` — and `E3_CGROUPS` is not `0`, e3 moves itself into a child cgroup, `e3`, and hands the memory controller to its cgroup's children (`execution/cgroups.ts`). Each attempt at an execution then runs in a cgroup of its own beside it, `unit-<executionId>-<attempt>` or, for a function call, `call-<id>`. Its runner enters it through a shell before it starts, so every process the runner starts is counted there, and it is removed once the runner has exited, a process the runner left behind killed first.
- A unit with a reservation is capped: `memory.max` is the reservation and half again, at least 64 MiB more, with `memory.swap.max` 0 and `memory.oom.group` 1, so a unit that runs away dies alone, and at once, where swap would have let it crawl on.
- A unit its cap kills (`memory.events`' `oom_kill`) runs again reserving its cap, so each attempt's cap is half as large again, and one that comes to need more than the budget runs alone.
- A unit its stage has not measured — nothing measured, or a guess from what it holds of its rows — and a user task, runs uncapped: the guard alone watches it. A unit that reserves the task's previous peak, or its pieces' peak, is capped by it, as a measured one is.
- The peak a unit records stays its runner's own: `memory.peak` counts the page cache the unit's reads and writes fill, so a unit writing 1 GiB would record about 1 GiB more than it used, and every later unit of its stage would reserve that.

**What the run shows.** A runner tells its caller when an execution waits for the budget and when a unit runs again: `TaskExecuteOptions.onWaiting` as the execution's request queues, with the memory it waits to reserve, and again with `null` once it is granted; `onRequeued` as a unit the guard or its cap stopped is queued again, with why, the most it reached and what it reserves now. Any runner may call them; the local runner does. The dataflow's loop names each by its task and unit. A requeue is an event of the run, which the execution state stores (`unit_requeued`). A wait matters only while it lasts, so the loop keeps it in memory, as it keeps each split task's progress through its stage — the stage, and how many of its units have finished — and each loop's through its steps. The API serves the waits and the progress beside the run's state while the run is in flight, as the orchestrator the dataflow routes are given answers them, with the budget in use (`GET …/dataflow/execution`), and the budget alone at `GET …/dataflow/budget`. A local server's orchestrator answers for the runs it runs, so a run another process runs shows neither.

## Dataflow Execution

### Task Dependency Graph

Tasks form a DAG based on their input/output paths:

```
Task A outputs to: tasks.A.output
Task B reads from: tasks.A.output, inputs.data
Task C reads from: tasks.A.output, tasks.B.output
```

Dependency: A → B → C (and A → C)

### Running a Dataflow

`e3 dataflow run` drives the step functions of `dataflow/steps.ts` through `LocalOrchestrator`, over a persisted `DataflowExecutionState`:
- `stepInitialize`;
- `stepGetReady`;
- `stepPrepareTask`: resolve inputs, probe the cache, check the workspace output;
- `stepTaskStarted`, `stepTaskCompleted`, `stepTaskFailed` and `stepTasksSkipped`;
- `stepTaskSplit`, `stepTaskMergeStarted` and `stepTaskMergeCompleted`: a split task's stages;
- `stepFinalize`;
- `stepYield` and `stepCancel`;
- the reactive steps that detect input changes, invalidate tasks and check version consistency (see `e3-data-architecture.md` §3.15).

A run has one id, a UUIDv7 the orchestrator mints: the execution state's id, the run record's `runId` (`dataflows/<ws>/<runId>.beast2`), and the workspace's `currentRunId` once it succeeds. A resumed run keeps it. The run record names each task's execution whole — its task hash, inputs hash and id: the attempt that ran, or the one the cache served — which the execution state records as each task completes, so a resumed run's record names the executions its first incarnation used too. Each step is pure or idempotent over the persisted state, so a run can yield and resume. The loop keeps up to `width` things in flight — a task, a split task while its pieces are planned, and each unit of a split task — and the CLI and the API server set `width` to their budget's cores, of which every runner they spawn takes one. A split task's units launch first, in the order the tasks started, a stage's first unit alone. A split task in progress runs to its end even once another task has failed, as a running task does; nothing starts once the run is aborted.

**Forcing and filtering.** A run's `force` is `none`, `all`, or `tasks`, the names of the tasks it forces (`DataflowForceType`), and its `filter` is one task's exact name: the run runs that task and its dependency closure, and `all` forces the filter's task alone. Each start names them in `OrchestratorStartOptions` (`force: true` or the names), and the state keeps both, so a run that yields and resumes forces the same tasks. A forced task passes over the cache at every launch, in `stepPrepareTask`'s probe and in its runner's (`stepTaskForced`), so a forced task invalidated mid-run and launched again is forced again. Its dependents are not forced: they re-run when its output changes, in the dataflow's own order. A start naming a task the graph does not have (`TaskNotFoundError`), or one the filter's run set leaves out (`DataflowError`), is refused before anything runs.

A split task is planned when it becomes ready and is not cached: its pieces are cut, the task's state names their `$plan`, a `task_split` event records how many there are, and its units join the loop's. When a stage's last unit settles the task advances: `task_merge_completed` records a level's end, and `task_merge_started` a level's start with its units and the number of levels, while the task's state names the level's `$plan`. Once the last stage yields the output, the task completes as any task does and its `plan` is cleared. The state records a split task's stages, never each unit, so it stays small however many pieces a task has; each unit's progress is the `onPartitionProgress` callback (the CLI's `[PART]`, `[MERGE]` and `[COMBINE]` lines), and a unit requeued the `onUnitRequeued` callback (its `[REQUEUE]` line). A unit runs through the run's `TaskRunner.executeUnit` when the run has a runner, and through `taskExecuteUnit` otherwise.

A yield stops the loop launching, suspends each split task in progress — its execution recorded `interrupted` — and resets the in-progress tasks to `pending`, keeping a split task's `plan`. The resumed run takes each stage up again from its plan, and finds the units that finished in the execution cache. A run whose host died is resumed the same way. An aborted run ends a split task whose next units never started `cancelled`, as its units in flight end.

**The run's state has one writer.** The orchestrator running a run is its state's one writer in its process. Every write goes through one queue: a task started or completed, a split task's stage, a yield's checkpoint, a cancel, and the run's end. The queue takes a snapshot of the state as each write is made, and applies the writes in order, one at a time.
- **A run's end is final in every store** (`ExecutionStateStore`). An end is `completed`, `failed` or `cancelled`. Every later write of the run is dropped, and the store keeps the state the run ended with, whole.
- **Every write answers how the store took it** (`StateWriteOutcome`): `applied`, `dropped` or `refused`.
- **A cancel writes the run's end at once.** Its tasks in progress go back to `pending`, so a poll sees the run ended while its runners stop.
- **A `dropped` write means another process ended the run,** as a host's cancel in another process does. The loop stops what it runs and launches and writes nothing more. If that process cancelled the run and the record still reads running, the loop ends the record `cancelled`. `wait()` rejects with `DataflowAbortedError`.
- **A `refused` write means another process moved the run on,** as a host that runs a run's loop in successive processes does. Only a store shared across processes refuses. The loop stops the same way and writes nothing more, its record included. `wait()` rejects with `DataflowSupersededError`.
- **Neither fails a task.**
- **A resume whose first write is not applied is refused.**

The execution state names the release that wrote it (`release`). `decodeDataflowExecutionState` reads this release's form and refuses any other, naming the release that wrote it: a newer one's, and an older one's that no repository upgrade step carried forward, which is re-created with its repository (see `docs/conventions/WIRE_MIGRATION.md`). The runs a repository keeps are reached through its backend (`StorageBackend.runStates`), whose store reads and rewrites them as stored (`ExecutionStateStore.readStored`), so one upgrade step carries every backend's: `dataflow-force-tasks` rewrites a run stored with a boolean `force`, `true` as `all` and `false` as `none`. A task's successful output is written to the workspace under the dataflow lock. `e3 watch` (e3-watch.md) re-runs a workspace as its sources change.

## Garbage Collection Integration

A recorded execution's `success` status is a GC root: the output hash it holds keeps its output object, a unit's among them, and a split task's last `$plan` is one too, as is the last `$steps` of a loop's list (`executionStatusRoots`). A `running` status roots the inputs it reads, since a unit reads its inputs' segments as it goes and gc beside running work runs beside it; a merge's `merge` tag names no object, and is passed over. A `running` record whose runner is gone keeps its inputs until it is repaired: by the cache's probe, or by gc's history prune given the runner's judgement. Status, owner and plan records and logs are files, not objects. The `plan` record is a root while it names a plan. GC walks a `$plan`: the task and the plan before it as nodes, each piece's inputs and each group's entries as dataset values (a manifest among them names its segments), and each range as a leaf. It walks a `$steps`: the loop's task, the object before it and the list of its items as nodes, and the index of its step in flight as a dataset value; an `$items`: each item as a dataset value, and the object before it as a node; and a `$step`: the state it left and its part as dataset values. The executions either names are records, which the history's prune keeps.

**History.** Before it marks, gc prunes the history a repository keeps (`history.ts`). It keeps each workspace's last `keepRuns` runs (10 unless set), every run from the last `keepDays` days (7) and the run its current state came from; every execution those runs used, and every execution a workspace's current state is served from; every execution from the last `keepDays` days; and whatever is running, as the runner that started it judges it, when gc is given its judgement (`executionAlive`). An attempt that cannot finish is recorded `interrupted`, with why and its log's last line saying so, as the cache's probe records one, and is pruned as any attempt that ended. Without a judgement, every attempt recorded running is kept.
- A task over given inputs that keeps any execution keeps its latest attempt and its latest success, which are what the cache serves from: the dataflow is served the latest success, and a task run on its own the latest attempt when it succeeded. So gc never changes what either serves.
- The prune decides everything before it deletes anything, in three phases, a unit of work at a time (`pruneStep`). First, what each workspace keeps, a workspace a unit, and then every identity, listed once. Next, each identity — a task over given inputs — decided, its attempts read in one call (`RefStore.executionListAttempts`), a batch of `concurrency` (16) a unit. Last, the deletes, a batch a unit. What a phase decided is kept as the gc run's parts, so a unit is never deleted because the split task naming it was decided in a later batch. gc beside running work runs the units in `trim` steps, each going on until `pruneMs` has passed, having done at least one; gc holding the repository still runs them in one go.
- A split task's kept success keeps the units its output was assembled from, which its last `$plan` names through the plans before it, and a kept execution that can resume keeps its `plan` record and the units the plan names.
- A loop's kept success keeps the steps its list names; each step keeps the executions its `$step` names, and one of a split task keeps that task's units as above. A loop in flight keeps its steps the same way through its `plan` record, and with them the executions its step in flight has started (`started`): a split task among those keeps the units of the stage its own `plan` record names, so one handed back mid-stage keeps what it finished.
- Every other execution goes, with its status, owner and logs (`RefStore.executionDelete`, `LogStore.remove`), and so do every other run record and the `plan` record of an execution nothing keeps. The mark then roots only what was kept, so the outputs only they kept go in the same sweep.
- A dry run decides the same, deletes nothing, and sweeps as if it had. gc deletes nothing while it cannot read what a deployed workspace is served from, or what anything it keeps names: a workspace record or dataset ref that does not read, and an object that cannot be read for any reason but its absence, stop it, naming them (`e3-data-architecture.md` §3.11).

`e3 repo gc --keep-runs <n> --keep-days <d>`, `repoGc`'s `keepRuns` and `keepDays`, and the API's gc request set the bounds. Every host gc runs on passes its runner's judgement: `e3 repo gc` the local runner's, and the gc jobs of the local server, the in-memory transfer backend and e3-web their repository's runner's.

gc also removes what a local repository keeps beside its objects, in the local `RepoStore`'s sweep (`gcSweepBackend`): a built environment (`envs/<hash>/`) once the mark no longer reaches its spec, and the build directory of a builder that has exited (`envs/<hash>.building-<pid>-<pidStartTime>/`); scratch directories whose owner has exited; staging files (`.partial`s) older than its `minAge`, in the record trees, beside the repository's record at its root, and in `tmp/transfers/`; and, while gc holds the repository still, the places in the index of running attempts at which no attempt is recorded running, which a crash between an attempt's two writes left.

GC dispatches a kind-tagged object — a manifest, a record state, a task object, a unit plan, a loop's step and its list of steps — on its tag, through one table that lists each kind's field names and the objects a value of it names. An object is walked as a kind when its fields begin with the kind's and it carries the kind's tag, so a later version, which appends fields, is walked for the fields this build knows. Every other object is recognised by its current shape exactly, each pinned by a test; an object of an earlier shape, which only an older e3's repository holds, is a leaf. So every object a split task's execution can resume from is kept until the execution ends. After that, a piece or range no plan names is swept, and a later run cuts the same pieces again, with the same hashes, and finds its units in the cache.

gc holding the repository still takes the repository's `#tasks` lock exclusively and every workspace's `#dataflow` lock before marking, and refuses while a run holds one; a dataflow run holds its workspace's `#dataflow` lock, and an ad-hoc `e3 run` holds `#tasks` shared for its execution (and refuses, in turn, while gc holds it). So gc never runs while a split task's pieces or its units' outputs are in use. gc beside running work, behind a retention window, holds no lock (`e3-data-architecture.md` §3.13): what a running execution reads is a root, the `plan` record of a split task in progress roots what its stage reads — its pieces, or the outputs a merge level merges — each unit's `success` roots its output, and an output being stored is younger than the window.

## Error Handling

### Execution Failures

| Scenario | Behavior |
|----------|----------|
| Task object an older SDK exported | `error`, saying to re-export the package |
| Input object not found | Error before the runner starts |
| Runner cannot be spawned | `failed`, exit code -1, `Failed to spawn: …` |
| Non-zero exit | `failed` with the exit code; logs kept |
| Timeout, abort, signal, orchestrator death | See [Stopped Executions](#stopped-executions) |

### Concurrent Execution Safety

A dataflow run holds its workspace's `#dataflow` lock, and an ad-hoc `e3 run` holds the repository's `#tasks` lock shared. gc holding the repository still takes `#tasks` exclusively and every workspace's `#dataflow` lock, and refuses while a run holds one; gc beside running work takes neither. Two attempts at one execution identity each record their own `executionId` directory, and each runs in a scratch directory of its own.

## Example Session

```bash
e3 workspace deploy . prod --from-zip forecast.zip   # import, create and deploy
e3 dataflow run . prod                               # run every task that is not cached
e3 task list . prod                                  # each task's latest execution
e3 task logs . prod.train                            # a task's logs
e3 dataflow run . prod --force                       # re-run even the cached tasks
e3 dataflow run . prod --force-task train            # re-run one task; what reads it re-runs if its output changed
```
