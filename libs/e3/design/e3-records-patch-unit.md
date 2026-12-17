# Records: a `patch` unit on every runner

Why a record's mutation is applied by the runner that ran its program, and not
by e3-core's process
([#1990](https://github.com/elaraai/east-workspace/issues/1990)): the decisions
taken, the reasons, and what was turned down.

What was built is described where the rest of e3 is:

| What | Where |
|---|---|
| The Patch primitive: its operations, what it reads, how it ends | `libs/east/src/serialization/beast2/v5/SPEC.md`, Patching |
| The `patch` unit and the `conflict` outcome | [`e3-data-architecture.md`](./e3-data-architecture.md) §3.4 and §3.5; `libs/east/src/runner_protocol.ts` |
| How a write is applied, and where | [`e3-data-architecture.md`](./e3-data-architecture.md), on mutations; [`e3-records-storage.md`](./e3-records-storage.md), Writes |
| A composite record's delta | [`e3-records-composite.md`](./e3-records-composite.md) §4.1 |
| The wire | `docs/conventions/WIRE_MIGRATION.md` |

## The problem

A mutation's program runs on a runner and emits a delta. e3-core applied that
delta in TypeScript, on the thread of the request: it read each segment a
change landed in, decoded it whole, changed it, encoded it and stored it. For a
large Save that was most of the time, and most of the serving process's CPU.

The runners held everything the apply needs but one primitive: they read
manifests a segment at a time, write the canonical form, and run IR.

## What does not change

| Invariant | Held by |
|---|---|
| The stored form, byte for byte | The primitive's definition, `Patch(stored(V), ops) == Writer(applyFor(V, ops))`, asserted by every case of the runner corpus on every runner; a rebuild after each write of the record oracle; and the writes release 1.0.139 made, made again |
| One commit a mutation, written before the ref's swap | The commit and the swap stay in `recordMutate`, on the host that holds the refs. A launch answers only once everything it names is stored |
| Conflicts and retries | The same refusals in the same order, crossing the launch as data; e3-core raises the same three classes of error |
| Every index exact at every commit | The primary and every index are jobs of one unit, and nothing is committed unless all are stored |
| The messages | `applyFor`'s for a conflict, pinned on every runner by the corpus; the fold's, in its own tests; e3-core puts the target's name before them |
| No object a state names is missing | A carried segment is named by the base, which the state before names. The store's door refuses a segment that neither the base nor the job holds |

## The decisions

### 1. Routing stays in e3-core, inside the launch

**The unit is given one plain file of operations a job, and never sees a
delta.** After the program's unit, the launch's e3-core reads the delta from
its own disk and writes each collection's changes as the operations of one job
(`routeMutation`, `record-launch.ts`).

- Every rule of routing is a record's, not a collection's: the leading
  refusals, a composite record's sources, a summary's `merged`.
- The work is on the delta, which is the size of the change and not of the
  record.
- The delta is no longer stored and read back before it is applied.

*Turned down:* a unit that takes the delta and routes it. It puts a record's
rules in the runner protocol. A plain record's routing could be a selection of
one case of the operations' key, since each target's run is contiguous; a
composite record's needs a function.

### 2. e3-core builds the fold

**A summary's totals are added by one East function that e3-core writes**
(`summaryFold`, `record-fold.ts`). A runner is given it as IR, and e3-core's own
process compiles it. Nothing a package carries changes.

- The e3-core that builds the fold launches the runner that reads it, so there
  is one definition of adding to a total, and its words stay with the code that
  raises them.
- A package exported before this runs its mutations through the unit unchanged.

*Turned down:* IR in the index's object beside `mergeIr`, the issue's first
candidate. It is package-borne, so every package with a summary would be
exported again for a function its author did not write and cannot change. *Also
turned down:* a fold the runners know by name, which puts a record's totals in
the protocol.

### 3. One launch runs the program and the apply

**`TaskRunner.executeMutation` is an optional member that takes data only. The
apply runs where the program ran.** A write that runs no program is applied in
e3-core's process, through the TypeScript primitive, and so is a delta a launch
leaves.

- A one-row Save spends about as long applying as a second launch costs, so an
  apply launched on its own gains nothing for it. Here a launch is paid only
  where one is already paid.
- It takes data so that it crosses to a launch on another machine, as an
  intake does. A refusal comes back as data for the same reason.
- It is optional because a runner without it still has a correct answer:
  e3-core's own.
- Any stock runner can run the patch unit, since it calls no platform function.
  It follows the rule a record's program does: east-c, and east-node where
  east-c cannot run. The mutation's own runner is not a candidate, since it may
  be `custom` or name platforms.
- The apply runs no author's code. The operations are data and the fold is
  e3-core's, so applying in e3-core's process raises no question of isolation.
  Applying in the launch is for cost.

**A load of a composite record's source is applied in e3-core's process**,
though its program runs in a launch. It sizes its delta before it applies it.

**An `ok` is the answer only of a runner that then exited.** One killed after it
recorded `ok` has not run the unit, and the next runner runs it from the start.
A refusal or a failure it recorded stands.

*Turned down:*

- a second launch for the apply: two directories, two grants of the budget, and
  on another machine two starts;
- an option of `execute`, which would change what one call stores and answers;
- a `patch` unit for a write that runs no program, which would start a process
  where none starts;
- a `patch` output kind of the program's own unit. It needs a unit with several
  outputs and a new shape for every mutation's program, and a delta applied to a
  later state would still need an apply of its own.

### 4. What a launch reads

**A patch reads the segments its operations land in, and a segment beside one
where the cut rule must look inside it.** Every other is carried by reference.
The issue says a segment no operation lands in is unread; the exception is
Recut's. A manifest entry holds a segment's fence, count and size on disk, not
its logical size, so the segment before a seam is sometimes read, and the
segments after one until the cuts agree again. Which segments a job reads is
part of the contract, and the corpus holds every runner to it.

- **Where placing a segment is a download,** the host asks for those the changes
  land in before the runner starts, since it routed them. The fetcher reads
  nothing ahead of them: two changed segments side by side would bring the
  untouched ones after them. An ask past a changed segment places the next two
  with it, since a re-cut may go on for a few, each a round trip.
- **Where a unit runs in memory** (e3-web, the simulator), it cannot wait for a
  segment. The segments the changes land in, the one before each and the two
  after are staged first. Staging the collections whole would have a one-row
  Save read every segment of every index it touches. A re-cut that needs another
  leaves the delta to e3-core's process.
- **A launch on another machine** is admitted every segment of each collection
  the write may change (`mutationClosure`, e3-rack), since which it reads is
  known only once the program has run. Admitting one fetches nothing. Of a
  composite record that is the sources the write may change and each summary's
  `merged`: a change to any other source is refused unread.

### 5. A refusal is an outcome of its own

**`conflict { job, message, locations }`, beside `ok` and `failed`.** The issue
wrote `conflict { message }`.

- `job`, because a unit's jobs are anonymous and e3-core names the target in the
  message.
- `locations`, and a fold's error among them, because e3-core has to tell a
  refusal the data made from a failure of the unit, without reading a message's
  text.
- The unit reports the first job that refused, in the order of its jobs, and
  within it the first operation in key order, whatever its threads did. That is
  the refusal e3-core's own process comes to first.

*Turned down:* a job added to `failed`, which changes that case for every unit
to carry something only a patch has.

### 6. The wire is tied to one release, as it was

**Neither package-borne nor stored.** A unit file and its result are written and
read within one launch. A reader takes a variant only when its cases are the
first cases of the type it asks for, so a runner of an earlier release refuses
every unit file a later e3-core writes, whatever the new case is named. It exits
2, records nothing, and never half applies; e3-core goes on as it does when an
east-c records no result.

*Turned down:* a version in the unit, or a probe of a runner before it is used.
The refusal is already total and already safe, and a probe would be a second way
to learn what a missing result says.

### 7. An `Array` target is refused by name

An `Array`'s patch is addressed by position, and each insert or delete moves
every position after it, so there is no key to walk the manifest's fences by. No
record has an `Array` target. Building it would be a second primitive, with its
own corpus and no caller.

### 8. The store's door takes a sparse directory

**A patch job's output holds only the segments the job wrote.** The door is
given the base's manifest too, and an entry whose segment file is absent must be
an entry of that manifest. It is carried with no read and no write.

*Turned down:* a unit that writes elements and a door that cuts them. East-c
would need no Recut, but every changed segment would be read and written again
by e3-core in TypeScript, which is the work this moves.

## Still open

- **On a deployment.** Nothing has been timed there. A host whose launches run
  on other machines has to launch the runner container's `mutation` mode before
  its Saves are applied on a runner.
- **Routing's share of a Save.** It is part of every timing taken and has not
  been timed on its own. If it shows in a very large Save, a plain record's can
  move into the unit (decision 1).
- **A record's program on a rack.** The rack takes only work that has a task
  name, and a mutation's program has none. `mutationClosure` is what such a
  launch would read.
