# How runs work

This guide follows one run of a package whose tasks read and write very large
collections. It covers how the data is stored and moved, how a task's work is
split and put back together, how e3 decides what runs and when, and where
records and functions fit.

## The example

```
            sales            a 200 GB Dict keyed by account, delivered as a file
              │
            clean            e3.partition(sales)
           ╱     ╲
     enrich       score      each e3.partition(clean.output)
           ╲     ╱
          reconcile          e3.partition(enrich.output), e3.partition(score.output)
```

Each task is an `e3.streamTask` whose input is marked with `e3.partition`, which
lets e3 split the task's work over that input. An `e3.task` runs as one unit
(see [Memory](#memory)).

## How a collection is stored

A collection is stored as segments: runs of its rows, each an object named by
the SHA-256 of its bytes, of roughly a megabyte for rows of a kilobyte. Where a
segment ends is decided by the rows' content, so an edit changes only the
segments around it. A manifest object lists each segment's hash, first key,
row count and size, and the dataset refers to its manifest.

Every collection enters the store through one door, which writes this form a
segment at a time. Nothing reads a collection whole to store it.

## A run, step by step

1. **Taking the data in.** `e3 workspace deploy` reads the delivery a segment
   at a time and cuts it into the store's segments. `e3 dataset set
   --from-file` and uploads through the API do the same. A delivery taken in
   before costs only its hash.

2. **Planning `clean`.** `e3 dataflow run . ws -j 16` runs under a budget of 16
   cores.
   - `clean` is ready, since its input is set, and not cached, so e3 plans it. It
     walks the manifest and cuts it into pieces of mostly 64 to 100 MiB, at
     points the segments' hashes choose. A 200 GB input becomes a few thousand
     pieces; a smaller one, smaller pieces — some 50 of 16 MiB at 1 GB — so it
     too runs on every core.
   - A piece is a manifest naming segments that already exist, so planning
     copies and decodes nothing. The one exception is a `by` group that ends
     inside a segment: that segment is split.
   - The list of pieces is stored as one plan object.

3. **Running the pieces.** Each piece is a unit: one runner process running the
   task's program over that piece.
   - e3 links the piece's manifest and segments into a scratch directory inside
     the repository. It starts the runner (`east-c`, `east-node` or `east-py`,
     each with `exec`) once the budget gives it a core and the memory it is
     expected to need.
   - The first piece runs alone, and its peak memory tells e3 what the rest
     need; the others then run as many at once as fit.
   - A collection input opens lazily, whatever its size. A `$.for` loop reads
     it a segment at a time, and a key lookup reads only the segment the key is
     in. A task whose runner says `decode: 'whole'` decodes its inputs before
     the program runs instead: for a program whose reads land at random across
     an input, which a lazy read would decode segments again for.
   - What the body emits into a dict or set is sorted in a buffer of at most
     64 MiB (or 131,072 entries). Each time the buffer fills it is written to
     disk as a sorted run, and the runs are merged into one output. An array's
     elements are written as they come.
   - Up to four threads compress the output's segments.
   - The output is written in the scratch directory, on the store's own
     filesystem, so its segments are linked into the store rather than copied.
     The unit is recorded under its own identity, the task and its piece's
     inputs, so a later run finds it in the cache.

4. **Putting `clean`'s output together.** The pieces were cut by key and
   `clean` keeps each row's key, so their outputs do not overlap. e3 joins
   their manifests end to end and re-cuts only where they meet.
   - When outputs overlap, as they do for a task that re-keys its rows, e3 adds
     merge units. They run the task's own `merge` over key ranges of about
     64 MiB, up to 32 inputs at a time.
   - e3 never runs the program or `merge` itself, and never decodes a piece
     whole.

5. **`enrich` and `score` together.** Both are ready once `clean`'s output is
   written to the workspace. Each is planned over `clean`'s manifest, and their
   pieces run side by side, all drawing on the same 16 cores. `clean`'s output
   is stored once, and both read the same segments.

6. **`reconcile`, a join.** It is ready once `enrich` and `score` have both
   finished.
   - Its pieces are cut over whichever partitioned input weighs more in the
     store, whatever the order they are listed in, and the other is cut at the
     same keys. So each piece gets `enrich`'s rows and `score`'s rows for the
     same key range, and the task's log names the input the pieces were cut
     over.
   - An input a task does not partition reaches every piece whole, opened
     lazily as every input is, and a change to it re-runs every piece.

7. **Reading the results.** The API and the TUI read a collection a page at a
   time through its manifest, and downloads stream it a segment at a time.

## Re-runs and resumes

A new delivery that differs in a few rows changes only the segments around
them. The pieces over unchanged segments keep their hashes, so their units are
cache hits. Only the changed pieces run, with the merges they feed. `clean`'s
new output shares most of its segments with the old one, so the same holds for
every task downstream.

A run stopped by Ctrl-C, or whose process died, resumes a unit at a time. Each
task's plan says what stage it was in, and the units that finished are in the
cache.

The pieces and merges come from the data and from sizes fixed by the platform,
never from `-j` or from timing. So a task writes the same bytes at any `-j`, on
any runner.

## Loops

`e3.for` and `e3.while` declare a loop: a few tasks run once per **step**, in
order, each step reading the state the step before it left. A plan over a
horizon of shifts is one: each step takes a shift, works out what every line
can make in it, and leaves the stock for the next.

- **What it runs over is data.** `e3.for` reads its collection when the loop
  starts, and runs a step per item. `e3.while` runs steps while its condition
  holds, up to a bound that is a dataset too.
- **A step's tasks are ordinary tasks.** Each is cached on its own inputs,
  those that do not read each other run at once, and one marked with
  `e3.forEach` or `e3.partition` splits its work as it would anywhere, as wide
  as the run.
- **A step is cached by what it read**: the state it runs from, its item and
  the loop inputs its tasks read. A longer collection runs only the new steps.
  A changed item runs from its step on, until a step leaves the state it left
  before.
- **A loop that stops is taken up where it stopped.** The steps that finished
  are in the cache, and so are the tasks that finished of the step that did
  not.
- **The loop keeps a list of its steps as it runs**, each named before it
  runs, and of the items it has yet to run a step over, so `e3 repo gc` beside
  a long loop never takes what it has done, nor what it has yet to read.
- **Collecting.** A loop given an output kind has a second task,
  `<name>_output`, which combines what every step returned, in step order, as
  a split task's pieces are combined.

To the run, a loop is one task in flight; its step tasks and their units take
their cores and memory from the budget like anything else. `e3 dataflow run`
prints `[STEP] plan 12/96` as each step ends, and a poll of the run says how
many of a loop's steps have ended. At most 100,000 steps.

## What runs when

The run's loop decides what is **ready**; the budget decides what **runs**.

- **Ready.** A task is ready when all its inputs are current.
  - A task that splits is planned once it is ready, and its units become ready
    a stage at a time: its pieces, then each level of its merges.
  - A stage waits only for its own task's previous stage.
  - A stage's first unit runs alone, and the rest are ready once it has
    finished (see [Memory](#memory)).
- **In flight.** The loop keeps up to `-j` things in flight: a task, a task
  being planned, or one unit. When there is room, units of the tasks already
  running go first, in the order those tasks started.
- **Cores and memory.** Every runner process takes a core from the budget, and
  the memory it is expected to need, before it starts, and gives them back when
  it exits: a task, a piece, a merge, a function call, a mutation or an index
  build. Requests are served first come, first served. One whose memory does
  not fit lets smaller ones pass for ten seconds, then waits for the room.
  While a runner runs it counts at what it uses when that is more than it
  reserved, on Linux and macOS, so nothing more starts near the budget.

Work runs in parallel at three levels:

- **Independent tasks:** `enrich` beside `score`.
- **The units of one stage:** once the first has finished, every piece at
  once, as cores and memory allow.
- **Threads inside one unit:** up to four, for the runner's thread pools,
  chiefly for compressing its output. The program itself runs on one thread.

Some things never overlap. Nothing starts before its inputs are complete. No
merge level starts before the one before it has finished. Nothing starts after
the run is aborted.

`-j` (or `E3_JOBS`) sets the cores, and defaults to the CPUs e3 may use. An
`e3-api-server` has one budget for every run and call it serves. Each CLI
command has its own, so two commands running at once on one machine each take
the full count.

## Watching a run

- **`e3 dataflow run`** prints each task as it starts and ends, each unit of a
  split task as it finishes (`[PART]`, `[MERGE]`, `[COMBINE]`), each step of a
  loop (`[STEP]`), and each unit the guard stopped (`[REQUEUE]`: why, and what
  it reserves when it runs again).
- **The API's execution poll** carries the run's events, among them each
  finished task's peak memory and each unit requeued. While the run is in
  flight in the server that serves the poll, it also carries what waits for
  room, how far each split task has got through its stage and each loop
  through its steps, beside the budget in use. Nothing stores those, so a run
  another process runs shows none of them.
- **e3-ui** shows them on a workspace's dashboard: the budget in use in the
  execution panel's header, `forecast · 3 of 8 pieces` on a split task's start
  and `plan · 11 of 96 steps` on a loop's, a row for each unit requeued and
  each task or unit waiting for room, and each task's peak memory. `/run` names the budget the run gets before it starts.

## Records

A task reads a record as it reads any collection. It gets the record's rows,
staged as their manifest and read lazily, and `e3.partition` can split the work
over them.

A record changes through the mutations its declaration names, which the API or
`e3 mutate` runs, not the dataflow. A mutation is one unit, never split, and
takes a core like anything else. The one runner process runs the mutation's
program and applies what it changed, to the rows and to each index.

- **`mutation.edit`** reads the state lazily and writes changes by key. Its
  commit rewrites only the segments the changed rows are in, one at a time, so
  touching ten rows of a two-million-row record decodes ten segments.
- **`mutation.patch`** applies changes by key that the caller sends, in the
  same way.
- **`mutation.reduce`** takes the whole state and returns the new one, so the
  state must fit in the runner's memory. For a Dict or Set record only the write
  is limited to what changed. It is the form for a record that is neither.

Commits are compare-and-swap: a mutation whose state changed underneath it runs
again against the new state. An index is built at deploy, or by `e3 reindex`,
as a task split over the record's rows. After that, each commit updates the
record's indexes as part of the same commit.

A commit made during a run behaves like `e3 dataset set` during a run:
- Once its current task finishes, the run sees the change and runs again the
  tasks downstream of the record.
- It never gives a task a mix of old and new inputs.
- An `edit` changes few segments, so the tasks downstream re-run only the pieces
  that hold them.

## Functions

A call of an `e3.function` is one unit, never split, and is not part of the
dataflow. e3 stages the program and its arguments in a scratch directory
inside the repository, starts the runner once it has a core, and returns the
value inline. Nothing is stored (no output, no execution record, no cache), so
every call runs.

Calls are sized for a request and its response:

- **Arguments.** They come in the request.
- **Results.** A result is measured before it is read, and one over the limit is
  refused as `too_large` without being loaded.
  - Through the API the limit is 1 MiB, which leaves room under a cloud
    function's response limit. A call can lower the limit, but not raise it.
  - `e3 call` on a local repository allows 64 MiB.
- **Timeouts.** A call times out after 60 seconds unless it asks for more, up to
  10 minutes, and a call the server answers synchronously is held to the
  server's own deadline.
- **One-shot calls.** A one-shot call runs code the caller sends, and can name a
  dataset as an argument. The server never reads that dataset: the runner gets
  it as a task gets an input, its manifest with the segments linked, and reads
  only what it touches.

Anything larger belongs in a task, whose output is a dataset.

Calls take cores from the same budget as the dataflow, first come first served,
so on a busy server a call waits its turn.

## Memory

- **e3 itself** holds manifests and plans, never a whole collection.
- **A runner** holds one segment at a time of what it streams, the segments that
  its keyed reads keep, the sort buffer and its compression threads, plus
  whatever the program builds. Keyed reads keep the segments they decoded, up to
  256 MiB of each input, whatever the input's size; in key order they keep about
  two, where none lands more than two segments past the last.
- **Three things bring a whole collection into a runner's memory:**
  - an `e3.task` that returns one (an `e3.streamTask` emits it instead);
  - using a lazily opened input in any way but a loop or a key lookup, which
    reads it whole once;
  - a runner whose `decode` is `whole`, which decodes every input before the
    program runs. A runner's `-v`, in the task's log, says how each input was
    read, and what decoding one whole added to its resident memory.
- **What a unit reserves.** `--memory` (or `E3_MEMORY`) sets the memory side
  of the budget: by default what the machine or its container allows, less a
  reserve for e3 and the OS.
  - A unit of a split task reserves the largest peak a unit of its stage has
    reached in this run, and a unit that needs more than the whole budget runs
    alone.
  - Where the guard runs (Linux and macOS), a stage starts every unit at once,
    as many as fit, each reserving an estimate: the task's peak the last time
    it ran; or, the first time, what the largest piece holds of its rows
    decoded, as its program reads them — two segments of an input it only
    loops over, at most the segments its keyed reads keep of one it reads by
    key, every row of one it uses any other way, each row at what a sample of
    the input's rows weighs by its type — and for the merges, the peak the
    pieces reached. The
    peaks the stage reaches take over for the units still to start, and the
    guard stops a unit that outgrows its share and runs it again. The task's
    log says what each stage estimated, on its `wave` line.
  - Where it does not (Windows), a stage runs its first unit alone to measure
    it, then fans out. Nothing is carried over from earlier runs, so a program
    or input that has changed is measured afresh.
  - A task that runs as one unit, a mutation and a function call reserve
    nothing, since nothing before them measured what they need.
- **The guard watches what runners use,** on Linux and macOS, four times a
  second.
  - When the runners together use more than the budget, it stops the unit of a
    split task that started last, unless that unit runs alone. The unit runs
    again once the most it reached fits. A unit is pure, so it writes the same
    bytes the second time, and its log says why it ran twice.
  - A task that runs as one unit, a mutation or a function call can touch
    systems outside e3, so the guard stops one only when the machine is nearly
    out of memory, and it then fails.
  - What a runner uses, in a cgroup, leaves out the file cache the kernel can
    take back: the data a unit streams through is not memory it holds. Under a
    container's or a scope's memory limit, the machine is nearly out of memory
    when under 5% of the limit is left, or when the limit's cgroup is under
    memory pressure (every task stalled on memory for a fifth of the last
    10 s), which catches cache the kernel cannot reclaim fast enough.
  - On Windows the guard does not run, and units are admitted by what they
    reserve.
- **cgroups.** Where e3 runs in a cgroup delegated to it, as
  `systemd-run --user --scope -p Delegate=yes e3 …` gives it one, each unit runs
  in a cgroup of its own. A unit whose stage has been measured, or that
  reserves the task's last peak, is capped at half as much again as it
  reserves, so one that runs away is killed alone, and
  runs again under a cap half as large again. `E3_CGROUPS=0` turns this off.
