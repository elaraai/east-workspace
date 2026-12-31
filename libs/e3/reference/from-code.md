# Driving e3 from code

`@elaraai/e3-api-client` against a server, `@elaraai/e3-core` on a local repository, and `e3-api-server`. Part of the `e3` skill.

**`@elaraai/e3-api-client`** talks to a server over HTTP. Every call is
`(url, repo, …, options)`, `options` being
`{ token: string | null, retry?, verbose?, fetch? }` (`e3 auth token <server>`
prints a token); `fetch` is the `fetch` every request of the call goes
through, the global one unless given — an in-page e3's `e3.fetch` (below).
Dataset paths are `TreePath`s — an input definition's `.path`, for one. A
request a workspace's lock refuses throws `ApiError` `workspace_locked`,
naming the holder: its pid, boot id, command and when it took the lock.

| Area | Functions |
|---|---|
| Repositories | `repoList(url, opts)`, `repoCreate(url, name, opts)`, `repoRemove(url, name, opts)`, `repoStatus(url, repo, opts)`, `repoRecord` (its release and upgrades), `repoGc(url, repo, gcRequest, opts)` — a job it polls; `repoGcStart` and `repoGcStatus` apart |
| Packages | `packageList(url, repo, opts)`, `packageGet(url, repo, name, version, opts)`, `packageImport(url, repo, zipBytes, opts)`, `packageExport(url, repo, name, version, opts)` → zip bytes, `packageRemove` |
| Workspaces | `workspaceList`, `workspaceCreate(url, repo, ws, opts)`, `workspaceCopy(url, repo, from, to, opts)` → the target, made or replaced whole, `workspaceBundle(url, repo, ws, opts)` → the workspace as it is, as a bundle's bytes — its package, every dataset's ref, the executions its tasks' outputs come from, and every object those reach — and `workspaceBundleImport(url, repo, ws, bundle, opts)` → the workspace made from one under a name no workspace has, in another repository or another e3 (`workspace_exists`, `package_exists`, `bundle_invalid`), its tasks up to date with no run; a host mounts these routes where a bundle fits in a request: the local server, and e3-web, `workspaceGet`, `workspaceStatus(url, repo, ws, opts, { paths? })` — the whole workspace's, or the datasets named and the tasks producing them, `workspaceStatusSince(url, repo, ws, etag, opts, { paths? })` → `{ status, etag }`, or `null` while the status answered under `etag` is current (a poll sends the last answer's tag back; `null` asks in full), `workspaceLockStatus(url, repo, ws, opts)` → what holds the workspace and how far it says it has got (a deploy's files and records), or `null`, `workspaceRemove`, `workspaceDeploy(url, repo, ws, 'pkg@ver', opts, { schema?, inputs?, allowDropRecords?, plan?, onProgress? })` — a job it polls, whose progress while `deploying` is the deploy's own, answering what it did with each record, index and input, `workspaceExport(url, repo, ws, opts, { name?, version? })` → zip bytes. A poll's request takes `pollRequestOptions(opts)`: one attempt, its next poll being its retry |
| Datasets | `datasetGet(url, repo, ws, path, opts)` → `{ data, hash, size }` (a collection downloads as its segments), `datasetGetStream`, `datasetGetPage(…, window, opts)`, `datasetFindKey(…, query, opts)`, and several reads in one request (at most `DATASET_BATCH_MAX`, 10,000, each at one content hash, in a body of BEAST2 of e3-types' batch request type of at most 16 MiB on the wire and once inflated: a larger one is refused 413, `payload_too_large`): `datasetFindKeys(…, { queries, index?, hash? }, opts)` — key searches, `datasetGetRows(…, { keys, hash? }, opts)` — a Dict's rows by `.east` key, each with its position — or `datasetGetRows(…, { keysOf: { path, index, runs, hash }, hash? }, opts)`, by the keys the entries of some runs of another record's index name, which the server reads from the index so none is sent (a drawing's details for its window's cells), a stale `keysOf.hash` thrown as `RunsHashMismatchError` naming the record's content — and `datasetGetRuns(…, { runs, hash, index?, join? }, opts)` — the entries of several runs as one window, a rows or runs answer holding the first `count` the page budget reaches (by runs, of `runEntries`); and where a narrowing's rows sit in a record, from its index alone: `datasetPlace(…, { index, runs, offset?, limit?, hash }, opts)` → `{ segments, placed, runEntries, totalElements, hash }` — how many of the runs' entries each record segment holds (`{ segment, offset, count, rows }`), for the first `placed` of a window from `offset` (the next window from `offset + placed`), and `datasetWithin(…, { index, runs, keys, hash }, opts)` → `{ within, hash }` — whether each index entry key (`(ik=…, k=…)`) lies in one of the runs, `datasetSet(url, repo, ws, path, beast2Bytes, opts)`, `datasetSetStream(url, repo, ws, path, { size, hash, slice }, opts, { onCommitProgress? })` — a file of any size, the server's commit saying how far it has taken it in, `datasetList`, `datasetListAt`, `datasetListRecursive`, `datasetListWithStatus`, `datasetGetStatus` |
| Runs and tasks | `dataflowExecute(url, repo, ws, { force?, filter? }, opts, { pollInterval?, timeout? })` → the result (or `dataflowExecuteLaunch` and `dataflowExecutePoll`) — `force` is `true` or the names of the tasks to re-run, `filter` one task's exact name, `dataflowCancel` — with nothing running, `dataflow_error` ("No active execution for this workspace"), `dataflowGraph`, `dataflowBudget`, `taskList`, `taskGet`, `taskExecutionList(url, repo, ws, task, opts, { limit?, before? })` — a page of the task's runs, the latest first, each naming its `executionId`, the next page the runs `before` the last one's (100 a page unless `limit` says, 1,000 at most), `taskLogs(url, repo, ws, task, { stream?, offset?, limit?, execution? }, opts)` — a chunk of the log of the task's current execution, or of the one `execution` names (`{ inputsHash, executionId }`), the chunk naming its execution and whether it has `ended` |
| Functions | `functionList`, `functionDescribe`, `functionCall(url, repo, pkg, version, fn, { args, runner, limits, drafts }, opts)` — each argument `variant('value', beast2Bytes)`; within one request, keeping nothing, and reading no workspace, so its `drafts` are `[]` (one passed is `invalid`); the function runs on its own runner for any caller (`runner: none`); a runner the call names is never `custom`, and loads a platform package the function's does not only for an elevated caller; `workspaceFunctionList`, `…Describe`, `…Call(url, repo, ws, fn, request, opts, { signal?, onStarted?, startWaitMs? })` — where an argument may also be `variant('dataset', path)`, a dataset of the workspace pinned at its hash, which the result names (`inputs`, each `{ path, index, hash }`: `index` names the index of the record at `path` that an input read, `none` for a dataset itself, and every input of one record names the one hash it was pinned at), and the request's `drafts` unsaved edits laid over the records the function reads (below); `oneShotExecute` — a reader runs a platform-free one (stock runner, `platforms: []`, no platform call), and its result names the datasets it read (`inputs`), within one request, keeping nothing; `oneShotCall(url, repo, ws, request, opts, { signal?, onStarted?, startWaitMs? })` — the same, under the same rule, started as a kept call through the workspace (below), and run within one request on a server that keeps none (`oneShotStart` its start apart); `splitCall(url, repo, ws, { bodyIr, args, output, then, runner, limits }, opts, { onProgress?, signal? })` → `{ result, output, report }` — a program over a dataset's pieces, as a job it polls, under the same rule; `output` is `array`, `set`, `dict { merge }`, `fold { combine, zero }`, or `first { limit }` — an `array`'s first `limit` elements in input order, its pieces run in order and stopped once they hold them; `then`, the final function, takes the assembled output and then the arguments not partitioned, in order, and one of another arity is `invalid`, and how it ran: its pieces, the units it ran and the cache served, and its peak; a value over the call's result limit is `too_large`, naming its stored `output`, which `collectionOpen(url, repo, output, opts)` → `{ type, totalElements, page({ offset, limit }) }` reads a window at a time, fetching only the segments each window overlaps; aborting `signal` cancels the job, whose units the server stops (or `splitCallLaunch`, `splitCallStatus`, `splitCallCancel` — `cancelled`, or the status the job had already ended with — and `splitCallExplain`) |
| Calls through a workspace | A call through a workspace is the server's, and outlives the request that starts it: `workspaceFunctionCall` starts it, waits up to the server's window (20 s; `startWaitMs` less), and polls a call still running to its end, each poll held until it ends or a while passes, however long its timeout lets it run — the server's ceiling, ten minutes locally, unless its `limits` ask for less; aborting `signal` asks the server to stop it, and `onStarted(id)` is told the id of one that runs on; a server that keeps no calls is called through `workspaceFunctionCallSync`, the sync route, which a caller may name itself. Apart: `workspaceFunctionStart(…, opts, { waitMs? })` → `{ id, status }` (`?wait=0` answers `running` at once), `workspaceFunctionCallStatus(url, repo, ws, id, opts, { waitMs?, signal? })` → `running`, `completed` with the result, `cancelled` naming who asked, or `lost`, `workspaceFunctionCallCancel(url, repo, ws, id, opts)`. The server keeps each call for its lifetime, an hour for a success or a cancel and a week for any other end: `workspaceCallList(url, repo, ws, opts, { function?, state?, before?, limit? })` — a page of them, the latest first, its `next` the next page's `before` (`FUNCTION_CALLS_PAGE_DEFAULT` 50, `…_MAX` 200), and `workspaceCallGet(url, repo, ws, id, opts)` — one whole: its function and package (`none` for a one-shot), its arguments (values by the objects they were stored as, datasets by the hashes they were pinned at), its drafts (each `{ record, mutation, args }`: the mutation's arguments by the object they were stored as, `none` for a mutation that takes none; the commit each drafted record stood at is its result's `drafts`), the inputs it read (a drafted record's, and an index of it, at the drafted state, once its drafts are laid), its limits, its value's object, its log tails and when it is forgotten (`expiresAt`); `objectGet` reads a value by its hash. A one-shot started as a call (`oneShotCall`) is kept, polled, cancelled and listed as a function's call is, its program the caller's, under its one-shot grant. A workspace keeps no call that another made: `internal`, "keeps no call". **Drafts**: a function's call may pass `drafts`, unsaved edits of records the function lists (its signature's `drafts`), each `{ record, mutation, args }` — a mutation call's beast2 arguments, as `workspaceRecordMutate` takes them — and `[]` for none. The server lays them in the order given, each by the mutation's own program over the state the one before it left, and the function reads each drafted record, and its indexes, at the state that leaves, and a dataset argument naming one as saved, at the state the drafts were laid over; nothing is saved — the record and what reads it stay as they were for every reader — while the call keeps its drafts, for whoever may read it, and each draft's mutation runs as a Save's does, an execution recorded and cached. The result's `inputs` name the drafted state's hash for such a record, and its `drafts` (`{ record, commit }`) the commit each stood at, so a caller that holds another commit knows its edits were laid over newer saves. A draft found wrong — a record the function does not list, an unknown mutation, arguments of the wrong number or type — is an `invalid` result naming the draft, and nothing runs; one whose mutation fails or outlasts the call's time ends the call `failed` or `timed_out` before the function runs, the result's `draftEnd` naming it, which `functionDraftEnded(result)` reads as `{ record, mutation, place, of, how }` (`place` and `of` Integers, `how` `.failed` or `.timed_out`), or `null`, and the first line of `stderr` saying so for people (`draft jobs.patch (2 of 3) failed`); a call whose timeout ends once its drafts are all laid ends `timed_out`, its `draftEnd` saying they were laid, which `functionDraftsOutlasted(result)` reads, its first line `drafts laid (3 of 3), and the call's timeout ended before its function ran`. Read the end from `draftEnd` through these, never from the line, which a function's own stderr may begin the same way. One that no longer fits the record, which changed under the edit, is the outcome `conflict` (`{ record, mutation, place, of, message }`, the draft named by its place among the call's), the kept call's state `conflict`. A draft is passed only where its mutation may be committed: one the server refuses throws `ApiError` `permission_denied`, its `path` `draft <record>.<mutation>`, and nothing is started |
| Records | `workspaceRecordDescribe` (includes each composite source's `deliveryType` and `feed`), `workspaceRecordMutate(url, repo, ws, record, mutation, { args, actor, limits }, opts, idempotencyKey?)`, `workspaceRecordHistory(url, repo, ws, record, limit, opts, from?)`, `workspaceRecordCompact`, and manual composite-record loads: `recordLoadUpload(url, repo, ws, record, source, beast2Bytes, opts)` / `recordLoadUploadStream(…, { size, hash, slice }, opts)` (validates `deliveryType`, caps at `MAX_LOAD_BYTES`, deduplicates known deliveries), `workspaceRecordLoad(url, repo, ws, record, source, req, opts)` (submits and polls to terminal state), `workspaceRecordLoadStart`, `workspaceRecordLoadStatus`, `workspaceRecordLoadGet`, `workspaceRecordLoadList`, `workspaceRecordLoadCancel` |
| From East | `Platform` and the `platform_*` functions (`platform_dataset_get`, `platform_dataflow_execute`, …): the same calls as platform functions, for an East program that drives a server |

**`@elaraai/e3-core`** does the same on a local repository, given a storage
backend (`new LocalStorage()`) and the repository's path; work that runs East
takes a runner, `new LocalTaskRunner(repo)`.

| Area | Functions |
|---|---|
| Repositories | `repoInit(path)`, `repoFind(startPath?)`, `repositoryOpen(storage, repo)` (checks the repository and applies the upgrades it owes), `repositoryUpgradeStep(storage, repo, { budgetMs, waitMs? })` → `{ owed }` — a host's job applies them so, a part per run under its time limit, each part taking a step up where the last stopped, `repoGc(storage, repo, { dryRun?, minAge?, keepRuns?, keepDays?, retention?, executionAlive? })` — holding the repository still, or, with `retention: { windowMs }`, beside running work: an object goes once unreachable for the window and not written or re-referenced since; given a runner's `executionAlive`, an attempt recorded running that cannot finish is recorded interrupted and pruned; `repoGcStep(storage, repo, step, { windowMs, pruneMs?, markMs?, concurrency?, executionAlive?, … })` runs that one step at a time, each returning the next (`GcStepType`), `pruneMs` and `markMs` bounding a prune step and a mark step for a host with a time limit |
| Packages | `packageImport(storage, repo, zipPath)`, `packageExport(storage, repo, name, version, zipPath)`, `packageList`, `packageRemove` |
| Workspaces | `workspaceCreate(storage, repo, ws)`, `workspaceCopy(storage, repo, from, to)`, `workspaceBundleExport(storage, repo, ws, writable, { have? })` — the workspace as a bundle to a WHATWG stream, leaving out the objects `have` says the receiving repository holds — and `workspaceBundleImport(storage, repo, ws, source)` — the workspace made from a bundle (a stream or chunks) under a name no workspace has, its objects stored as they come and its refs and record written once the repository holds everything they name, `workspaceDeploy(storage, repo, ws, pkgName, pkgVersion, options?)` (`runner`: its migrations, index builds and intake units; `schema` and `inputs`: its policies — `inputs` defaults to `keep-edited`, which keeps an input someone set while its type is the package's, and `reset` gives it the package's value; `onRecordPlan`, `onRecordIndex`, `onInputPlan`: what it decided; `onOutputsKept`: the task outputs it kept, each one the execution cache serves, how many tasks it left for the next run and why it stopped short — a deploy keeps them whether or not this is given, in at most 30 s; `keepSignal`: aborted when the caller's time is nearly up, it stops that keep early and nothing else; `sourceConcurrency`: the `file` sources taken in at once; `onSourceProgress`, `onDeployProgress`: how far it has got), `workspaceExport(storage, repo, ws, zipPath, name?, version?)`, `workspaceStatus(storage, runner, repo, ws)`, `workspaceStatusRevision(storage, repo, ws)` — a token that moves whenever the status might, which the API's `ETag` names, `workspaceLockStatus(storage, repo, ws)`, `workspaceListStates(storage, repo)` — every workspace with its state in one read of the store, `workspaceRemove(storage, repo, ws, { sweep? })` — the record and what a store removes at once go in one call, and the rest is swept in bounded batches unless `sweep: false` leaves them to `workspaceSweep(storage, repo, cursor?)`, which a host with a time limit runs from a job |
| Datasets | `workspaceGetDataset(storage, repo, ws, treePath)`, `workspaceSetDataset(storage, repo, ws, treePath, value, type)`, `datasetAdoptFile(storage, repo, ws, treePath, file, { runner, onProgress? })` → `{ hash, size, segments, rows, taken, runners? }`, `taken` being `known`, `carried` or `taken` (by the `runners` named); `deliveryAdoptStored(storage, repo, ws, { address, type }, sha256, { runner?, onProgress?, signal? })` — a delivery the store holds taken in as a stored value of the type, naming no dataset, for a record's first state |
| Runs | `dataflowExecute(storage, repo, ws, options?)`; `LocalOrchestrator` to start, poll and cancel a run |
| Records | `recordMutate(storage, runner, repo, ws, record, mutation, args, { actor, idempotencyKey?, sender? })`, `recordSenders(storage, repo, ws, record)` → the last request the record took from each program that gives its name (`sender`, below), `recordLoad(storage, runner, repo, ws, record, source, deliveryHash, { actor, force?, verbose? })`, `recordLoadSubmit(storage, repo, ws, record, source, deliveryHash, { actor, id?, force?, verbose? })`, `InProcessRecordLoadDispatch`, `verifyRecord(storage, repo, ws, record, { tier?, historyLimit? })`, `recordHistory`, `recordDescribe`, `recordCompact`, `recordReindex`; `recordSystemCommit(storage, runner, repo, ws, record, { name, target, actor, args? })` — `$rollback` to a commit, `$restore` of a state at the record's migrations, and `$init` on a record declared with no initial value: its first state, from a stored value, with the whole chain applied |

`@elaraai/e3-core/test` exports the contract suites another storage backend runs
over itself.

**`e3-api-server`** serves repositories: `--repos <dir>` (each subdirectory a
repository) or `--repo <path>` (one, served as `default`), `-p`/`--port` (3000),
`-H`/`--host` (localhost), `--cors`, `-j`/`--memory` (the server's budget, for
every run and call it serves and every upload it takes in), the call limits —
`--call-deadline` (a one-shot or sync function call's, 120s), `--job-timeout`
(a split call's job, or a kept call, 10m), `--max-result` (1M, held in the server's memory while
it is answered) and `--max-log` (256K) — `--kept-segments` (64M: the walked segments its dataset
reads keep between requests, about that much memory; one that holds a view's segments walks none of
them when the view is read again) — and auth: an external JWT issuer's tokens, with
`--auth-key`, `--auth-issuer` and `--auth-audience` given together (one or two of them refuse
to start), or `--oidc`, a development login for `e3 auth login` that approves any device code
(`--token-expiry`, `--refresh-token-expiry`): local use and CI, and on a `--host` other than
loopback only with `--oidc-allow-network`. Bound to loopback, the server answers only a loopback
`Host`, or a name a proxy in front of it forwards, given with `--allowed-host`. In code,
`createServer({ reposDir | singleRepoPath, port, host, calls?, keptSegmentsBytes?, … })` starts
one, and its route factories mount on another host.

## A program that sends a record one request after another

A mutation sent with a key (`idempotencyKey`) is applied once: sent again, it is
answered with the commit it landed as. The record remembers the last sixteen
requests with a key, whoever sent them, and one it has forgotten is applied
again. That is enough for who sends again at once. A program that may send its
last request again hours later, as a file feed does that was stopped before it
wrote a file down, gives its name too, and the commit of its own request that
this one follows (`sender`, in `@elaraai/e3-core`). The record keeps the last
request it took from each name, and takes only the one that follows it, whatever
others wrote since:

```ts
// `done` is the program's own list of the files that it has given: `add` puts one in, beside whatever others put in, and `has` looks at it as it stands
for (const file of files) {                              // one after another
  const last = (await recordSenders(storage, repo, ws, 'stock')).get('stock-feed');
  if (last !== undefined) await done.add(last.key);      // it was taken, whether or not it was written down
  if (await done.has(file.hash)) continue;               // asked once the record has been
  const said = await recordMutate(storage, runner, repo, ws, 'stock', 'receive', file.args,
    { actor, idempotencyKey: file.hash, sender: { name: 'stock-feed', after: last?.commit ?? null } });
  if (said.kind !== 'committed') { refused(file, said); continue; }
  await done.add(file.hash);
}
```

A request that does not follow the last throws `RecordSenderError`, which names
the last one's commit and key, and nothing of that sending is applied.

- **For each file, in this order: ask the record, write down its last request,
  ask the list, send.** What the record names as the last was taken, so it is
  written down before anything else is sent, and only the last can be missing
  from the list. The answer to a request does not say that it is the last:
  another run may have sent it, and more since.
- **The list is written an entry at a time.** One that is read at the start and
  written whole afterwards loses what another run put in, and two such runs at
  once give a file twice.
- The files may come in any order, and one that is refused holds up no other.
  Files that the list held beforehand are best left out at once, since it only
  grows: the record is asked for each that is left.
- Two runs at once are safe. One of them may be told that its request does not
  follow, and ends; the next run goes on. So it is where a send throws.
- **One name has one list.** Two programs, or two hosts with a list each, take a
  name each.
- A program that has sent by its keys alone may take a name at any time. What it
  had landed and not written down is found among the sixteen, as before, and not
  beyond them. The same holds for a program whose list was lost.
- **A name stays in the record's ref until the record is begun anew**, reset, or
  dropped and declared again, and every status reads the ref. Names are meant
  for the feeds of a record, a few or some tens. A program that takes a new name
  for each run makes the ref grow, until a store that bounds its size takes no
  Save of the record any more.

**A mutation of your own can ask it by itself**, over HTTP too, where there is no
`sender`. The record keeps, for each program, the key of the last request it
took; a request says which key it follows; and the mutation fails where that is
not the last:

```ts
const StockType = StructType({ total: IntegerType, last: DictType(StringType, StringType) });
const stock = e3.record('stock', StockType, {
  initial: { total: 0n, last: new Map() },
  mutations: (mutation) => ({
    // `after` is the key of the program's request that this one follows, '' for its first
    receive: mutation.reduce(East.function([StockType, StringType, StringType, StringType, IntegerType], StockType,
      ($, held, program, after, key, qty) => {
        $.if(held.last.get(program, () => '').notEqual(after), ($) => {
          $.error(East.str`${key} does not follow the last request of ${program}`);
        });
        const last = $.let(held.last.copy());
        $(last.insertOrUpdate(program, key));
        return { total: held.total.add(qty), last };
      })),
  }),
});
```

- It has to fail. One that does nothing is answered `committed`, and the program
  writes down a file that was never taken.
- The program reads its last key out of the record's state, and sends its key as
  the `idempotencyKey` too, so that a request sent again at once is answered
  with its commit. One that does not follow is answered `failed`, as a fault of
  the mutation itself is.
- A `mutation.patch()` has no body to ask in. Its patch adds a row for the
  request's id instead: the row stays, one for each request, and a request sent
  again is answered `conflict`.
- After a rollback the last request is rolled back with the rows, so one sent
  again is applied again. After a deploy that begins the record anew, a request
  that was on its way before can fit again, and be applied twice. Neither is so
  with `sender`.
