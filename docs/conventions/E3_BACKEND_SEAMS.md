# e3 backend seams

e3 runs over more than one backend. The local one keeps a repository in a
directory, runs tasks as processes on the machine, and serves the API from one
process; e3-cloud keeps its own storage, runs on its own compute, and serves
the same API from many instances; e3-web keeps a repository in a browser's own
storage, runs tasks on the page's Web Workers, and serves the same API in the
page, with no server. This document says how an e3 mechanism reaches a
backend, so that another backend implements what is its own and shares the
rest: the logic, the routes and the tests.

## The rule

- **A mechanism goes through the interfaces a backend implements.** It
  reaches storage, locks, compute, execution state and jobs only through the
  seams below, never through the local backend's files, processes or memory.
- **Shared logic never lives under `storage/local/`**, nor in the local
  runner or the local server's wiring. Those hold what is the local backend's
  alone.
- **Shared logic reaches nothing of the machine it runs on.** A backend
  reaches it through the portable entries, `@elaraai/e3-core/portable` and
  `@elaraai/e3-api-server/portable`, whose modules, through every import,
  reach no Node module and name neither `Buffer` nor `process`. e3-core's
  `seams.spec.ts` walks its entry's imports transitively, and e3-api-server's
  `portable.spec.ts` its own, by the same walk (below). What needs Node is a
  module of the root entry beside it, and so is what Node does natively: the
  root entry's `computeHash` is Node's own SHA-256 (`objects-node.ts`), with
  the portable one's digest, for a backend on Node to name its writes by,
  while shared modules keep the portable one. An object a store writes is
  hashed by the store: an import checks each by the name its store's write
  gives it.
- **A store's tests are a contract suite every backend runs, and a route's
  are e3-api-tests**, which every server runs.

## The seams

| Seam | Declared in | What it gives | e3-core's and e3-api-server's | e3-web's |
|---|---|---|---|---|
| `StorageBackend` | e3-core `storage/interfaces.ts` | objects, and whether placing one is a link on this machine or a download, and their re-reference; refs, the repository record and the upgrade under way among them; locks (4-level hierarchy: L1 repo → L2 workspace → L3 dataflow → L4 per-source load queue); logs; the repository lifecycle and gc's primitives, for gc beside running work too; dataset refs; the calls of named functions a workspace keeps, each until its `expiresAt` (`calls`, a `FunctionCallStore`), and gc's scan of what a live call names (`RepoStore.gcScanCallRoots`); durable manual composite-record load queues (`loads`, a `RecordLoadStore`), and gc's scan of what live loads name (`RepoStore.gcScanLoadRoots`); the backend's own upgrade steps; the store a repository's dataflow runs keep their state in (`runStates`) | `LocalStorage` (`LocalRecordLoadStore` in `workspaces/<ws>/loads/`), `InMemoryStorage` (`InMemoryRecordLoadStore`) | `WebStorage` (`openWebStorage`): objects as OPFS files, records in IndexedDB (`WebRecordLoadStore` under `load` keys), locks through Web Locks; placing an object is a download |
| `TaskRunner` | e3-core `execution/interfaces.ts` | runs a task — a loop and the task that collects its steps among them, on the shared loop driver — a unit of a split task, or a detached call; runs a mutation's program and applies the delta it emits in the same launch (`executeMutation`), the only way a mutation's delta is applied; takes a delivered collection in, or a run of its segments, through an intake unit, and says the largest delivery it takes in whole; says what it runs a program on whose author named no runner (`defaultRunner`); says whether an execution recorded `running` can still finish | `LocalTaskRunner`, and `MockTaskRunner` for tests | `WebTaskRunner`: every unit on a pool of Web Workers (`UnitPool`), each running east's `executeUnit` |
| `ExecutionStateStore` | e3-core `dataflow/state-store/interfaces.ts` | a dataflow run's state, and its events kept apart from it — a write of the state appends the run's new ones, a segment at most rewritten, and a poll reads those past its cursor, never the state — and every run of a repository as stored, which an upgrade step rewrites (`readStored`, `writeEvents`) | `FileStateStore`, `InMemoryStateStore`, over the shared segments (`dataflow/state-store/events.ts`) | `WebStateStore`, in IndexedDB, a record per segment |
| `DataflowOrchestrator` | e3-core `dataflow/orchestrator/interfaces.ts` | starts, polls, cancels and resumes a run | `LocalOrchestrator`, over the storage, state store and runner it is given | `LocalOrchestrator`, as it is: its host's owner is the tab's session |
| `TransferBackend` | e3-core `transfer/interfaces.ts` | uploads and downloads, an upload's commit (`datasetUploads` for datasets, `objectUploads` — an `ObjectUploadStore` — for unreferenced content-addressed delivery objects), and the jobs that outlast a request: import, export, deploy, gc, split calls; where a call of a named function runs, and what is heard of its end (`functionCalls`, a `FunctionCallDispatch`); and where manual composite-record loads drain their per-source FIFO queues (`recordLoads`, a `RecordLoadDispatch`) | `InMemoryTransferBackend`, the local server's; its calls run in its process (`InProcessFunctionCallDispatch`) and its manual loads drain in its process (`InProcessRecordLoadDispatch`) | `WebTransferBackend`: staging in OPFS (`WebObjectUploadStore`), each job's status a record in IndexedDB; its calls (`InProcessFunctionCallDispatch`) and manual loads (`InProcessRecordLoadDispatch`) run in the e3 worker |
| The route factories | e3-api-server `routes/`, `middleware/repository.ts` | every route, and the gate a request to a repository passes; who may run what through one-shot, and load through a function call's runner override (`OneShotAccess`); who may submit, read, or cancel manual composite-record loads (`LoadAccess`) | `createServer` mounts them over the local seams | `serveE3` mounts them in the e3 worker (`createWebApp`), with the host's `OneShotAccess` and `LoadAccess` |

**What only a backend knows is a method it implements**, never a check in
shared code. Whether an execution can still finish is
`TaskRunner.executionAlive` — which the execution cache's probe asks too,
through the liveness a driver is given (`ExecuteOptions.executionAlive`,
`SplitTaskDriver.executionAlive`), so a probe never judges a unit running on
another host by the processes of the host that probes, and gc's history prune
through the liveness its host gives it (`GcOptions.executionAlive`,
`GcStepOptions.executionAlive`) — and why it cannot,
when the host knows: it answers the host's own `StopReason`, which the probe
records on the execution as given; how a record is stored, which a shared
upgrade step reads to carry a record an earlier release wrote into the
current form, `RefStore.executionReadBytes`, and, for a dataflow run's state,
the backend's run-state store (`StorageBackend.runStates`), whose runs a step
reads and rewrites as stored (`ExecutionStateStore.readStored`); whether a lock's holder
is alive, `LockService.isHolderAlive`; what gc sweeps beside objects and
records, `RepoStore.gcSweepBackend`; a change to one backend's layout, a step
in `StorageBackend.upgrades`; how an upload's bytes are taken in,
`DatasetUploadStore.commit`; where a delivery's rows are walked and written
again, `TaskRunner.intake`, and the largest delivery it takes in whole,
`TaskRunner.wholeIntakeLimit`; what a program runs on whose author named no
runner, `TaskRunner.defaultRunner` (below); whether placing an object costs a download,
`ObjectStore.placement`; when what an execution appended to its log is
readable by every reader, `LogStore.flush`, which shared code awaits before it
records how an execution ended; what a caller may run through one-shot, or load
through a function call's runner override, the grant the one-shot and function
routes' `OneShotAccess` gives it, which e3-core's `oneShotExecute` and the
function handlers apply; whether an object was written or re-referenced
since a sweep noted it unreachable, which every write and `ObjectStore.touch`
— a batch of objects at a time — record, and `RepoStore.gcDeleteUnreachable`
deletes by: on a store that keeps versions, the version the note stood over
and any older, never one a write stored after the delete.

**gc beside running work holds nothing.** A backend whose runs last days
cannot hold a repository still for its gc, so gc given a retention window
(`repoGc`'s `retention`, `repoGcStep`) takes no lock. An object goes only once
it has stayed unreachable for the window, measured from the note of the first
sweep that saw it so (`RepoStore.gcNoteUnreachable`), and only by a delete
conditional on that note (`gcDeleteUnreachable`), which a write or a touch
clears. So shared code that roots an object it did not write — an import
skipping one the store holds, an adoption the memo answers, a restored
record's state, a split call's object argument — touches it first, with
everything it names (`touchReachable`): a level of the graph at a time, a batch
of objects per `touch`, which a store may settle as one request, or pay for each
object of. So a caller that replaces what a ref names with much the same, by a
write refused once the ref has moved, touches only what it adds: it names what
the ref holds (`held`), which the ref keeps until that write and the caller's
own roots keep from it, as a load of a few rows into a large record does. An
output the execution cache serves is one such object: its record kept it, and gc
may have pruned that since. A
store whose delete moves an object aside for a moment, as the local one's does, may answer
a read right after a touch that found the object with nothing, so what shared
code reads right after its touch it reads once more before it takes the object
for gone (`readTouched`). What an
execution still running reads is a root, as a success's output is
(`executionStatusRoots`), since a unit reads its inputs' segments as it goes.
The run goes in steps a host spreads over invocations: each returns the next
as an East value (`GcStepType`), and the `RepoStore` keeps what the history's
prune decided, and the mark, between them (`gcRunWrite`). A case the step type
gains is named to sort after every case before it, so a step an earlier
release kept still reads as itself. A host whose invocations have a time limit
bounds each prune step (`pruneMs`): the prune goes on in `trim` steps — what
the workspaces keep, a workspace a unit; the identities, listed once and
decided a batch a unit, each one's attempts read in one call
(`RefStore.executionListAttempts`); then their deletes, a batch a unit — and
decides every identity before it deletes any, so a unit a later batch's split
task names is never deleted. Given the runner's judgement (`executionAlive`),
it records an attempt recorded running that cannot finish interrupted, as the
probe does, and prunes it as any that ended; without one, it keeps every
attempt recorded running. The mark reads many objects at once (`concurrency`,
the width of the prune's batches too), and such a host bounds each mark step
(`markMs`): the
mark goes on in `marking` steps, each keeping a generation of the run's parts
of its own, so a step run again starts from what it started from. The sweep
leaves unnoted what was written after the run began, which a later run notes
if it is unreachable then, so a busy repository pays no note and clear for
each new object. The object scan (`gcScanObjects`) changes nothing, so a dry
run writes nothing, and a delete by gc holding the repository still
(`gcDeleteObjects`) takes each object's note with it.

**gc decides only on what it read.** Only an object's absence
(`ObjectNotFoundError`) says the object names nothing; a host that drives gc's
mark itself (`markReachable`) reads through `gcObjectReaders`, which keeps that
rule. An execution record that reads but does not decode is answered by
`RefStore.executionGet` with `ExecutionCorruptError`, and by
`RefStore.executionListAttempts`, which the history's prune reads, with no
status: the prune takes it for a record that keeps no output, and prunes it as
it does any other; any other failure stops the prune, and gc with it. The
ref-store suite pins both.

**A write that rests on a read says what it read, and a lock does not stand in
for that.** A host whose locks are leases can have a holder outlive its own: it
is frozen, or cannot renew, and another takes the workspace meanwhile. So a
write decided from what a ref held is refused once the ref has moved, whatever
lock its writer believes it holds. A dataset's ref is written and removed at the
revision it was read at (`DatasetRefStore.writeIf`, `remove`), and a workspace's
record over the bytes it was read as (`RefStore.workspaceWrite`, whose `held` is
null where none was there). A deploy decides from the record and the refs
together, so it reads the record, then the refs, then the record again, and
begins again where another deploy has finished in between. A ref whose
writer decided nothing from it, a task's output, is written with `write`. The
writer that is refused reads again, or stops and says so
(`WorkspaceConflictError`): a deploy stops, since what it decided no longer
holds. And a store never refuses a write by the write itself: one whose writes
are requests, and which sends one again when its answer is lost, answers it as
the one write it is, or fails with an error that is no conflict. The
dataset-ref-store and ref-store suites pin what the stores do, the last where
the setup can lose an answer (`BackendContext.loseAnswer`), and
`workspaceDeployTests` what a deploy does.

**A store refuses a name, a hash or an id that is not of its form.** A
repository's, a workspace's and a package's name and version, and a lock's,
are each one path segment; e3 writes an object's hash and an execution's task
and inputs hashes as SHA-256s in lowercase hex, and an execution's, a run's
and a gc run's id as UUIDv7s; and a client or a package being imported names
them all. Each store checks one before it reads or writes anything, with
e3-core's `checkName`, `checkHash` and `checkId`, which throw
`InvalidNameError` naming its kind; a batch naming one does nothing of the
rest. So a server answers `invalid_name` over any backend, and every store's
suite pins it, the run state store's too. The adoption memo's read and delete
take a key that is no SHA-256 for one that names no entry.

**A unit downloads what it reads.** Where placing an object is a download, a
stock runner's collections are staged without their segments, the unit says so
(its `fetch`), and a `SegmentFetcher` places each segment as the runner asks
for it — the runner protocol's segments on demand (`UnitType` in
`@elaraai/east`), which every stock runner speaks. It reads ahead of a runner
that asks for a manifest's segments in order, a window that doubles while the
asks stay in order, so a scan waits on a request per window rather than per
segment. A placement ahead of the runner that the store fails is left to the
runner's own ask, and a placement the runner asked for is tried again, a few
times, before the runner is told why, so a store that throttles a burst fails
no unit. An intake's piece of a delivery the store holds is staged as a blob
of its own, by ranged reads. Where placing is a link, both stage as they
always have: everything, by links.

A browser's units stage their inputs whole, though placing an object there is
a download. The runner protocol's `fetch` waits for a segment synchronously,
which a browser worker can do only on a `SharedArrayBuffer`, and a page has
one only when it is cross-origin isolated, which GitHub Pages cannot give. So
`WebTaskRunner` stages every file a unit names, its collections' segments
with them, read from the store before the unit runs, and its units say
`fetch: false`. A task over an input too large to stage whole splits it into
pieces (`e3.partition`), each piece's unit staging its piece; an intake's
piece is staged as a blob of its own, as above; and a delivery that cannot be
cut into pieces is refused above the runner's `wholeIntakeLimit` before any
unit runs, naming the fix.

**What a program runs on by default is the runner's to say.** A task and a
function whose author named no runner are stored saying so (`default`,
e3-types' `ProgramRunnerType`), so a package says nothing of where it will run.
Every `TaskRunner` states what it runs such a program on, `defaultRunner`: a
runtime by name and that runtime's standard library, each collection input
opened lazily. The local runner states `LOCAL_DEFAULT_RUNNER`, east-c with
`east-c-std`, and so does a backend whose containers or racks run
`LocalTaskRunner`'s code; e3-web's states `east-web` with
`@elaraai/east-web-std`; and a runner that wraps another says what that one
does. `default` stays in e3-core: whatever starts a program resolves it as it
starts it — `localRunnerOf` where a stock runner's command is spawned, or a
container's image chosen, and `unitLoadsOf` where units run in the page — and no
request's type holds it, so no caller can ask for one. A task's and a function's
details name what will run (`programRuntime`) beside what the author wrote, so
the routes that answer them are given the repository's runner. A record's
programs are not among these: they are pure, load no library, and name east-c.
`defaultRunnerTests` holds every runner to it, and the `functions` suite of
e3-api-tests every server.

**A loop runs on the driver every runner shares.** A task whose body is a
loop (`e3.for`, `e3.while`), and the task that collects a loop's steps, run on
e3-core's loop driver (`executeLoopTask`, `executeCollectTask`,
`execution/loop.ts`, through the portable entry), as a split task runs on the
engine. The driver reads and writes through the storage interfaces alone — a
step's record, the list of a loop's steps and the plan pointer that names it
are objects and refs every store already keeps — so a backend implements no
store method for it. What a backend's `TaskRunner` does is dispatch: where its
`execute` tells a split task (`isSplitTask`), it tells a loop (`isLoopTask`)
and a collect task (`isCollectTask`) first, and hands the driver three things
of its own. How one task of a step runs (`StepTaskExecutor`): its own
execution of a task, whole — cache probe, body, and the engine for a task
whose work is split — under the name, the loop's scope and the force the
driver gives. Who owns the loop's execution while its steps run, and whether
an execution recorded `running` can still finish (`LoopDriver`), as it gives a
split task's driver. And for a collect task, how one merge unit runs
(`UnitExecutor`, `SplitTaskDriver`), as for any split task. A loop and a
collect task run no program of their own, so a backend that sizes compute by
the task gives them none; a step's tasks are sized as any task. `LocalTaskRunner`
and e3-web's `WebTaskRunner` are the two that do so today. A backend's
orchestrator may say how far each loop of a run in flight is through its steps
(`ExecutionProgress.loops`, from the `step` reports its runner makes through
`onPartitionProgress`), which the poll serves; one that says nothing of them
answers a poll that names no loop. The driver's own behaviour is e3-core's
`execution/loop.spec.ts`; a runner's is e3-web's runner cases
(`runner-cases.ts`), and a server's the `loops` suite of e3-api-tests.

**A mutation's delta is applied by a runner, in its program's launch.** No host
applies one: e3-core plans the launch and stores what it left, and decodes no
row of either. So every `TaskRunner` implements `executeMutation`. It runs one
unit, the program and then a `patch` over what the program emitted, and shares
everything but the running: the portable entry's
`launchMutation` is what its launch is given and tells, `patchAfter` what
follows its program, `storeExecution` stores what the two leave, and
`applyInMemory`, given how the runner runs a unit, stages the patch and reads
the answer back for a runner whose units hold their files in memory, as e3-web's
`WebTaskRunner` does. The local runner does the same over files, in the one
process it spawns (`execution/staged-patch.ts`), and a backend whose container
runs `LocalTaskRunner` has it there. A patch that fails fails the execution,
naming the job and the collection. Only a program served from the execution cache, which
starts no launch, says `left` and why: e3-core then applies the delta the cache
holds by a launch of its own (`executeLaunch`, `record-launch.ts`), whose program
emits each change as it is, so a backend implements nothing for it. Where the
same process has applied that delta to the same collections, as when a function
is called again over the same drafts, there is no launch: it gives the answer
again, and re-references what that launch wrote (`touchReachable`). A backend
that carries a launch to another host carries what it is applied to
(`MutationTargets`) and its answer (`MutationWritten`). A launch there must be let
read, beside its program's closure, the collections the delta may change, whole,
since which segments its changes land in is known only once the program has
run, and the object of each index, which says how the launch changes the index.
What a host sends its containers is `@elaraai/e3-rack/launch`: `mutationClosure`
lists those objects, and the runner event's `mutation` mode carries the launch,
which a rack refuses by name. A runner's behaviour is e3-web's runner cases and
e3-core's `execution/mutation-launch.spec.ts`; a record's, the record oracle run
over the runner (`verify/record-oracle.ts`).

**A stored change to one collection is a task, whose output is its first input
changed.** What a load changes of a record's rows, of an index or of a summary
is applied by such a task for each collection (`executePatch`,
`record-launch.ts`): its output kind is `patch`, and its program emits the
operations, or, with a `fold`, the amounts to add to totals. It is an execution
as any other is. So whoever asks for it finds it by its task and its inputs, a
load carried on by another process too, and a backend finds, joins and records
it with nothing of its own. A `TaskRunner`'s `execute` does three things for it,
each shared:

- Its unit is the program and then a `patch` of the file it emitted, as a
  mutation's is, and by the same three (`patchAfter`, `applyInMemory`,
  `storeExecution`). A patch that changes nothing leaves the input itself as the
  output.
- An operation the collection does not take fails the execution with an exit
  code of 4 (`UNIT_REFUSED_EXIT_CODE`), which its record keeps. A load then
  writes its source anew. Any other end says nothing of the kind, so a host must
  not give that code to an execution it stopped, or whose runner it lost. It
  gives it by the outcome the unit's result holds (`unitExitCode`): an exit of 4
  with no such outcome recorded is an error.
- A host that looks for what an output names before it records a success asks
  `touchOutput`, given the task and its inputs. It passes over what the first
  input names, so a change of one row to a collection of a million looks for the
  few objects it wrote. It asks while the execution is recorded running, which
  keeps the input from gc.

`outputPatchTests` holds every runner to what it answers of one, and to what the
store says after, wherever its work ran; e3-rack runs it with every task on a
rack. `outputPatchStoreTests` holds a runner whose work goes through the store it
is given to what it reads and records there.

**What a poll reads lives in a store, never in a process.** A request may
reach any instance of a server, so a job's status is its `TransferBackend`
store's, and a run's state the `ExecutionStateStore`'s, not a map in the
process that started it.

**Work that lasts as long as a repository or a zip is large runs as a job.**
The transfer backend files it and dispatches it to the compute it chooses, and
the client polls; no route holds it in the request — nor a transfer init, which
adopts only what takes nothing in (`datasetAdoptKnown`) and leaves a
collection the store holds whole to the upload's commit. A split call, a
caller's program over a dataset's pieces, is such a job
(`SplitCallStore`, `handleProcessSplitCall`): its record holds hashes, never
values, so a store with small records keeps it, and whether a `platform_free`
caller may poll it (`platformFree`). So is its explain, a job that plans the
call's pieces (`explain`), since planning stores every piece. So is the
re-reference of what an `object` argument names, an earlier call's output of
thousands of segments, say: the launch checks only the argument's own object
and records which arguments are objects (`objects`), and the job re-references
the rest before it runs (`splitCallReference`). A split call is cancelled by
writing its job `cancelled`, and a `SplitCallStore` keeps an end: its
`updateStatus` records a status only while the job is `processing`, checking
and writing in one atomic step — at once in memory, in one records transaction
in e3-web, as a conditional write in e3-cloud — and says whether it did, so a
cancel never overwrites a result, nor a result a cancel. The job reads its
record as it runs, and stops its units once it finds it ended. A `first`
call's job (`first`, its limit) runs its `array` task's pieces itself, in
input order, as many at once as `ProcessSplitCallDeps.width` says — the local
server's budget's cores, e3-web's pool's width, e3-cloud's
`splitCalls.width` — and stops them once it has its first `limit` elements;
a remote runner whose unit cannot be stopped lets fewer than `width` pieces
past the end run on, and they stay cached.

**A call of a named function through a workspace outlives its request.** It
is a record in the store (`StorageBackend.calls`), filed by e3-core's
`functionCallStart` — the function as deployed then, its inputs and dataset
arguments pinned, each value argument stored as an object, all holding the
repository's running work — and run where the transfer backend's dispatch
runs calls (`TransferBackend.functionCalls`), by the job every backend shares,
`handleProcessFunctionCall`, which stores the value and records the end, the
first end standing. What a poll reads is the store's (`functionCallRead`,
`functionCallStatus`): a dispatch answers what it hears of a call it runs, and
a host whose runs are elsewhere answers nothing, so the routes read the store
for the rest. A request to cancel a call is a field of its record
(`FunctionCallStore.requestCancel`), which every run looks for in its record,
and which a dispatch whose runs are in its own process hears of at once
(`FunctionCallDispatch.cancel`). A call is kept for the lifetime its end gives
it, an hour for a success or a cancel and a week for any other end, and every
read leaves out a call past its `expiresAt`, so no job forgets it: a store
whose items expire on their own (a DynamoDB `ttl`) leaves the removal to them,
and the local, in-memory and in-page stores remove one as a read passes it and
as gc sweeps. A call still recorded running past its deadline and a grace is
recorded `lost` as it is read: its host stopped before it ended, whatever the
backend. A call's transitions are rules every store shares
(`storage/function-call-transitions.ts`, through the portable entry): its end,
the first standing (`callEnded`), a request to cancel it, asked once
(`callCancelAsked`), and the pin of a running call's inputs
(`callInputsPinned`), each applied by `applyCallTransition` in the store's own
atomic step — a lock over a file, a records transaction, a conditional write —
and when a call has expired (`callExpired`) and whether a list takes it
(`callListed`). A store implements only how it reads and writes. A store's
behaviour is `functionCallStoreTests`; a route's, the `calls` suite of
e3-api-tests.

**A call's drafts are laid by the job every backend shares.** A call may pass
drafts: unsaved edits of the records its function reads, each a mutation call
that is not committed. `functionCallStart` resolves the function in the
package the workspace names by its hash (`workspaceFunctionResolve`), checks
each draft and names everything laying them reads (`checkCallDrafts`), and
pins the function's inputs, all under the workspace's shared lock
(`withSharedWorkspaceLock`) as a Save runs, so a deploy cannot land between
the reads. The call's run (`functionCallRun`, in `handleProcessFunctionCall`)
lays them on the backend's `TaskRunner` and stages the function's run
(`layAndStage`, the one step a call of a local repository takes too): each
draft by a Save's first half (`recordLayDraft`), each drafted record's last
state stored, the function's inputs of those records read at it, and a dataset
argument naming one read as saved, at the state the drafts were laid over. No
commit is stored and no record is moved, so a backend runs no code of its own
for a draft, and implements three things. `FunctionCallStore.pinInputs`
replaces what a running call names as its inputs, once its drafts are laid:
the drafted states are named by nothing else, so the backend's gc keeps what a
kept call's inputs name from then on (`RepoStore.gcScanCallRoots`).
`FunctionCallStore.readStored` hands a repository upgrade step every call the
store holds, in whatever form the release that filed it wrote, as the step
that gave a kept call its drafts reads them (`function-call-drafts`). And the
workspace function routes require the host's rule on who may pass a draft
(`draftAccess`, beside `CallAccess`), as the one-shot routes require `access`,
so every host decides: a caller may pass one only where they may commit its
mutation, so a host whose mutate route holds a caller to some mutations gives
the same rule here. The local server and e3-web pass `allowEveryDraft`, their
mutate routes admitting every caller. A call through the package
(`callFunctionSync`) reads no workspace and keeps nothing to hold a drafted
state by, and answers a draft `invalid`; a call of a local repository (`functionCallUnkept`, which
`e3 call -w` makes) holds the repository's running work from its check to its
answer instead. A store's behaviour is `functionCallStoreTests`, and the
upgrade step's `repositoryRecordTests`; a route's, the `functionDrafts` suite
of e3-api-tests, which holds a drafted call to what a Save of the same edit
does.

**A manual composite-record load runs through a durable per-source FIFO queue.**
A manual delivery upload stages raw bytes through `TransferBackend.objectUpload`
(`ObjectUploadStore`, capped at `MAX_LOAD_BYTES` — 10 GiB — and deduplicated
before upload by `deliveryAdoptKnown`), committing an unreferenced content-addressed
object (a manifest for collections via `deliveryAdoptStored` / `objectAdoptFile`,
or the validated BEAST2 blob for scalars). Submitting a load (`recordLoadSubmit`)
validates the source and delivery type, roots the delivery via `touchReachable`,
and files a `queued` load in `StorageBackend.loads` (`RecordLoadStore`),
idempotent by the caller's UUIDv7 `id`, which is all the id is for. The store
gives each load its `place` as it takes it, above every other its workspace
keeps, in one atomic step (`loadPlaced`), and a source's loads run in the order
of their places: a caller's clock has no say in it. Workers drain a source via
`RecordLoadStore.claimNext`, `heartbeat`, `recordExecution`, `finish`, and
`requestCancel`, sharing the portable transition rules in
`storage/record-load-transitions.ts` (`planFifoClaim`, `loadHeartbeated`,
`loadExecutionRecorded`, `loadFinished`, `loadCancelRequested`, and `loadPage`,
which lists them): each active worker carries an owner token (`leaseOwner`) and
lease (`leaseUntil`, 60 s TTL), and a store refuses every write of a worker that
does not hold the load.

A load's commit and its job's end are two writes, so a store never says how a
load ended whose worker stopped: `claimNext` hands it to the next worker as
`left`, still `running`, and that worker ends it as the record says
(`recordLoadSettle`). A load that lands writes its id to the record's ref in the
one write that lands it (`$load.<source>.loadId`), so the ref says whether it
did. When it did not, the ref is written again as it is before the load is ended
`lost`: a commit reads the ref, checks the lease (`beforeCommit`) and writes the
ref only if no one has since, so one still on its way is refused, and its worker
finds it no longer holds the load. A worker whose own run throws settles its load
the same way, and one whose run ends any other way than landing asks the record
first (`recordLoadLanded`). `recordLoadQueueModel` proves the protocol, and
`manualLoadTests` holds each backend to it with a worker stopped at every write.

A stored load that does not decode fails every read of its workspace's queue
(`loadRead`), naming it: one passed over could be the one a worker holds, and
names a delivery GC would sweep. A dispatch retries an error of the queue, and
raises it to whoever waits on a load of it once a few tries in a row have failed.
A process that opens a repository goes on with what an earlier one left queued
(`RecordLoadDispatch.resume`, which the repository gate's `onOpened` calls), and
one that stops ends the load it runs and starts no other (`close`). The time a
commit is retried for counts from the first write that beats it, so what the
build took costs it none.

Sibling sources and solution mutations run concurrently; only the same
`(record, source)` queue serializes (locally under L4 lock
`${ws}~load~${record}~${source}`, strictly below L3 dataflow in the 4-level lock
hierarchy, with a workspace's places given under `${ws}~load` inside it).
`RepoStore.gcScanLoadRoots` (via `recordLoadRoots`)
yields every unexpired load's `deliveryHash`, `commitHash`, `stateHash`, and
`execution.taskHash` — while `pruneHistory` retains every unexpired load's
`execution` attempt — so GC never sweeps a queued or kept load's inputs, outputs,
or logs; `RepoStore.gcSweepBackend` removes expired jobs. The workspace
record-load routes (`createWorkspaceRecordLoadRoutes`) require a host's
`access: LoadAccess` (`allowEveryLoad` on single-tenant servers,
`loadAccessByRoles()` when `identify` is set — `read` for any identified caller,
`submit` and `cancel` for `admin`/`owner` by default, fail-closed without
identity) and derive the authoritative `actor` from the verified identity (or
`callerOf`) rather than trusting client-supplied fields. Another backend (such as
`e3-cloud`, tracking `elaraai/e3-cloud#280`) implements `RecordLoadStore`,
`RepoStore.gcScanLoadRoots`, `ObjectUploadStore`, `RecordLoadDispatch`, and
`LoadAccess`, and is pinned by `recordLoadStoreTests`, `manualLoadTests`,
`objectUploadStoreTests`, and e3-api-tests' `recordLoads` suite.

**A job over compute with a time limit hands over between calls.** Each job's
processor takes a signal its caller aborts at the deadline, and a call stopped
so leaves its job `processing` for the next: a deploy is served the steps that
finished from the execution cache; an import (`handleProcessImport`) reads a
zip from a `ZipSource` by ranges, writes its package ref last, and the next
call reads only the objects the store does not hold — a zip that does not read
is refused as `PackageInvalidError`, and a read the source fails is raised as
the source raised it, so a host that retries a round's transient failures
tells the two apart; an export (`handleProcessExport`) writes its zip to a
stream, such as a multipart upload, and stops with an `ExportStoppedError`
whose `PackageZipCheckpoint` — an East value, kept as beast2 — the next call
resumes from (`packageZipCheckpointWithin` finds where, from the bytes the
destination holds), and a workspace's export, whose resume is refused once the
workspace has changed, is held across its calls by the workspace lock its host
takes and passes it (`ProcessExportDeps.lock`), as a deploy's is
(`ProcessDeployDeps.lock`); an intake (`datasetAdoptObject`) takes a signal and progress, and the
next adopt takes in only the pieces the memo does not hold; a split call
(`handleProcessSplitCall`) is served the units that finished from the
execution cache, within what is left of its timeout, one budget counted from
its launch — a `first` call's next round plans its pieces again and finds the
ones that finished cached — so a host that runs it in rounds sets the one-shot routes'
`ceilings.timeoutMs` to the whole job's budget. An import and an export hold
the repository's running work (`withRunningWork`) through each call, as every
write that stores objects before a ref names them does, so gc holding the
repository still, and an upgrade, wait for the call; a checkpoint names the
release that wrote it, so an export whose calls straddle a new release starts
again.

**A route factory takes its seams as arguments.** Each is exported from
e3-api-server and given the storage, a repository's identifier from its name,
and, as it needs them, the transfer backend, each repository's runner, for
the dataflow routes each repository's orchestrator and state store
(`DataflowSeams`), and for the one-shot and function routes the host's
`OneShotAccess`, which gives each request's caller a grant — `any`,
`platform_free` or `none` — from the host's own auth: a one-shot runs by it,
and a function call's runner override is held to it, while a plain call runs
the function on its own runner for any caller. `createServer` is the local server's wiring: it builds the
local seams and mounts the factories. Another host mounts the same factories
with its own. An in-page host — e3-web's `serveE3`, whose e3 worker mounts
them over many repositories (`createWebApp`) — gives `OneShotAccess` as a
server does: `any` unless the app gives its own, a page being single-tenant
as a server without auth is. Given `identify`, which names each request's
caller where a server's auth would, it defaults to `oneShotAccessByRoles()`
(`any` for an `admin` or `owner`, `platform_free` for any other caller), and a
request to a repository whose caller `identify` does not name is answered
401, as the auth middleware answers one it cannot verify. A route answers for
the repository in its URL alone: a job,
upload or run of another repository is not found through it. The repository
gate holds no request: while a repository owes an upgrade that waits on work
running in it, it answers `503` with `Retry-After`, and lets that work's
dataflow cancel and poll through, so the work can always be stopped. A host
whose requests have a time limit, which a step may outlast, passes the gate
`applyUpgrades: false`: no request applies a step, the gate answers `503` until
the host's own job has applied them — a part per run of the job
(`repositoryUpgradeStep`), each taking a step up where the last stopped, by the
step's cursor, which the ref store keeps beside the repository record
(`RefStore.repositoryUpgradeRead`) — and tells the host each time through
`onUpgradePending`. An in-page request has no time limit, so e3-web's gate
applies the upgrades in the request.

## Where the local backend's code lives

The local backend is `storage/local/` and the local runner (`execution/`) in
e3-core, and the local server's wiring in e3-api-server (`server.ts`,
`local-dataflow.ts`). A module there holds how the local backend does a thing
— keeps a record in a file, sweeps its staging files, judges a pid alive —
never a step every backend takes. gc's driver, the repository open and its
upgrades, pruning a run history, the lock running work takes: each lives in a
shared module and reaches the backend through its interfaces, whichever
backend it was first written for.

e3-core's `seams.spec.ts` holds the line. It fails when a shared module
imports the local backend, uses the machine's filesystem, judges a process
alive where it runs, or probes the execution cache without the liveness it was
given. The modules that may are listed in it, each with why — a zip given as a
file on the machine that runs the job, a delivered file an adoption takes in —
and an exception no longer needed fails too, so the list only shrinks.

It holds the portable entry to more. `@elaraai/e3-core/portable`
(`portable.ts`) is e3's logic with nothing of the machine it runs on: every
module it reaches, through every import — type-only, dynamic, re-exported —
imports only another of them, `@elaraai/east` and `@elaraai/e3-types`, and
names neither `Buffer` nor `process`. A package's zip is read and written
there, by every backend: from a `ZipSource` read by ranges, and to a WHATWG
`WritableStream` (`zip.ts`). What needs the machine is a module of the root
entry beside it — a file read and written here, a zip given as one or written
to a Node stream among them (`package-files.ts`, `workspace-files.ts`,
`store-collection-file.ts`, `dataset-adopt-file.ts`, `delivery-intake-file.ts`,
`transfer/process-files.ts`), and the `LocalOrchestrator` whose host is this
process (`execution/local-orchestrator.ts`) — and the root entry exports its
form of such an operation where the portable one refuses a file or a Node
stream, or names no runner. `portable.spec.ts` runs a dataflow, and a package
zip's import and export, through the entry in a process that loads no Node
module.

The walk is `portable-graph.ts`'s, which e3-core's test entry exports, and
e3-api-server's portable entry (`@elaraai/e3-api-server/portable`) is held to it
too: every route factory, the handlers and the repository gate, whose modules
import only one another, East, e3's types, e3-core's portable entry and Hono.
Its root entry adds what needs Node: the local server's wiring (`server.ts`,
`local-dataflow.ts`), its byte endpoints (`routes/data.ts`), which stage
uploads and downloads as files — a host serves those URLs itself — and auth.
Its `portable.spec.ts` mounts an app from the entry alone.

## The in-page backend: e3-web

e3-web (`libs/e3/packages/e3-web`) is built on the portable entries alone,
and implements the seams that are its own. The entries a page bundles — the
root (`createWebE3`, the stores and the runner), `/worker` (`serveE3`, the
routes it mounts and the byte endpoints it serves) and `/units`
(`serveUnits`) — reach nothing of Node, of e3-core's or e3-api-server's root
entries, or of e3's SDK. Its `index.spec.ts` holds them to that: it bundles
each for a browser with esbuild, refuses an import of a root entry or of the
SDK, and fails a module of any package the bundles take in that names a
global of Node's free, or a bundle esbuild warns of. Its one module that
reads the machine's files, `NodeFiles`, is its `/node` entry, which a browser
bundle refuses.

**A tab's session owns what the tab runs.** The session is a Web Lock the tab
holds while it lives. Every execution the runner records, a split task's own
among them, names a `process` owner with pid 0 and the session's id as its
`bootId`, and every lock the storage takes is held by it.
`TaskRunner.executionAlive` and `LockService.isHolderAlive` judge such an
owner by asking Web Locks whether its session lives; a local e3 takes pid 0
for no process at all. So two tabs share an origin's repositories as two
processes share a directory. What a closed tab leaves:

- an execution it recorded `running` can no longer finish: the next run
  takes it as the local server takes one whose process died, and is served
  the units that finished from the execution cache;
- its locks are free;
- a job, or an upload's commit, it owned is never run again: the next tab's
  `WebTransferBackend.start` records it failed, "its tab closed before it
  finished", and removes what it staged, since the client that knew of it
  closed with the tab, and the repository may have changed since. What a tab
  that lives runs is left to it.

## Tests

**A store's behaviour is a contract suite.** The suites live in e3-core's
`src/contract/` and are exported from `@elaraai/e3-core/test`: one for each
store, one for the execution state store, and one for each mechanism built
over them — the repository open, gc, the execution cache's probe, the
workspace status, the dataflow loop. Three hold a `TaskRunner`: to what it runs a
program on by default (`defaultRunnerTests`), to a task whose output is its
first input changed (`outputPatchTests`), and to what it reads and records of one
in the store it is given (`outputPatchStoreTests`), which a runner that hands its
work to another machine does not run.
Each takes a setup that makes a fresh backend for one test and registers its
cleanup with `t.after`; most take a `BackendSetup`, which gives a backend and
a repository created in it. gc's suite holds a backend to gc beside running
work too: a write in flight survives it, an object unreachable for less than
the window survives it, what an execution still running reads survives it, a
delete that races a re-reference leaves the object, a prune spread over steps
decides every identity before it deletes any, and a mark spread over steps
reaches what one step does. A case that needs a record the store cannot
decode, or one in the form an earlier release wrote, asks the setup to leave
one in the bytes it gives (`BackendContext.damage`, a `BackendDamage`), and is
skipped by a setup that cannot; so a backend whose records can be left so
gives the hook, or the suite never holds it to answering such a record with
`ExecutionCorruptError`, nor to carrying an earlier release's records forward. e3-core runs every suite
over `LocalStorage` and `InMemoryStorage` (`stores.spec.ts` is the pattern),
and another backend runs them over its own by giving its own setup: e3-web
runs them over `WebStorage` and `WebStateStore` (its own `stores.spec.ts`),
in Node over its adapters in memory, and gives the `damage` hook.

- A behaviour every backend must have is a case in the suite, not in one
  implementation's spec. A case only one implementation needs — the file
  state store retrying a rename — stays in that implementation's spec.
- The in-memory backend is held to the contract as any other: a stub that
  does nothing where the contract says something happens fails the suite.
- A change to a store's behaviour changes its suite, so every backend that
  runs it hears of the change.

**A route's behaviour is e3-api-tests.** Its suites drive a server through the
client and assert what a client sees: the status, the decoded answer, the
error it names. The local server runs them in e3's integration tests
(`api-compliance.spec.ts`), e3-web in Node (`web-compliance.spec.ts`) and in
Chromium (its `e3-api.ts`, in parts), and e3-cloud against its own
deployment, each through its auth: as an admin, and as a reader whose token
the harness supplies (`TestConfig.getReaderToken`). Where
servers may differ in how they get there — where a short upload is caught,
say — a case accepts each.

A harness says what its server is where that changes what a client sees. One
whose server answers in the harness's own process — e3 in a page — gives the
`fetch` that reaches it (`TestConfig.fetch`), and every request of the suites
goes through it: the client's calls, the suites' own requests and e3's
platform functions. One whose server runs no commands says so
(`TestConfig.commands: false`). Every task the suites run is East, which every
server runs, but the dataflow suite's one command case: a custom task whose
command fails, which a server that runs commands records `failed`, exit code
1, and one that runs none records `error`, saying it runs no commands. Both
default to what a server does — the global `fetch`, and commands that run —
so a harness that gives neither is held to that. The suites that drive the e3
CLI (`cliTests`, `transferTests`) need a server the CLI reaches over HTTP,
which an in-page e3 does not serve; e3-web runs every other suite
(`apiTestSuites`).

## Adding or changing a seam

A mechanism another backend needs lands behind an interface a backend
implements, with its contract cases or e3-api-tests, in the change that adds
it. A PR that adds or changes a seam says what another backend must implement,
and which suites pin it.
