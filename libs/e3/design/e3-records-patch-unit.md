# Records: a `patch` unit on every runner

Design for [#1990](https://github.com/elaraai/east-workspace/issues/1990): a
record's mutation applied by the runners, through a streaming Patch primitive
and a `patch` unit of the runner protocol.

**Nothing here is on main.** This is part 0 of the issue. It settles the
issue's five open design points, so that parts 1 to 4 build to one design.
Parts 1 to 3 have been built on branches of their own, and
[where part 3 departs from this](#where-the-build-departs-from-this) is listed. The
documents that describe e3 as built are rewritten in the pull requests that
make them true ([Documents that change with the code](#documents-that-change-with-the-code)),
and once the last part has landed this document is cut down to the decisions
and their reasons.

The terms are those of [`e3-data-architecture.md`](./e3-data-architecture.md)
(§3.4 the collection layer, §3.5 the runner protocol, §3.6 the store's door)
and of [`e3-records-storage.md`](./e3-records-storage.md). Every statement
about today's code was read from the source at v1.0.137.

## Goals and non-goals

A mutation's program runs on a runner and emits a delta. The delta is then
applied by e3-core, in TypeScript, in the process that serves the write
(`applyDelta`, `record-apply.ts`): it reads the delta back from the store,
reads each target segment an op lands in, decodes it whole, changes it,
encodes it again and stores it. That work runs on the request's own thread.
The issue has the measurements.

The runners already hold everything the apply needs but one primitive: they
read manifests a segment at a time, write the canonical form, and run IR.

- **Kept:** the stored form, byte for byte. A record written by the unit is
  the record today's apply writes, so no repository upgrade step ships.
- **Kept:** one commit a mutation, written before the ref's swap; conflicts
  and retries; every index exact at every commit; every message, word for
  word.
- **Kept:** a record's semantics in e3-core (`record-apply.ts`): the leading
  refusals, which target an op goes to, a composite record's sources and its
  primary's splice, a summary's `merged`, and the three classes of error.
- **Kept:** TypeScript as a production path: a write that runs no program,
  the browser, and east-node standing in for an east-c that cannot run.
- **To build:** a Patch primitive in `east` (TypeScript) and in east-c; Recut
  in east-c; a `patch` unit on east-node, east-c and east-py, in one change
  with shared fixtures; a rule at the store's door for an output that carries
  segments of its base; a launch that runs a mutation's program and its apply
  together.
- **Not built:** a patch of an `Array` target; routing inside the unit; a
  record's program on a rack; a version handshake for the unit protocol. Each
  is stated below with its reason.

## Today, and after

```mermaid
sequenceDiagram
  participant M as recordMutate (e3-core)
  participant R as Runner (east-c)
  participant S as Store
  Note over M,S: today
  M->>R: run unit: the program over the primary
  R-->>M: delta (manifest directory)
  M->>S: store the delta
  M->>S: read the delta back
  M->>S: read each target segment an op lands in
  Note over M: decode, apply, encode, re-cut (TypeScript)
  M->>S: store the changed segments and manifests
  M->>S: commit, then the ref's swap
```

```mermaid
sequenceDiagram
  participant M as recordMutate (e3-core)
  participant L as The launch (e3-core beside the runner)
  participant R as Runner (east-c)
  participant S as Store
  Note over M,S: after
  M->>L: the program, its inputs, the record's targets
  L->>R: run unit: the program over the primary
  R-->>L: delta, on the launch's disk
  Note over L: leading refusals, routing: an ops file a target
  L->>R: patch unit: a job a target
  R-->>L: a manifest a job, and only the segments it wrote
  L->>S: store the delta, the written segments, the manifests
  L-->>M: each target's new manifest, or the refusal
  M->>S: commit, then the ref's swap
```

The second unit is spawned where a run's output merge is spawned today
(`taskExecuteBody`, `LocalTaskRunner.ts`): in the same attempt, under the same
grant of the budget and the same cgroup, in the same scratch directory.

## The Patch primitive

`Patch(base, ops)` writes the collection that `applyFor` gives for the base's
value and the ops, as the Writer writes that value: the same segments, the
same manifest. That equality is its definition, and every test asserts it
(the issue's A1).

**What it takes.** A base: a `Set` or a `Dict` as its manifest and a way to
read each segment. Ops: a `Dict` over the base's keys, in key order, whose
values are one key's operation. For a `Dict<K, V>` base that is
`Variant{delete: V, insert: V, update: PatchType(V)}`, and for a `Set<K>`
base `Variant{delete: Null, insert: Null}`: East's own types
(`dictPatchOpsType`, `setPatchOpsType` in `patch/type_of_patch.ts`), which
are what one target's run of a mutation delta already holds. Ops of another
type than the base's are refused before any segment is read.

**What it reads.** An op with key `k` lands in the base segment whose fence
is the greatest at or below `k`, and in the first segment when `k` is below
every fence. The primitive reads:

1. each segment an op lands in, once, in order; and
2. a segment beside one of those, where the cut rule must look inside it to
   decide a seam, as Re-cutting specifies (`v5/SPEC.md`): the segment before,
   for its logical size, when the key that follows it is no longer the key
   that followed it in the base; and the segments after, until the result
   starts a segment where the base starts one.

Every other segment is carried into the result by reference: its manifest
entry is copied and the segment is never opened, and so never asked for. A
manifest entry holds a segment's fence, count and size on disk, but not its
logical size, which is why the segment before a seam is sometimes read
(`manifestRefs` in `store-collection.ts` gives Recut none today, for the same
reason).

The issue says a segment no op lands in is carried unread. Rule 2 is the
exception, it is Recut's own, and it is at most a segment or two each side of
an edited region. The set of segments a job reads is part of the contract:
every runner reads the same set, and the fixtures hold each to it.

**How a segment is changed.** Within a segment an op lands in, the elements
and the ops are walked together in key order. An element no op names passes
to the writer as its encoded bytes: only its key is decoded, to compare it.
An element an op names is decoded, the op is applied, and the result is
encoded. No sorted map of the segment is built.

**How the result is cut.** The elements of the edited regions and the runs of
carried segments go through Recut, in order. Recut exists in TypeScript
(`v5/recut.ts`); east-c gains it, pinned as TypeScript's is (the issue's B2).

**Conflicts.** For a `Set` and a `Dict`, `applyFor` walks the ops in key
order and raises the first conflict it meets (`patch/apply.ts`). The
primitive walks in the same order, so it raises the same conflict, with the
same message: for example `Cannot insert key K - key already exists with
value V`, with `K` and `V` in East's text form. A conflict inside an
`update`'s nested patch is the value-level apply's, which east-c already has
with TypeScript's wording (`builtins/patch.c`).

**The fold.** A job may name a fold in place of patch operations: IR of a
function `(key: K, held: Option<V>, change: A) -> Option<V>`. Its ops are
then a `Dict<K, A>`, every op is given to the fold with the value the base
holds under that key, and what the fold returns is the value after: `none`
leaves the key absent. An error the fold raises refuses the job, with the
error's message.

**Memory.** One base segment and one segment of the ops at a time, the open
output segment, and what Recut holds at a seam. Nothing grows with the base
or with the ops.

**Bad input** is refused, never applied: ops out of key order or naming a key
twice, a base cut under another rule or header, a segment that is not what
its manifest entry says. The issue's A9 lists them.

In TypeScript the primitive sits beside `recutBeast2For` and takes what it
takes: segment references with a way to read each, and a sink for written
and carried segments. It reads through whatever its caller gives it, so the
same function serves east-node's unit over files, a browser's unit over
memory, and e3-core's own process over the store.

## The `patch` unit

```ts
// UnitWorkType gains a case
patch: StructType({
  jobs: ArrayType(StructType({
    /** The collection to change: a Set's or a Dict's manifest directory. */
    base: StringType,
    /** The operations, a Dict over the base's keys in key order: a blob or
     *  a manifest directory. */
    ops: StringType,
    /** An IR file of a `(K, Option<V>, A) -> Option<V>` function the ops are
     *  folded with, in place of patch operations. */
    fold: OptionType(StringType),
    /** Where the job writes the result's manifest directory. */
    output: StringType,
  })),
}),

// UnitOutcomeType gains a case
/** A job refused its ops: an op `applyFor` refuses, or an error its fold
 *  raised. `job` is its place in the unit's jobs. `locations` are the
 *  fold's, and empty when no East code was running. */
conflict: StructType({ job: IntegerType, message: StringType, locations: ArrayType(LocationType) }),
```

- **Jobs are independent.** Each has its own base and its own output. A
  runner runs at most `threads` at once. The bytes a job writes do not depend
  on `threads` or on the other jobs.
- **A job's output is sparse.** It is a manifest directory holding the new
  manifest and only the segments the job wrote. An entry the job carried
  names a segment of its base, which is not in the directory.
- **With `fetch`,** a job asks for every base segment its ops land in before
  it reads any of them, by creating each `<segment file>.want`. It walks the
  ops' keys against the base's fences to find them; the ops are files the
  host staged whole. A seam's segment (rule 2 above) is asked for as the
  re-cut reaches it. A segment the job never reads is never asked for.
- **The outcome is one.** `ok` when every job wrote its output. `conflict`
  when a job refused its ops: the unit reports the first such job in the
  order of `jobs`, and within it the first op in key order, whatever the
  threads did. A runner may stop the jobs after that one, never one before
  it. `failed` for everything else, as now. A unit that does not end `ok`
  leaves no manifest for any job.
- **The exit status** is 0 for `ok` and 1 for `conflict` and `failed`.
  Anything else, or no result, is a crash, as now.
- **`platforms` is empty.** A patch calls no platform function, and a fold
  that calls one is refused.
- **Every runner.** east-node through `executeUnit` (`runner_exec.ts`), which
  a browser and the simulator also call; east-c natively; east-py through
  east-c's binding, as it merges and takes in today.

The issue wrote the outcome as `conflict { message }`. It gains `job` because
a unit's jobs are anonymous and e3-core prefixes the target's name to the
message, as `DeltaConflictError` carries it today. It gains `locations`, and
covers a fold's error, because e3-core has to tell a refusal the data made
from a failure of the unit, and has to know which job made it. The
alternatives were to recognise a fold's error among `failed` outcomes by its
text, which is how east-c tells a conflict from any other error today and is
exactly what a typed outcome is for, or to add a job to `failed`, which
changes that case for every unit to carry something only a patch has.

The order of refusals is today's. `applyDeltaEntries` writes the targets in
the delta's order and raises the first target's failure in that order, so
with the jobs in the delta's order of targets, the first job and its first
op are the same refusal.

## The store's door

A stock runner's manifest directory is stored by `directoryPiece`
(`store-collection-file.ts`), which adopts every entry's segment file. A
patch job's output has no file for an entry it carried, so the door gains one
rule: storing a patch job's output is given the base's manifest, and an entry
whose segment file is absent must be an entry of that manifest. It is then
carried by reference, with no read and no write. An absent file that is not
the base's is refused, naming the segment. The check is over two manifests
already in memory.

Nothing else at the door changes. The output goes through `storeCollection`
as one piece of consecutive segments, so every entry is carried and no
segment is read, exactly as a run's output is stored today. As today, the
door takes a stock runner's cut as the Writer's: what holds a runner to the
canonical cut is the corpus, which compares bytes.

`v5/SPEC.md` says a canonical writer writes each segment before the manifest,
so that a manifest never names an object not yet written. A patch's output
keeps the property that matters, that a store never holds a manifest naming
an object it lacks, because every carried segment is in the store already,
named by the base. The spec gains the sentence with the code.

## The open points, settled

### 1. Which target an op goes to

**Routing stays in e3-core, in TypeScript, inside the launch. The unit is
given one plain ops file a job and never sees a delta.**

After the program's unit, the launch's e3-core reads the delta from its own
disk, in order. It checks the leading refusals (`$external` before
`$conflict`, as `checkLeadingRefusals` does), then writes each target's run
as a `Dict<K, Op>` file: for a plain record the run with its case removed;
for a composite record divided again by source, an entry index's interleaved
ops sent each to its source, a summary's key rewritten from `{ik, k: name}`
to `{ik, k: null}`, and the net across sources written for `merged`. This is
today's `applyDeltaEntries` and `applyCompositeDeltaEntries` with the write
of each target replaced by an ops file. A delta that opens with a refusal
launches no patch unit.

Reasons. Every rule here is a record's, not a collection's, and the issue
keeps them in `record-apply.ts`. The work is on the delta, which is the size
of the change and not of the record. And the delta is no longer stored and
read back first: it is on the launch's disk.

The cost is not measured. By the issue's estimate (TypeScript decodes and
encodes some 270,000 rows a second on a desktop) it is about 10 ms for a
300-row Save and seconds for a Save of 100,000 rows. Part 4 measures it at
the scale tiers. If it shows there, a plain record's routing can move into
the unit as a selection of one case of the ops' key, since each target's run
is contiguous; a composite record's needs a function. Neither is designed
here, and neither is built without that measurement.

### 2. Where the fold's IR comes from

**e3-core builds it when it stages the unit. It is not carried by the
index's object, so no package changes.**

e3-core already builds a program of its own from an index's key type at run
time: `buildSummaryMergeTask` (`record-composite.ts`) makes an
`East.function` from `fromEastTypeValue(indexObj.keyType)` and stores its IR.
The fold is built the same way and written into the unit's directory as a
file. The same e3-core that builds it launches the runner that reads it, so
there is one definition of adding to a total: compiled in the process for a
write that runs no program, and given as IR to a runner.

The fold for a summary is today's `addToTotals`. It adds the change to the
totals held, `none` when the key is new; refuses, in today's words, a total
of fewer than no rows, of less than no time, past the largest Integer, or of
time with no row; and returns `none` when the count comes to zero. Two
details keep the words exact:

- East's Integer addition wraps, so the fold tests for overflow before it
  adds, as the SDK's `addTotals` does (`record-series.ts`).
- Today's refusal prints the total it would have been, which may be past the
  largest Integer, because TypeScript sums in bigint. The fold prints the
  same digits from the two halves of the sum. Each refusal's text is pinned
  against `addToTotals` while both exist.

e3-core adds the target's name in front of the message, as it does for a
conflict, so the fold depends on the summary's key type alone.

Rejected: an `applyIr` beside `mergeIr` in the index's object, the issue's
first candidate. It is a package-borne change, so every package with a
summary would be exported again, for a function its author did not write and
cannot change; and the fold's words would then be fixed at export, apart
from the e3-core that raises them. Rejected: a fold the runners know by
name, which puts a record's totals in the protocol.

So the issue's F3 has nothing to decide. A package exported before this
change runs its mutations through the unit unchanged, and a fixture of one
holds that.

### 3. How one launch carries both parts

**An optional member of `TaskRunner`, beside `execute` and `intake`, that
takes data only. Where a runner has none, or its launch cannot apply, e3-core
applies in its own process through the TypeScript primitive.**

```ts
/** Runs a record's program and applies what it emitted to the record's
 *  targets, in one launch. Names are open to review. */
executeMutation?(storage: StorageBackend, spec: MutationSpec, options?: TaskExecuteOptions): Promise<MutationResult>;
```

- `MutationSpec` holds the program's task object and input hashes, as
  `execute` takes them, and what the delta is applied to, as `applyDelta`
  and `applyCompositeDelta` take it today: each target's name and the
  manifest it holds, or a composite record's state and the sources the write
  may change. It is data, so it crosses to a launch on another machine, as
  `IntakeSpec` does.
- `MutationResult` holds the program's execution, as `execute` answers it,
  and how the apply ended: each changed target's new manifest, or the
  refusal as data (`conflict`, `external` or `integrity`, with its message),
  or nothing when the launch did not apply. `writeDelta` turns a refusal
  into the error class it raises today. The classes cross a launch as data
  because a launch may be another process.

**One rule says where the apply runs: where the program ran.** A write whose
program runs in a launch is applied in that launch. A write that runs no
program is applied by e3-core in its own process, through the TypeScript
primitive: a `patch` on a record with no index (`patchDelta`), a composite
patch rebased after a lost swap (`tryRebaseCompositePatch`), and a program
whose execution is served from the cache. A launch is paid only where one is
already paid, so the writes that start no process today start none after.

**Which runner runs the patch unit.** It calls no platform function, so
every stock runner runs it alike, and it follows the rule a record's program
follows since #1573 (`eastNodeMayStandIn`, `LocalTaskRunner.ts`): east-c, and
east-node where the launch's east-c cannot run it, found as the program's
runner is found. If neither runs it, the launch answers the delta unapplied,
its log says why, and e3-core applies in its own process. The mutation's own
runner is not a candidate: it may be `custom`, or name platforms.

**The execution.** The attempt is the program's, recorded, logged and cached
as `execute` records it. The patch unit's runner writes to the same log. The
attempt is recorded a success, with the delta as its output, once the launch
has an answer, applied or refused, since the delta is the program's output
either way; a launch that fails is recorded as a failed attempt is today. An
attempt the budget's guard or its cap stops runs again whole.

**The apply runs no author's code.** The ops are data and the fold is
e3-core's own program. So applying in e3-core's process, which is where
every apply runs today, raises no question of isolation. Applying in the
launch is for cost: the delta is already on the launch's disk, the launch
has cores, and the request's thread is free.

**Each `TaskRunner` in this repository:**

- `LocalTaskRunner`: as described, in `taskExecuteBody`.
- `WebTaskRunner` and the simulator's `InProcessUnitRunner`: both stage
  whole into memory and call `executeUnit`; each calls it again for the
  patch unit.
- `MockTaskRunner`: has none, and e3-core applies.

**What a launch on another machine reads.** A launch there is e3-core over a
store it reads through a narrow door: a rack's guest
(`taskExecute` over its lease's closure) or a runner container
(`e3-rack/src/runner-event.ts`, whose modes are `task`, `unit`,
`run-detached` and `intake`). Routing and staging run in that e3-core, beside
the runner, so nothing above changes. Two things do:

- A runner container gains a mode for a mutation's launch, as `intake` is
  the mode for `runIntake`.
- The closure widens. `taskClosure` (`e3-rack/src/lease/closure.ts`) admits
  the program, its inputs, and of a record's state only its primary. A
  mutation's launch is also admitted each target's manifest, its header and
  its segments: for a composite record, each source's and each index's, and
  `merged`. That is the record's own state and nothing else of the
  repository. It cannot be narrower, because which segments the ops land in
  is not known until the program has run. Admitting a hash fetches nothing:
  the launch downloads the segments its job asks for.

In this repository a record's program never reaches a rack: the rack's body
takes only work that has a task name (`routing/eligibility.ts`,
`no-task-name`), and `recordMutate` gives none. This design does not change
that.

**The fetcher.** Where placing an object is a download, the launch's
`SegmentFetcher` places segments as a runner asks. Two of its rules assume a
runner that asks for one segment and waits, and a patch job asks for many at
once:

- An ask is placed at once, with no limit. Asks are placed at most
  `OBJECT_CONCURRENCY` at a time, in the order asked.
- Two asks that follow each other start a read ahead of the segments after
  them. A patch job asks for exactly what it reads, so from the moment the
  patch unit starts the fetcher reads nothing ahead. Otherwise two edited
  segments side by side would download their untouched neighbours.

### 4. The wire

**Neither package-borne nor stored. The unit protocol is already tied to one
release, and this change does not loosen or tighten that.**

A unit file and its result are written and read within one launch, by an
e3-core and the runner it started. Nothing keeps either.

The two new cases are named `patch` and `conflict`. No choice of name makes
mixed releases work, and none is needed. East orders a variant's cases by
name, and a reader takes a blob whose variant holds the *first* cases of the
type it asks for, and refuses any other (`type_reads_as` in east-c's
`beast2/full.c`, `readsAs` in TypeScript's `beast2/shared.ts`). So:

- A runner of an earlier release refuses every unit file this e3-core
  writes, whatever its work is, because the file's type has a case the
  runner does not ask for. `patch` also sorts between `merge` and `run`, so
  `run`'s place moves.
- An e3-core of an earlier release refuses this runner's result, for the
  same reason.

This is the rule's, not `patch`'s: any case added to the work or to the
outcome does the same, and so does any field added to the unit, since a
struct is read only with exactly its fields. `WIRE_MIGRATION.md` says nothing
of the unit protocol today; it gains an entry for this change, with the code,
saying the kind and this.

**What a runner of an earlier release does** (the issue's C12). It reads the
unit file, finds a blob of another type, exits 2 and records no result. It
never half applies, because it never begins. e3-core then does what an
intake does when its east-c records no result (`runIntake`, `intake.ts`) and
what a record's program does: that east-c is not tried again from where it
was found, the unit runs on east-node, and the log says why. A result a
runner records, `ok`, `conflict` or `failed`, is the apply's own answer, and
no other runner is tried.

With the code: the checked-in unit fixtures of east-c's and east-py's CLI
tests are generated again, since a case's place moved, and the corpus
replay's hand-built mirror of the case type in `test_cli_exec.c` gains the
outcome's case.

Not built: a version in the unit, or a probe of a runner before it is used.
The refusal above is already total and already safe, and a probe would be a
second way to learn what a missing result says.

### 5. `Array` targets

**Refused by name.** The primitive takes a `Set` or a `Dict`, and a job
whose base is an `Array` fails, saying that a patch addresses `Set` and
`Dict` values and this one holds an `Array`, as Recut names a root it does
not take. A record never reaches that refusal: e3-core refuses an `Array`
target before it stages a job, in today's words (`writeTarget`: `a mutation
delta addresses Set and Dict targets by key; '<target>' holds Array`).

An `Array`'s patch is another algorithm. Its operations are addressed by
position with an offset, and each insert or delete moves every position
after it (`patch/apply.ts`), so there is no key to walk the base's fences
by: an `Array`'s manifest has empty fences, and finding position `n` means
summing counts. A re-cut at an `Array`'s seam reads the next segment's first
element. And no record has an `Array` target. Building it would be a second
primitive with its own corpus and no caller.

## What must not change, and what holds it

| Invariant | Held by |
|---|---|
| The stored form, byte for byte | The primitive's definition, `Patch(stored(V), ops) == Writer(applyFor(V, ops))`, asserted by every corpus case on every runner; today's apply as a second oracle while both exist (the issue's C1); fixtures of repositories the release before wrote (F1) |
| One commit a mutation, written before the ref's swap | Unchanged: the commit and the swap stay in `recordMutate`, on the host that holds the refs. A launch returns only once everything it names is stored |
| Conflicts and retries | The same refusals in the same order, as data across the launch; `writeDelta` raises the same three classes |
| Every index exact at every commit | The primary and every index are jobs of one unit, and nothing is committed unless all are stored |
| The messages | `applyFor`'s for a conflict, pinned on every runner by the corpus; the fold's pinned against `addToTotals`; e3-core's prefix of the target's name unchanged |
| No object a state names is missing | A carried segment is named by the base, which the state before names, and by the new manifest before the swap. The door refuses an absent segment the base does not name |

## What each runner lacks today

Found by reading the source at v1.0.137. It is the work of part 1, listed so
that its size is seen, and each is confirmed as it is built.

**east-c**

- Recut. There is none: nothing under `libs/east-c` mentions it.
- From its element writer, what Recut asks of TypeScript's: the open
  segment's count and bytes, closing a segment, settling. It has
  `east_beast2_element_writer_add_encoded`.
- From its manifest writer, an entry carried without writing its object.
- From its pages, a segment's elements as encoded bytes with each key's
  length, and a segment's logical size. Today a segment is read as decoded
  values.
- A conflict as a kind of its own. `builtins/patch.c` raises one as an error
  with a message, and its apply is over whole values in memory.
- The type of a patch from the type of a value, to check a job's ops. The
  builtin is handed it by the IR.
- An ask for many segments at once. `fetch_segment` (`v5/manifest.c`) asks
  for one and waits.

**east (TypeScript) and east-node**

- The primitive, beside `recutBeast2For`.
- An ask that does not wait, in `UnitIO`: `segment(path, fetch)` asks for
  one segment and returns once it is there.
- The `patch` case in `executeUnit`, and in `unitOutputOf` and its
  neighbours in e3-core's `unit-forms.ts`, which switch on the work's case.

**east-py** merges and takes in through east-c's binding
(`_unit_merge_runs`, `_unit_intake`), and patches the same way. It gains the
case in its dispatch and its binding and no implementation of its own; a
job's fold is a function it compiled, called from east-c's patch as a
merge's function is.

## Documents that change with the code

Each describes e3 as built, so each changes in the pull request that makes
its new words true, not in this one.

| Document | What it gains | With |
|---|---|---|
| `e3-data-architecture.md` §1, §3.1 | The apply named among what a runner does | Part 3 |
| `e3-data-architecture.md` §3.4 | Patch as a row of the collection layer; Recut in east-c | Part 1 |
| `e3-data-architecture.md` §3.5 | The `patch` work, the `conflict` outcome, the exit status, asks made together | Part 1 |
| `e3-data-architecture.md`, the mutations paragraph | Where a write is applied, and by what | Parts 2 and 3 |
| `e3-records-storage.md`, Writes | "e3-core reads the delta in order and applies it a target segment at a time" becomes the launch and the rule of where an apply runs | Parts 2 and 3 |
| `e3-records-composite.md`, Hard Invariant 4 | "Zero Runtime Changes" no longer holds: the runners gain a unit, though no reader and no stored form changes. §4.1 says what routes a composite delta | Part 1; §4.1 with part 3 |
| `v5/SPEC.md` | A section beside Re-cutting: the primitive's contract, what it reads, a sparse manifest directory | Part 1 |
| `WIRE_MIGRATION.md`, Changes | The entry of point 4 | Part 1 |
| `libs/east/reference/runners-and-ir.md` and each runner's README | The unit | Part 1 |

## Tests

The plan is the issue's: A (the primitive), B (the runners against each
other), C (records on every runner), D (concurrency and stress), E (scale)
and F (compatibility). This design changes or adds the following.

- **A2 is held differently.** A case stages the base with exactly the
  segments the contract reads, those of rule 1 and of rule 2, with `fetch`
  off. A unit that does not fetch reads an absent segment as its input's
  error, at once, so a read outside the contract fails the case by itself.
  The corpus's `absent` list says what a unit must not *write*, and holds
  that a unit which did not end `ok` left no manifest. With `fetch` on, the
  asks a job makes are compared with the same set.
- **A8.** The fold's refusals are `conflict` outcomes carrying the fold's
  locations. e3-core's own fold is built with location capture off, as its
  summary merge is, so its refusals carry none; a fixture's fold has them.
- **The order of refusals.** Two jobs that both refuse, on one thread and on
  many: the outcome names the first, every time.
- **The door.** A sparse directory is stored with no read of a carried
  segment; an absent segment the base does not name is refused; a directory
  with every segment present is stored as before.
- **The fetcher.** Many asks at once are placed no more than
  `OBJECT_CONCURRENCY` at a time; two edited segments side by side download
  nothing else.
- **Where an apply runs.** Each of: applied in the launch on east-c; on
  east-node after an east-c that recorded no result; in the process after
  neither ran; in the process for a write with no program and for a cached
  program. The same bytes from each, and the log says which.
- **C12** as point 4 states it, with a stand-in for a runner of an earlier
  release: one that exits 2 and records nothing.
- **F3** as point 2 states it.

## Where the build departs from this

Part 3 was built before this document was reviewed, and departs from it in
these points, each open to the review. Parts 1 and 2 say where they do in their
own pull request.

- **A runner whose units run in memory does not stage collections whole.**
  Point 3 has `WebTaskRunner` and the simulator's runner stage them so. A Save
  of one row would then read every segment of every index it touches. They
  stage only the segments the changes land in, the one before each and the two
  after. A re-cut that needs another leaves the delta to e3-core's process.
- **The closure of a composite record's launch is narrower.** Point 3 admits
  every source. `mutationClosure` admits the sources the write may change, and
  each summary's `merged`: a change to any other source is refused unread.
- **The fetcher reads a little ahead for a patch.** Point 3 has it read nothing
  ahead, and it reads nothing ahead of the segments the changes land in. But
  where a re-cut asks for a segment past those, it may go on for a few, one ask
  after another, each a round trip on a remote store. So such an ask places the
  next two with it.
- **One write whose program runs in a launch is applied in e3-core's process:**
  a load of a composite record's external source. It sizes its delta before it
  applies it. The rule of point 3 would apply it in the launch.
- **An `ok` a runner recorded is not always the answer.** Point 4 says it is. A
  runner killed after it recorded one, and before it exited, has not run the
  unit, and the next runner runs it from the start. A refusal or a failure it
  recorded stands.

## Unmeasured, and still open

- East-c applying a delta has never been timed, since it cannot yet. The
  issue's benchmark is of a `merge` unit over the same rows.
- Routing in TypeScript (point 1) and building the fold's IR at each launch
  (point 2) are estimated, not measured. The fold can be built once a key
  type and kept for the process if it shows.
- How many segments a Save reads at seams (rule 2) on real records. It
  bounds the downloads of a launch on another machine.
- The names `executeMutation`, `MutationSpec` and `MutationResult`.
- A host whose launches are on other machines decides for itself what its
  mode and its closure cost a launch. This design says what they must admit.

## Considered

- **The unit takes the delta and routes it.** Point 1: it puts a record's
  rules in the protocol, and a composite record's cannot be a selection.
- **The door re-cuts, and the unit writes elements.** East-c would need no
  Recut, but every segment an op lands in would be read and written again by
  e3-core in TypeScript, which is the work this moves.
- **A second launch for the apply.** Two scratch directories, two grants,
  and on another machine two starts. The issue asks for one.
- **An option of `execute` in place of a member.** It would keep every
  `TaskRunner` compiling, which an optional member does too, and it would
  make one option change what a call stores and answers.
- **A patch unit for a write that runs no program.** It would start a
  process where none starts today.
- **A required member.** A runner with no way to apply in its launch still
  has a correct answer, e3-core's own, so nothing is gained by refusing it.
