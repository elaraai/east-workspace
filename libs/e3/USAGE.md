# e3 User Guide

Usage guide for e3 (East Execution Engine) - a durable, content-addressable execution engine for East programs.

e3 provides git-like task management with cryptographic content addressing, allowing you to define dataflow pipelines that execute across multiple runtimes (Node.js, Python and C).

---

## Table of Contents

- [Quick Start](#quick-start)
- [Core Concepts](#core-concepts)
- [SDK Reference](#sdk-reference)
- [CLI Reference](#cli-reference)
  - [Remote URLs](#remote-urls)
- [Project Setup](#project-setup)
- [Development Workflow](#development-workflow)
- [File Formats](#file-formats)

---

## Quick Start

### 1. Create a package

```typescript
// src/index.ts
import { East, IntegerType, StringType, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';

// Define an input, initialised with an inline value
const name = e3.input('name', StringType, variant('value', 'World'));

// Define a task that uses the input
const greet = e3.task(
  'greet',
  [name],
  East.function([StringType], StringType, ($, n) =>
    East.str`Hello, ${n}!`
  )
);

// Bundle into a package
const pkg = e3.package('hello', '1.0.0', greet);

// Export for CLI import
await e3.export(pkg, '/tmp/hello.zip');
export default pkg;
```

### 2. Deploy and run

```bash
# Create a repository
e3 repo create .

# Import the package
e3 package import . /tmp/hello.zip

# Create a workspace and deploy
e3 workspace create . dev
e3 workspace deploy . dev hello@1.0.0

# Execute the dataflow
e3 dataflow run . dev

# Check the output
e3 dataset get . dev.greet
# Output: "Hello, World!"

# Change the input and re-run
e3 dataset set . dev.name name.east  # file containing: "Alice"
e3 dataflow run . dev
e3 dataset get . dev.greet
# Output: "Hello, Alice!"
```

### 3. Watch mode (development)

```bash
# Auto-deploy and run on file changes
e3 watch ./src/index.ts . dev --start
```

---

## Core Concepts

### Package

An immutable collection of inputs, tasks, and their compiled East IR. Created with `e3.package()` and exported to a `.zip` file.

### Workspace

A mutable environment where a package is deployed. Workspaces hold:
- Input dataset values (can be modified)
- Task outputs (computed by running tasks)
- Execution state and cache

### Task

A computation that reads input datasets and produces an output dataset. Tasks are defined with `e3.task()` using an East function that returns the output, `e3.streamTask()` for one that emits it — its work split over a large input with `e3.partition()` — or `e3.customTask()` for shell commands. `e3.for()` and `e3.while()` run a few tasks once per step, in order, each step from the state the last left.

### Record

Audited state, written only through its mutations. Each mutation is a commit, and the record reads like any other dataset, so tasks react to it.

### Dataflow

The DAG of tasks and their dependencies. When you run `e3 dataflow run`, tasks execute in dependency order. Cached results are reused when inputs haven't changed.

[How runs work](docs/HOW_RUNS_WORK.md) follows one run over very large collections from start to finish: how its data moves, how its work is split and scheduled, and where records and functions fit.

### Content Addressing

All objects (IR, data, results) are stored by SHA256 hash. This enables:
- Automatic deduplication
- Cache invalidation when content changes
- Integrity verification

---

## SDK Reference

### `e3.input(name, type, source?)`

Defines an input dataset. CLI users address it as `<ws>.${name}`; the on-disk storage path is `<ws>/inputs/${name}` but you never have to type that — the resolver handles the mapping.

The third argument says where the initial value comes from, and is always a variant:

- `variant('value', v)` — an inline value, carried in the package.
- `variant('file', path)` — a beast2 file on the machine that deploys the package. Only the path travels in the package; `e3 workspace deploy` takes the file into the object store as the value it holds — a collection by intake units on the runners, in pieces, as the store's own segment objects; any other value as a copy, unless the store holds it already. The file is never read whole and never modified, and stays yours to write again. Relative paths resolve against the working directory at export.
- omitted — unassigned until set.

```typescript
import { StringType, IntegerType, ArrayType, variant } from '@elaraai/east';

// With an inline initial value
const name = e3.input('name', StringType, variant('value', 'World'));

// Without one (must be set before running)
const count = e3.input('count', IntegerType);

// Complex types
const items = e3.input('items', ArrayType(StringType), variant('value', ['a', 'b', 'c']));

// A large delivery: the file IS the value. A new delivery under the same path
// is a new hash, so only its consumers re-run — and a stream task split over it
// re-runs only the pieces whose rows changed.
const table = e3.input('table', ArrayType(RowType), variant('file', './deliveries/TABLE.beast2'));
```

A `file` source is validated against the declared type at `e3.export` and
again at deploy, before the workspace is touched: a missing file, one that is
not beast2, or a header whose type differs from the declared one fails with the
input's name, both types and the first differing field.

A delivery is hashed first, so bytes the store already holds cost only that
read. A collection is then taken in on east-c, in pieces of its segments, as
many at once as the budget allows. Each row is walked by its type: the bytes the Writer writes for it are
kept as they stand, and any other row is written again, so whichever writer
wrote the delivery, it is stored as the Writer's value. A deploy or an upload
stopped part way takes up again from the pieces it finished. A row is at most
64 MiB before compression, a Dict's key and value together, wherever it is
made, and a delivery that holds a longer one is refused. A delivery is read a
segment at a time, and may hold no segment of more than 72 MiB, the most the
Writer makes of rows within the limit. So a longer row in a segment of at most
72 MiB is refused by its key in a Dict, and a longer segment is refused before
it is read: the message gives its place in the file, and no key. Such a segment
holds a longer row, or is a value encoded whole, which is one segment however
large, or comes from an older Writer, which bounded a segment by its element
count alone: the last two are read once a current Writer has written them
again. The store holds its own segments, so a new delivery
that differs from the last in a few rows stores only the segments around them.
Any other value is stored as a copy of the file, so a later write into the file
leaves the stored value alone.

The file is read on the machine that runs `e3 workspace deploy`, whichever
repository it deploys to. Against a remote repository — a package spec,
`--from-zip` or `--from-source` — the CLI checks every delivery before it
touches the remote workspace and streams them over the transfer protocol after
the deploy, a few at a time; an unchanged delivery costs a round trip, not its
bytes. The server
never opens a path, so a deploy made straight through the API leaves those
inputs unset. `--skip-file-sources` deploys without reading them and prints the
`e3 dataset set <repo> <ws>.<name> --from-file <path>` that completes each.

A local deploy takes its file sources in `-j` at a time (by default, as many as
e3 has cores), their pieces' intake units running under the same budget. It
says how far it has got on stderr, and `--quiet` silences it. Each file prints a
line once it is in: its size, time and rate, and how it was taken in
(`unchanged, already in the store`, `taken in by east-c`, or `carried` for a
value that is not a collection). A terminal also keeps a live line for the files in flight, with their
pieces, the rate and the time left. Against a server, the deploy line says what
the server's job is doing; the deliveries then upload a few at a time, each
printing a line once it is in, and a terminal's live line names those in
flight: how far each hash has got, then what the server's commit is doing with
it. While a deploy runs,
`e3-ui` shows its files and records at the step each has reached.

A bare third argument (`e3.input('name', StringType, 'World')`) is refused at
definition time: once the type is `StringType`, a value and a path cannot be
told apart.

### `e3.task(name, inputs, fn, config?)`

Defines a task that runs an East function.

```typescript
import { East, IntegerType, StringType } from '@elaraai/east';

// Task with no inputs
const constant = e3.task(
  'constant',
  [],
  East.function([], IntegerType, ($) => {
    $.return(42n);
  })
);

// Task that depends on an input
const greet = e3.task(
  'greet',
  [name],  // input defined above
  East.function([StringType], StringType, ($, n) =>
    East.str`Hello, ${n}!`
  )
);

// Task that depends on another task's output
const shout = e3.task(
  'shout',
  [greet.output],
  East.function([StringType], StringType, ($, greeting) =>
    East.str`${greeting.upperCase()}!!!`
  )
);

// None of these names a runner, so each runs on the e3's own default: east-c
// with its standard library, which e3 comes with, and in a browser the page's
// own runtime with the same library.

// Name one to override it — discriminated union of stock runtimes
// (east-py, east-node, east-c) plus a `custom` escape hatch for raw argv.
const pyTask = e3.task(
  'py_task',
  [someInput],
  East.function([IntegerType], IntegerType, ($, x) => x.multiply(2n)),
  { runner: { runtime: 'east-py', platforms: ['east-py-std'] } }
);

// east-node — for a platform package written in JavaScript.
const nodeTask = e3.task(
  'node_task',
  [someInput],
  East.function([IntegerType], IntegerType, ($, x) => x.multiply(2n)),
  { runner: { runtime: 'east-node', platforms: ['@elaraai/east-node-std', '@elaraai/east-node-io'] } }
);

// A stock runtime reads each collection input lazily — a segment decoded as
// the program reaches it — unless `decode: 'whole'` decodes every input before
// the program runs: for a program whose reads land at random across an input.
const scattered = e3.task(
  'scattered',
  [someInput],
  East.function([IntegerType], IntegerType, ($, x) => x.multiply(2n)),
  { runner: { runtime: 'east-c', platforms: ['east-c-std'], decode: 'whole' } }
);

// Same effect via the custom escape hatch (uv-wrapped east-py):
const wrapped = e3.task(
  'wrapped',
  [someInput],
  East.function([IntegerType], IntegerType, ($, x) => x.multiply(2n)),
  { runner: { runtime: 'custom', command: ['uv', 'run', 'east-py', 'run', '-p', 'east-py-std'] } }
);
```

### `e3.streamTask(name, spec, fn)`

A stream task **emits** its output instead of returning it, into an output
kind that fixes `emit`'s signature and how the parts of the output combine.
Emission order is free: the runner sorts a set or a dict in runs of bounded
size and merges them, so a body never builds its output, and its memory does
not grow with the output.

```typescript
const events = e3.input('events', ArrayType(EventType));

// Global sequential state (running balances, event replay): with no
// partitioned input, the task is one unit with exact left-to-right semantics.
const balances = e3.streamTask('balances', {
  inputs: [events],
  output: e3.output.array(BalanceType),
}, ($, events, emit) => {
  const balance = $.let(0.0);
  $.for(events, ($, event) => {
    $.assign(balance, balance.add(event.amount));
    $(emit({ at: event.at, balance }));
  });
});

// A producer has no inputs: it loops over platform sources and emits, in any
// order — a keyed output is sorted for it.
const ingest = e3.streamTask('ingest', {
  inputs: [],
  output: e3.output.dict(StringType, RowType),
}, ($, emit) => { /* fetch pages, $(emit(row.id, row)) each */ });
```

| Output kind | `emit` | The parts combine by |
|---|---|---|
| `e3.output.array(T)` | `emit(t)` | concatenation: emission order within a unit, units in input order |
| `e3.output.set(T)` | `emit(t)` | union: an element emitted twice is held once |
| `e3.output.dict(K, V, { merge? })` | `emit(k, v)` | key: a key emitted more than once folds with `merge($, key, a, b)`, in input order; without `merge` a repeated key fails the task, naming it |
| `e3.output.fold(T, { zero, combine })` | `emit(t)` | every value emitted, folded with `combine($, a, b)` from `zero` in input order; the output is the result |

Spec fields: `inputs` (datasets, in the body's parameter order; an input
wrapped in `e3.partition` is one the work is split over, below), `output` (an
output kind), `runner` (a stock runtime — the `custom` one runs only a program
that returns its output) and `environment`. The body takes the inputs, then
`emit`, and returns nothing.

### `e3.partition(dataset, { by? })` — split the work over an input

Wrap a stream task's input in `e3.partition` and the body runs once per
**piece** of it, each piece a unit of its own — cached on its own, and run in
parallel under the budget — typed as the whole dataset: a key range of a Set or
Dict, a position range of an Array. The pieces' outputs combine as the output
kind says. Pieces are cut where the content says, at sizes that follow what
the input weighs: an input of at most 16 MiB is one piece, mid-size data is cut
into tens of pieces (some 20 at 100 MB, 50 at 1 GB), and from 2 GiB most pieces
hold 64 to 100 MiB of stored bytes. An append or an insertion re-runs only the
pieces it reaches, and the rest are served from the cache; an input that grows
past 256 MiB, 512 MiB, 1 GiB or 2 GiB is cut once more.

```typescript
const sales = e3.input('sales', DictType(SaleKeyType, SaleType));
const rates = e3.input('rates', DictType(StringType, FloatType));

// Per-key totals — a re-key, since the output key is not the input's: a key
// emitted more than once, in a piece or across pieces, folds with `merge`.
const bySku = e3.streamTask('by_sku', {
  inputs: [e3.partition(sales), rates],   // `rates` reaches every piece whole, opened lazily
  output: e3.output.dict(StringType, FloatType, { merge: ($, _sku, a, b) => a.add(b) }),
}, ($, sales, rates, emit) => {
  $.for(sales, ($, sale, key) => {
    $(emit(key.sku, sale.amount.multiply(rates.get(sale.currency))));
  });
});

// Huge → small: a fold.
const revenue = e3.streamTask('revenue', {
  inputs: [e3.partition(sales)],
  output: e3.output.fold(FloatType, { zero: 0.0, combine: ($, a, b) => a.add(b) }),
}, ($, sales, emit) => {
  $.for(sales, ($, sale) => { $(emit(sale.amount)); });
});

// Per entity, in order: rows whose `by` fields are equal are never split across
// pieces, so each piece holds whole accounts, in key order.
// (postings: a Dict keyed by { account, at, id })
const statements = e3.streamTask('statements', {
  inputs: [e3.partition(postings, { by: ['account'] })],
  output: e3.output.array(StatementLineType),
}, ($, postings, emit) => { /* a running balance per account */ });

// Reconcile two same-keyed datasets: both partitioned, cut at the same keys.
const delta = e3.streamTask('delta', {
  inputs: [e3.partition(today), e3.partition(yesterday)],
  output: e3.output.dict(SaleKeyType, FloatType),
}, ($, today, yesterday, emit) => { /* compare the two pieces */ });
```

- `by` names leading key fields, in order: `['account']`, or `['account', 'at.day']`, whose last entry reads the first field of `at`. It is data, checked against the key type when the task is defined.
- Two or more partitioned inputs are cut at the same keys, so they must be Sets or Dicts whose keys, or whose `by` fields, have the same types.
- An input not wrapped reaches every piece whole, opened lazily as every input is, so a keyed get reads only the segments it reaches. A change to it re-runs every piece.
- **The author's contract**, the only one: `merge` and `combine` are associative, `zero` is an identity of `combine`, and a partitioned body's combined result does not depend on where its input was cut.
- Refused when the task is defined, naming it: `e3.partition` on an `e3.task` input or of a value that is not a collection, a `by` naming anything but leading key fields, and co-partitioned inputs with no common key.

#### Which task?

Two questions: does the output fit in memory, and can the work be split over
an input?

| Workload | Use |
|----------|-----|
| The output fits in memory, computed in one pass | `e3.task` |
| Global sequential state: running balances, replay, simulation | `e3.streamTask` with no partitioned input |
| Ingest from external sources | `e3.streamTask` with no inputs, emitting in any order |
| Row-local derive, clean or validate over a huge input | `e3.partition` it and emit each row kept (`e3.output.array`, or a `dict` keyed as the input) |
| Enrich against a small reference, or sparse keyed reads of another huge dataset | `e3.partition` the big input, and pass the other unwrapped |
| Aggregate huge → small (KPIs, counts, top-k) | `e3.partition` + `e3.output.fold` |
| Per-key totals, latest per key, entity rollups, a re-key (shuffle) | `e3.partition` + `e3.output.dict` with `merge` (a Set: `e3.output.set`) |
| Per entity, sequential within it, parallel across entities | `e3.partition(dataset, { by: [<leading key fields>] })` |
| Reconcile two same-keyed huge datasets | two `e3.partition` inputs |
| Ordered steps whose number is data, each from the state the last left, a step worth a runner start (a rolling horizon, a period-by-period simulation, an iterative solve) | `e3.for`, or `e3.while` under a bound |
| ML training, or work East cannot express | `e3.customTask` |

### `e3.for(name, spec, body)` and `e3.while(name, spec, body)` — loops

A loop runs a few tasks once per **step**, in order, each step reading the
state the step before it left. `e3.for` runs a step per item of a collection
that is read when the loop starts, so the number of steps is data. `e3.while`
runs steps while a condition over the state holds, up to a bound. They mirror
East's `$.for` and `$.while`.

```typescript
const deliveries = e3.input('deliveries', ArrayType(DeliveryType));
const opening = e3.input('opening', StockType);

// A step per delivery: the stock after each, from the stock before it.
const stock = e3.for('stock', {
  over: deliveries,                        // an input, a record, or a task's output
  state: opening,                          // the state the first step runs from
  output: e3.output.array(StockType),      // optional: collects what each step returns
}, (step) => {
  const received = e3.task('received', [step.state, step.item], receiveFn);
  const line = e3.task('line', [received.output], East.function([StockType], ArrayType(StockType), ($, held) => [held]));
  return { state: received.output, output: line.output };
});

stock.state;    // <ws>.stock: the stock after the last delivery
stock.output;   // <ws>.stock_output: the stock after each, in step order

// Steps while the condition holds, at most `rounds` of them.
const rounds = e3.input('rounds', IntegerType, variant('value', 200n));
const balance = e3.while('balance', {
  state: initial,
  condition: ($, solution, _round) => East.greater(solution.residual, 0.01),
  max: rounds,
}, (step) => {
  const improved = e3.task('improved', [step.state], improveFn);
  return { state: improved.output };
});
```

The body is called once, where the loop is declared. It is handed datasets
that stand for the step — `step.state`, `step.item` (`e3.for`: an Array's
element, a Set's key, a Dict's `{ key, value }`) and `step.index`, an Integer
from 0 — defines ordinary tasks over them, and returns the dataset that is the
next state and, for a loop given an output kind, the step's output.

- A step's tasks are ordinary tasks, each with its own runner, and a stream
  task among them splits its work with `e3.partition` as it does anywhere.
  Tasks of a step that do not read each other run at once.
- A task the body defines that reads nothing of the step runs once, as any
  task does, and every step reads its output.
- A step is cached by what it read — the state it runs from, its item and the
  loop inputs its tasks read — so a longer collection runs only the new steps,
  and a changed item runs from its step on, until a step leaves the state it
  left before. A loop that failed or was stopped is taken up at the task that
  did not finish.
- `condition` is pure, synchronous East, checked before every step, the first
  too. `false` ends the loop, and so does reaching `max`; both are a success.
- **The author's contract:** each step task is a pure function of its inputs.
  A task that must differ by step reads `step.index`.
- A loop runs at most 100,000 steps. A loop inside a step, a `ui()` task in a
  step, and a state the body returns that reads nothing of the step are
  refused where the loop is declared, naming it.

### `e3.customTask(name, inputs, outputType, command)`

Defines a task that runs a shell command instead of an East function.

```typescript
import { East, StringType, ArrayType } from '@elaraai/east';

const processData = e3.customTask(
  'process',
  [rawData],
  StringType,
  ($, input_paths, output_path) =>
    East.str`python process.py -i ${input_paths.get(0n)} -o ${output_path}`
);
```

### `e3.function(name, fn, config?)`

Define a named function — invoked by name with arguments, result returned
inline to the caller. An argument is a value, or, in a call through a
workspace, one of its datasets, which the function reads where it is stored.
Unlike a task it is not part of the dataflow graph; calling it writes nothing
to the repository. Think "stored procedure" for on-demand compute.

```typescript
const add = e3.function(
  'add',
  East.function([IntegerType, IntegerType], IntegerType, ($, a, b) => a.add(b))
);

const pkg = e3.package('myapp', '1.0.0', someTask, add);
```

The signature (parameter and return types) is inferred from the East
function. The optional `config.runner` selects a known runtime
(`east-c`, `east-node`, `east-py`); without one the function runs on the e3's
own default, as a task does. The raw-argv `custom` runtime is not available for
functions. Results are returned inline and capped (1 MB by
default over the API); results that don't fit belong in a task output
dataset instead.

A function that needs what the workspace stores as well declares it, as a
stream task declares its inputs:

```typescript
const prices = e3.input('prices', DictType(StringType, FloatType));

const priceOf = e3.function('price_of', {
  inputs: [prices],        // read from the workspace at each call
  args: [StringType],      // what the caller passes
  output: FloatType,
}, ($, prices, sku) => prices.get(sku, ($, _sku) => 0.0));
```

The body takes the inputs, then the arguments. An input is anything a task
takes — an input, a task's output, a record — and `e3.package` collects it,
with what it depends on. A call through a workspace reads each input as stored
when it launches, pinned at its hash and named in the result; it waits for no
run, and nothing reruns when an input changes. The caller passes the arguments
alone. An input nothing has produced yet is refused, naming it. The package
route has no workspace to read from, so such a function is called through one
(`e3 call -w`). `async: true` builds the body with `East.asyncFunction`; an
`e3.partition` input, and the `custom` runtime with inputs, are refused.

A page holds edits nobody has saved: a builder's drags and typing, waiting for
Save. A function reads the workspace as saved, so it cannot see them — unless
it lists the record in `drafts`, and its caller passes the edits with the call:

```typescript
const jobsOn = e3.function('jobs_on', {
  inputs: [jobs],
  drafts: [jobs],          // a call may lay unsaved edits over jobs
  args: [StringType],
  output: IntegerType,
}, ($, jobs, press) => {
  const count = $.let(0n);
  $.for(jobs, ($, job) => {
    $.if(East.equal(job.press, press), ($) => { $.assign(count, count.add(1n)); });
  });
  return count;
});
```

A **draft** is a mutation call that is not committed —
`{ record, mutation, args }`, the arguments as the mutation takes them. A
call's drafts run in the order passed, each by the mutation's own program over
the state the one before it left, so the record's rows and every index of it
hold them as they would after the Save, and the body reads the record at that
state. A dataset argument naming a drafted record is read as saved, at the
state the drafts were laid over, so a function handed one reads the record
before and after the edit. Nothing is committed: no commit, no history, no
record moved, no task re-run — the record and what reads it stay as they were
for every reader of the workspace. The call itself keeps its drafts and the
states they leave as it keeps its arguments, for whoever may read the call,
and each draft's mutation runs as a Save's does, an execution recorded and
cached by its inputs. The result's `inputs` name the drafted state's hash, and
its `drafts` name each drafted record with the commit it stood at as the call
started, so a caller that holds another commit knows its edits were laid over
newer saves.

Listing a record is the author's word that the function is fit to run over
edits nobody saved: a function that sends a message or writes elsewhere lists
none. Each entry of `drafts` is a record one of the `inputs` reads, else the
declaration is refused, naming it. A draft of a record the function does not
list, an unknown mutation, and arguments of the wrong number or type end the
call `invalid`, naming the draft, and nothing runs. A draft the record refuses
ends the call as its Save would have ended, and the body does not run: `failed`
or `timed_out`, the first line of stderr saying which draft
(`draft jobs.patch (2 of 3) failed`), or `conflict`, naming the record, the
mutation and the draft's place, when the record changed under the edit. A draft carries no limits of
its own: its mutation runs under the call's, for what is left of the call's
timeout, and a call whose timeout ends once its drafts are all laid ends
`timed_out`, its first line `drafts laid (3 of 3), and the call's timeout ended
before its function ran`. Only a call through a workspace takes drafts — the package route reads
no workspace — and a task takes none: it reads what is saved.

### Records: `e3.record`

A record is audited state: written only through its mutations, each a commit
(parent, state, mutation, arguments, actor, time), and read like any dataset at
`.records.<name>`, so tasks react to it. A record is declared whole — its
initial value, its indexes, its mutations and its migrations, in one call,
never added to after — each part made by the builder its key is handed, typed
by the record's type, and read back by its name (`plans.mutations.reassign`,
`plans.indexes.by_owner`).

```typescript
import { DictType, East, IntegerType, NullType, StringType, StructType } from '@elaraai/east';

const counter = e3.record('counter', IntegerType, {
  initial: 0n,
  mutations: (mutation) => ({
    increment: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, ($, state, by) => state.add(by))),
  }),
});

const PlanType = StructType({ title: StringType, owner: StringType });
const PlansType = DictType(StringType, PlanType);
const plans = e3.record('plans', PlansType, {
  initial: new Map(),
  indexes: (index) => ({
    by_owner: index.key(East.function([StringType, PlanType], StringType, ($, id, plan) => plan.owner)),
  }),
  mutations: (mutation) => ({
    reassign: mutation.edit(East.function([PlansType, StringType, StringType, e3.mutation.editType(PlansType)], NullType,
      ($, state, id, owner, edit) => { $(edit.set(id, { title: state.get(id).title, owner })); })),
    patch: mutation.patch(),
  }),
});

const pkg = e3.package('planning', '1.0.0', counter, plans);
```

- `e3.record(name, type, { initial?, indexes?, mutations?, migrations? })` — `initial` is the record's `$init`, which the deploy mints. Omit it for a record whose first state is data that arrives after the deploy: the record is unassigned until `e3 seed <repo> <record> <file.beast2> -w <ws>` (or a host's intake) commits that state as its `$init`, its dependents waiting meanwhile — a run leaves them waiting and goes on without them — so they never run on an empty value. A part's functions are typed by the record's type, so name the type (`PlansType`) to write them; each part takes `{ runner? }` last.
- `mutations: (mutation) => ({ … })` — the record's mutations by name, each an identifier:
  - `mutation.reduce(fn)` — `(state, ...args) => state`, over any record.
  - `mutation.edit(fn)` — `(state, ...args, edit) => Null`: the body reads the state lazily and writes through `edit.set`, `edit.delete` and `edit.update`, so a write costs the segments it touches. For Dict and Set records. `e3.mutation.editType(type)` is the type of `edit`.
  - `mutation.patch()` — no body: the argument is the change, a `PatchType` of the state. For Dict and Set records.
- `indexes: (index) => ({ … })` — the record's indexes by name:
  - `index.on([...fields])`, `index.key(fn)`, `index.keys(fn)`, each with `{ value? }` — a second collection over a Dict record, in another order, maintained in the same commit; pages and key searches take it by name.
  - `index.interval | area | flatSeries | summary | totals({ on?, … })` — an index whose keys the SDK generates, for a time window, a 2D window, a block of keys over time tiles, each key's totals a tile, or the whole record's: `{ on, node, at }`, `{ on, area }`, a series' `{ on, key, level, tile }` (each event filed once, at the level its length fits, #1433), a summary's `{ on, key, tile }` and the record's totals' `{ on, tile }` — the row's leading fields under `on`, e3's own parts beside them, so no field name is reserved (the **e3** skill's Interval and area indexes, and its Series, summary and totals indexes).
  - `index.nestedSeries({ collections, tile, summary?, totals? })` — the nested form: every collection a record's rows nest, each field declared with a builder of `index.nestedSeries` — `items({ from, to })` or `items({ at })` for things people drag (`{ rollup: true }` files each under every ancestor too), `values({ rollup? })` for a value per instant (a rollup keeps every parent's subtotals), `rows({ … })` for child rows, `recursive()` for more rows like the one listing it. Each item is filed once under `{ collection, row, path, run, level, tile, item }`, each node's totals kept a tile at a time at each period `summary` lists (`summary: ['week', 'month']`; none where it is left out); the record's other indexes then carry each row without its collections, and a write is maintained by its patch (#1434; the **e3** skill's Nested series indexes). Beside it e3 keeps its span, `<index>_span`, never declared: the record's totals — each collection's tiles across the rows at each period `totals` lists (a month, a quarter and a year where it is left out), keyed `{ collection, level, tile }`, with how many items or values touch each and the milliseconds its items cover, summed as a summary's totals are — a collection's first and last tile held at a period are its span, and its tiles' counts how much it holds in each (#1438). An item counts once in each tile of a period it touches, so a period is read as it is kept, never added up from a finer one, and a reader's `totals` names the period it reads, `tile`, where the index keeps several.
- `migrations: (migration) => [ … ]` — `migration.value | rows | rekey(name, fn)`, the steps a deploy runs when a record's type changes between package versions, in the order listed (`e3 workspace deploy`'s `--schema`, below).

Every function here is pure, synchronous East: a mutation runs again against
fresher state when its write conflicts, and an index or a migration runs again
wherever it is rebuilt or not yet applied.

### `e3.package(name, version, ...items)`

Bundles inputs and tasks into a package. Dependencies are collected automatically.

```typescript
// Only need to pass leaf tasks - dependencies are collected automatically
const pkg = e3.package('myapp', '1.0.0', finalTask);

// Or pass multiple items explicitly
const pkg = e3.package('myapp', '1.0.0',
  input1,
  input2,
  task1,
  task2
);
```

### `e3.export(pkg, zipPath, options?)`

Exports a package to a `.zip` file for import into a repository.

```typescript
await e3.export(pkg, '/tmp/myapp.zip');
```

A body that calls `East.importFunction(pkg, name, type)` has the function's IR
embedded at export, so the task runs as pure IR on any runner. A package of the
project's uv or npm workspace is exported by the export itself — `east-py
export-functions` on a python member's root module, `east-node
export-functions` on a node member's built `./functions` export — in one
process per package however many tasks import from it, `cores` packages at once
(the CPUs by default; a source deploy or a watch passes its `-j`). A python
member's manifests are kept in `node_modules/.cache/e3/functions` under the
directory the export runs in, keyed on its sources and those of the local
packages it depends on, the workspace's `uv.lock` and `pyproject.toml`, and the
east-py that exports it, so a redeploy whose python has not changed runs no
export; deleting the directory clears it. A source deploy prints a line for each
such package: `exported <n> function(s) of <pkg> (east-py export-functions)`, or
`reused <n> function(s) of <pkg>, unchanged since its last export`. `functions`
takes manifests built elsewhere, which win for their package.

---

## CLI Reference

### Repository Commands

```bash
e3 repo create <repo>             # Create repository (local path or remote URL)
e3 repo remove <repo> [-r]        # Remove repository (-r to remove workspaces first)
e3 repo status <repo>             # Show repository status (packages, workspaces)
e3 repo gc <repo> [--dry-run] [--keep-runs <n>] [--keep-days <d>]   # Remove old history and unreferenced objects
```

The `repo remove` command will refuse to remove a repository that contains workspaces unless the `-r` (`--recursive`) flag is provided. With `-r`, all workspaces are removed before the repository is deleted.

`repo gc` bounds the history a repository keeps before it removes the objects
nothing names, the environments built for them, and the layers kept of those
for a rack. It keeps each workspace's last 10 runs (`--keep-runs`), every
run from the last 7 days (`--keep-days`) and the run its current state came
from, with every execution those runs used; every execution a workspace's
current state is served from, so a re-run stays cached; every execution from
the last 7 days; and whatever is still running. An attempt recorded running
whose runner has gone, and whose owner too when one is recorded, cannot
finish: it is recorded interrupted, and goes as any that ended. Every other execution — its record
and its logs — and run record goes, and the outputs only they kept go with
them. `--dry-run` reports what would go without deleting anything.

### Package Commands

```bash
e3 package import <repo> <zipPath>       # Import package from .zip
e3 package export <repo> <pkg> <zipPath> # Export package to .zip
e3 package list <repo>                   # List installed packages
e3 package remove <repo> <pkg>           # Remove a package
```

### Workspace Commands

```bash
e3 workspace create <repo> <name>                            # Create empty workspace
e3 workspace copy <repo> <from> <to>                         # Make <to> what <from> is now: made, or replaced whole
e3 workspace deploy <repo> <ws> <pkg>[@<ver>]                # Deploy a package
e3 workspace deploy <repo> <ws> --from-zip <path.zip>        # Import + create + deploy in one shot
e3 workspace deploy <repo> <ws> … --skip-file-sources        # Leave `file`-source inputs unset
e3 workspace deploy <repo> <ws> … --schema <policy>          # A record that cannot be kept as it is: migrate (default), fail, or reset
e3 workspace deploy <repo> <ws> … --inputs <policy>          # An input someone set: keep-edited (default) or reset
e3 workspace deploy <repo> <ws> … --allow-drop-records       # Drop a record the package no longer declares, with its state and history
e3 workspace deploy <repo> <ws> … --plan                     # Say what the deploy would do to each record, index and input; write nothing
e3 workspace export <repo> <ws> <zip>                        # Export workspace as a package
e3 workspace list <repo>                                     # List workspaces
e3 workspace remove <repo> <ws>                              # Remove workspace
e3 workspace status <repo> <ws>                              # Detailed status (tasks, datasets, locks)
```

A deploy decides what to do with each record before it writes anything. It
mints a new record's `$init` commit from its initial value (a record declared
with none is left unassigned until `e3 seed` commits its first state, the
tasks over it waiting), keeps
one whose migrations have all been applied (with a `$deploy` commit when the
package changed), and runs the migrations a workspace has not applied, a
`$migrate:<name>` commit each. A record whose type changed with no migration,
or whose applied steps the package's chain does not start with, is refused,
and so is a record the package no longer declares, unless
`--allow-drop-records`. `--schema fail` runs no migration and refuses instead;
`--schema reset` resets such a record to the package's initial value, with a
`$reset` commit, or sends one declared with none back to unassigned. `--plan` prints the plan
and writes nothing. From a zip or a source it imports nothing: it reads the
package from the zip where it is. A server plans only a package it holds, so
there it is refused: `e3 package import` the zip, then plan the package by
name.

It decides what to do with each input too. An input holding the value the
deployed package gave it takes the new package's value, so a default changed
in source reaches every input nobody set. An input someone set — with
`e3 dataset set`, or through an app — is kept while its type is the new
package's, unless `--inputs reset`, which gives it the new package's value too.
One whose type changed takes the new package's value under either policy, and
the deploy says it reset it, and why. An input the new package takes from a
file takes its file, and one the package no longer declares goes. One the
deployed package took from a file takes the new package's value under either
policy, since a value set since cannot be told from the file's, and the deploy
says so. A deploy prints each input it keeps, resets or drops, and `--plan`
prints every input's fate; a deploy that kept one names `--inputs reset`, and
when `--inputs reset` alone reset one, it says to deploy without it to keep
them.

A deploy keeps each task output that the execution cache serves for the task's
code and inputs as they are after the deploy; the rest wait for the next run.
A task whose code or inputs changed is left unset, and so is every task below
it; nothing is executed. A local deploy names the outputs it kept
(`kept 3 task outputs from earlier runs: …`), and a run after it serves each
of them from the cache. So a workspace a package that has run is deployed to
again holds each output the cache serves at once, not none. Keeping them
takes at most 30 s past the graph's read, and a batch of writes; a keep cut
short keeps what it wrote, says so, and leaves the rest to the next run, and
the deploy succeeds. The deploy holds the workspace until the keep has ended:
meanwhile `e3 dataset set`, `e3 mutate` or `e3 dataflow run` on that
workspace is refused at once, not queued.

`workspace copy` makes `<to>` the workspace `<from>` is now: its package and
every input, record and task output, so nothing needs to run again. Within a
repository every value is shared by its hash, so the copy writes refs only: its
cost follows the number of datasets, never their size, and a write to either
workspace afterwards leaves the other as it was. A `<to>` that exists is
replaced whole, its runs going with it. Copy production to staging, deploy the
next release there and try it on production's data; production is untouched
until you deploy to it. The copy is refused while a dataflow runs in `<to>` or
a deploy, a removal or an export holds `<from>`; a run in `<from>` goes on while
it copies, and each output is copied as it stood before the run wrote it or
after.

### Dataset Commands

Dataset paths use the flat form `<ws>.<name>`. The CLI resolves `<name>` against the workspace's inputs and task outputs automatically — no `.tasks.X.output` or `.inputs.X` ceremony.

```bash
e3 dataset get <repo> <ws.name> [-f east|json|beast2] [-o <path>]   # Print or stream to file in O(1) RAM
e3 dataset set <repo> <ws.name> <file> [--type <spec>] [--type-file <path>]   # From a .beast2 or .east file
e3 dataset set <repo> <ws.name> --from-file <path.beast2> [-j <n>] [--memory <size>]   # Take a beast2 file in as the value
e3 dataset list <repo> <ws> [-l]                 # List paths (with -l for type/status/size table)
e3 dataset status <repo> <ws.name>               # Kind, type, status, size (+ segments/rows for a collection)
e3 dataset find <repo> <ws> <pattern>            # Substring or glob (`*`, `?`) match
```

Examples:

```bash
e3 dataset get . dev.name             # Read an input
e3 dataset get . dev.greet            # Read a task output
e3 dataset set . dev.name data.east   # Set an input from a file
e3 dataset set . dev.table --from-file ./deliveries/TABLE.beast2   # Re-point an input at a delivery
e3 dataset find . dev '*output*'      # Find names matching a glob
```

Every set checks the value's type **equals** the dataset's declared type —
not merely assignable, since runners decode by the declared type — and
refuses a mismatch before anything is written, naming the dataset, both types
and the first differing field. `--from-file` never holds the file whole: its
hash is streamed and its header checked by ranged reads; a collection is then
taken in by intake units on the runners, as a deploy takes a file source in —
bytes the store has taken before cost only their hash — and any other value
enters the object store as a copy, unless the store holds it already, so the
file stays yours to write again. It says how
far it has got, as a deploy does, and `-j` and `--memory` set the budget its
intake units run under. Against a remote
repository the file is streamed through the transfer protocol and checked the
same way at the server's commit. `--type`/`--type-file` on a `.beast2` argument
is checked against the file's own header rather than silently overriding it.

The resolver gives `did you mean` suggestions on typos:

```
$ e3 dataset get . dev.gret
Error: 'dev.gret' not found in workspace 'dev'. Did you mean:
  dev.greet  (task-output)
```

`--type-file <path>` accepts a `.east` schema file in place of an inline `--type` string — handy when the type spec is too complex to escape on the shell.

### Record Commands

A record is written only through its mutations — a raw `dataset set` on one is
refused — and `-w` names the workspace that holds it. Read its state with
`dataset get`, like any dataset.

```bash
e3 mutate <repo> <record.mutation> [args...] -w <ws> [-v]    # Apply a mutation; args are .east literals or .beast2/.json/.east files
e3 load <repo> <record.source> [file|-|@<dataset>] -w <ws> [--from-file <path.beast2>] [--hash <sha256>] [--no-wait] [--force] [-j <n>] [--memory <size>] [-v] [--json]   # Load a manual delivery into a composite record source via its FIFO queue
e3 seed <repo> <record> <file.beast2> -w <ws> [-j <n>] [--memory <size>]   # Commit a record's first state from a beast2 file, as its $init (a record declared with no initial value; local repositories)
e3 history <repo> <record> -w <ws> [--limit <n>] [--from <hash>] [--delta]   # The commit chain, newest first (--delta: local repositories)
e3 verify <repo> <record> -w <ws> [--structural|--segments|--equivalence] [--history-limit <n>] [--json]   # 3-tier streaming record integrity check (local repositories)
e3 reindex <repo> <record> -w <ws> [--index <name>]          # Rebuild an index from the record (every one by default)
e3 compact <repo> <record> -w <ws>                           # Collapse the history to a $compact root; the state is kept
```

### Task Commands

```bash
e3 task list <repo> <ws>                         # Tasks in workspace, with the status of each one's latest run
e3 task logs <repo> <ws.task>                    # Last 200 lines of a task's logs
e3 task logs <repo> <ws.task> -n 50              # Last 50 lines
e3 task logs <repo> <ws.task> --all              # The whole log, however large
e3 task logs <repo> <ws.task> --follow           # Tail, then stream live output
e3 task logs <repo> <ws.task> --execution <taskHash>/<inputsHash>/<executionId>   # One execution's own log (local repositories)
```

Logs are shown from the end, since that is where a failure lands. When earlier
output was left out, a notice says so and how to get it; `--all` pages through
the whole log rather than holding it in memory. `--follow` picks up from the
current end of the log, so live output starts immediately regardless of how much
backlog there is. A split task's log is the account of its units: each piece
and merge unit is an execution of its own, named on its `piece n/N …` or
`merge level l/L unit u/U …` line by `task=<taskHash> inputs=<inputsHash>
execution=<executionId>`, and `--execution <taskHash>/<inputsHash>/<executionId>`
shows one unit's own runner output. A loop's log is the account of its steps
the same way: a `task k/N <name> …` line for each task of a step, naming its
execution, and a `step k/N …` line as the step ends.

### Dataflow Commands

```bash
e3 dataflow run <repo> <ws> [--filter <pattern>] [-j <n>] [--memory <size>] [--force] [-v] [--rack|--no-rack|--rack-only]
```

`-j` / `--jobs <n>` and `--memory <size>` are the budget of the runner processes
e3 spawns. `-j` is its cores: the runners in flight at once, across the
dataflow's tasks and the pieces and merge units of its split tasks alike (every runner takes one, first come first served, whatever launched it).
`--memory` is the memory those runners may reserve between them, as `8G` or
`512M`. They default to `E3_JOBS` and `E3_MEMORY`, else to what e3 may use: the
CPUs of its affinity mask, capped by a cgroup quota, and the cgroup's
`memory.max` or else physical memory, less a reserve for e3 and the OS.

A unit of a split task reserves the largest peak memory a unit of its stage
(its pieces, or one level of its merges) has reached in the run. On Linux and
macOS a guard stops the newest such unit when the runners together pass the
budget, and runs it again once there is room; so there a stage starts all its
units at once, as many as fit, each reserving the task's peak the last time it
ran, or the first time what the largest piece holds of its rows decoded, as its
program reads them — two segments of an input it only loops over, the segments
its keyed reads keep of one it reads by key, all the rows of one it uses any
other way, each row at what a sample of the input's rows weighs by its type —
with its merges reserving the peak the pieces reached; the peaks the stage
reaches take over as units finish. On Windows, which has no guard, each stage
runs its first unit alone to measure it, then fans out. Anything else reserves
nothing.

`e3 watch`, `e3 run`, `e3 call`, `e3 mutate`, `e3 reindex` and
`e3 workspace deploy` take the same two flags for a local repository, a deploy
taking its file sources in `-j` at a time, and a source deploy or a watch
exporting its workspace packages' functions `-j` at a time, a process each (on
this machine whatever the repository: against a server, as many at once as
this machine has CPUs); `e3 dataset set --from-file` and
`e3 seed` take both for their intake units. Against a server the CLI refuses them, since the
server runs the work under its own budget (`e3-api-server -j` / `--memory`).

A local run gives every execution a scratch directory — its inputs are marshalled
there and its output written there before it is stored — inside the repository,
under `<repo>/tmp/scratch`, or under `E3_SCRATCH_DIR` when that is set. Inside
the repository it is on the object store's own filesystem, so an output never
waits in memory on a tmpfs temp directory, and one that is not a collection is
stored by a link rather than a copy. Each directory is named after its execution and the process that owns
it; one left behind by a process that died is removed by the next
`e3 dataflow run` or `e3 repo gc`.

`-v` / `--verbose` forwards `-v` to each task's runner so it prints how each
input was read — opened lazily, and what reading it came to, or decoded whole,
and the resident memory that added — and a timing/perf block (load, compile,
execute, output, total + peak RSS) to the task's logs
(`e3 task logs <repo> <ws>.<task>`). It is a pure runtime toggle: it never
affects task hashes or caching, so a cached task stays cached whether or not you
pass it — combine with `--force` to see the block for an already-cached task. The
same flag works on `e3 run`, `e3 call`, and `e3 mutate`, against **local and
remote** repositories (remote sends it as a `?verbose=1` query param). All three
known runtimes (east-node, east-py, east-c) print the identical block.

A loop is one task of the run. The run prints `[STEP] <loop> <k>/<n>` as each
of its steps ends, and each unit of a step's split task as
`[PART] <loop>.<task> …`; a step's runners take their cores and memory from the
same budget.

A task whose input nothing has set — an input never set, or a record declared
with no initial value whose first state is not yet committed — is left
waiting, and so are the tasks downstream of it: the run prints `[WAIT]` for
each, naming the input, completes without them, counts them under `Waiting:`,
and runs them once the input is set — in the same run, when it is set while
the run is in flight.

After a successful run, the CLI prints the resolved task output paths so you can read them straight away without having to walk the tree:

```
Summary:
  Executed: 2
  Cached:   0
  Failed:   0
  Skipped:  0
  Waiting:  0
  Duration: 412ms

Outputs:
  dev.greet  14 B
  dev.shout  16 B
```

### Rack Delegation

Keep a local repository and delegate selected task bodies to a rack. The rack
reaches this machine's hub over HTTPS and pins the hub's own certificate by its
SHA-256, usually through an SSH reverse tunnel to a relay, with the hub on the
loopback. First enroll a prepared worker VM, then choose which task names may
run there once its service and capacity are active:

```sh
e3 rack enroll --listen 127.0.0.1:7331 --allow 127.0.0.1 \
  --advertise-url https://relay.example:7401 --label workshop
# Inside the prepared worker VM, run the printed configure/enroll commands.
# Enter the source origin, certificate SHA-256 and token at their hidden
# prompts; no secret arguments. Enrollment observes registration, not service
# activation or task readiness.
e3 rack policy . set 'train_*' rack --size large --gpu
e3 rack policy . set 'score_*' rack --memory-limit 8G
e3 rack policy . set 'rollup_*' rack --merges local
e3 rack policy . defaults --keep session
e3 dataflow run . dev --rack
e3 watch src/index.ts . dev --start --rack
e3 rack list
e3 rack status
e3 task logs . dev.train_model --follow
```

The local planner checks caches and sends a task or split-task unit's complete
input object graph to a compatible agent. The agent executes it and returns
logs and output objects; the local session verifies the entire output graph
before recording success. Task hashes and cache keys do not depend on placement.
Local work and fallback retain the existing `-j` / `--memory` budget.

Routing is disabled by default. `e3 rack policy . enable` enables it for future
runs; `--no-rack` overrides that setting. Rules use whole-name `*` / `?` globs
and the first match wins. Unmatched tasks stay local unless the policy mode is
`auto`. Stock runtimes are supported, and so is a task that declares a
`python` or `node` environment, with the project platform packages its runner
names; custom commands remain local. Host-dependent platform calls remain
local unless a rule explicitly uses `--allow-host-access`.

A rack runs a split task's pieces as a local run does: every piece of a stage
is leased at once, as many as the rack has room for, and the rest wait in its
queue. Each lease says the cores it takes, what it **reserves**, and its
**cap**, the most memory it may use. A piece takes one core, reserves what the
task was measured to need and is capped half as much again, as a local piece
is; a whole task takes its `--size`'s cores (`serverless` 2 cores and 2 GiB,
`small` 2 and 4, `medium` 4 and 8, `large` 8 and 16, `xlarge` 16 and 32) and
reserves its cap, its rule's `--memory-limit`, else its size's memory. A rack
books what each lease reserves, so it holds as many pieces as a local run
would, and lets each grow to its cap; should its host run short of memory, it
stops the newest piece, which runs again reserving what it reached, as a local
run's guard does. A piece that outgrows its cap is stopped and runs again under
a cap half as large again; a whole task that does fails, naming
`--memory-limit` and `--size`.
A task's first run, which nothing has measured, books each piece at the cap
of e3's estimate, as a local run reserves it, so it is as wide as a later run,
and no piece runs first to measure the rest. `--memory-limit` is a ceiling on
one piece's cap, never a request. `--gpu` asks for a rack's GPU: an `east-py`
task's, on `py-datascience`, or an `east-c` task's whose platforms name
`east-c-datascience`, on `c-datascience`, which goes only to a rack whose
report names `c-datascience-gpu` and runs here (`no-rack-holds:gpu`) while
none that does could hold it.
A split task's merge and combine units run on the rack with its pieces unless
its rule says `--merges local`, or the policy's `defaults --merges local` does
for every rule that names none. Each piece's output comes back here as it
ends, so a merge run here fetches nothing up the link, where one on the rack
fetches every piece it merges; it runs under this machine's `-j` / `--memory`
budget, as a spilled unit does. Keep `--merges rack` for a task whose merges
need more memory or cores than this machine has. A merge kept here is never a
rack's work: `--rack-only` and `e3 run --rack` leave it here too, and the run's
summary does not count it among the work that ran locally.
A rack that keeps a scope's objects keeps what a split task's pieces made for
its merges, until the task ends. `e3 rack policy . defaults --keep session`
keeps what every rack lease of the session made, for the session's later
tasks: a session is one `e3 dataflow run`, or one `e3 watch --start --rack`
across its re-runs. A task whose input a rack made earlier in the session is
offered first to that rack (for up to 5 s) when that rack could run it — its
tier, and enough cores, memory and GPU — reads its input there rather than
over the link, and, under a policy that weighs fetches (`defaults
--weigh-fetch`, off unless you turn it on), is weighed as fetching none of it.
The default is `split`.
`session` keeps task data on a rack longer: until the run or the watch ends,
or no lease has used it for an hour (a watch idle that long between edits
loses the copies, and later work fetches as it would), within the rack's own
bound on what it keeps; a rack's agent that keeps no scopes is given none.
`e3 rack list` shows each rack's cores, memory and GPUs, and what is free. A
run says what happens, and sums its rack work up as it ends:

```text
Rack: workshop (56 cores, 262 GB, 1 GPU, e3 1.0.108, environments for x86_64-manylinux_2_28)
  [ENV] 3f9a2b1c0d4e for x86_64-manylinux_2_28: building
  [ENV] 3f9a2b1c0d4e built in 48 s: 4 layers, 2.1 GB (1 new)
  [RACK] train_model → workshop (cap 16 GB)
  [RACK] embed_rows waiting: needs 8 cores and 16 GB, workshop has 12 cores and 9 GB free
  [RACK] score_rows outgrew its 3 GB cap on workshop: runs again under 4.5 GB
  [RACK] score_rows stopped on workshop at 2.6 GB, its host short of memory: runs again reserving 2.6 GB
  [LOCAL] fit_curves (environment:native-package:fastfit)
Rack summary: 1 task and 12 units on workshop · 1 waited for capacity (longest 38 s) · 1 ran again · 0 transfers retried · 1 ran locally
```

For a task that declares an environment, this machine installs the
environment a second time for the rack's platform, with the same frozen
installs, and packs it as layers the rack fetches through the hub (`[ENV]`).
No container runtime is needed on either machine, nothing is compiled for the
rack, a second run builds nothing, and a change to the project's code makes
one small new layer. A task whose environment cannot go runs here and says
why on its `[LOCAL]` line: a `tools` or `image` environment, a Windows
launching machine, a rack that composes no environment, a dependency with no
wheel for the rack's platform, or a project package that compiles native code.

Busy racks spill to local execution by default. `--rack-only` waits for
compatible capacity, while retaining infrastructure fallback: work waits two
minutes for an unhealthy rack to come back, and is leased once more after a
failed transfer, before it runs locally. A rack's own fault never fails a run.
Task failures, timeouts and cancellation do not automatically rerun locally.
The policy can opt into retrying task failures. Rack flags are refused for
remote URLs; on a local API server use `e3-api-server --repos ./repos --rack`
with the optional matching `@elaraai/e3-rack` package installed.

`e3 run` and `e3 call` take `--rack` and `--rack-only` too, for the one task or
call they name: the flag sends it to a rack whatever the policy selects, and a
rule that matches its name still sizes it (a call's is `fn:<name>`, an IR
file's call's `fn:<the file's name>`). What a rack cannot run runs here, and
the command says why:

```sh
e3 run . acme-forecast.train ./sales.beast2 -o ./model.beast2 --rack
e3 call . -w dev train_once @.inputs.sales --rack        # [RACK] fn:train_once → workshop
e3 call . --ir ./score.beast2 '[1.0, 2.0]' 5 --rack
e3 call . -w dev read_config --rack                      # [LOCAL] fn:read_config (host-coupled:fs_read_file)
```

`e3 run --rack` leases a whole task's body, or a split task's pieces and
merges, as a dataflow run does, and ends with the rack summary. A call is a
lease of its own, sized as a whole task is: its arguments past 192 KiB, and a
value past 192 KiB, travel as objects of the repository through the lease's
data path. A call's lines go to stderr, so its value can be piped. A call has
the CLI's ten minutes, unless a rack rule that matches `fn:<name>` sets a
timeout, which it then has instead: its drafts and its function share it, the
function's part counted from when its lease is queued. Ctrl-C
leaves a call's lease, or a run's, and its rack is told to stop it. A local
API server's calls stay local.

Plain HTTP (`e3 rack config --no-tls`) is for a TLS terminator in front of the
hub, and is served only on the loopback or a private address, to the addresses
`--allow` names. A tunnel of one SSH connection carries every transfer in one
TCP window: `e3 rack config --data-origin <origin>`, repeated, names further
origins of the same listener (more `ssh -R` connections to more relay ports),
over which the hub spreads the data URLs of a rack that takes them, beside the
advertised origin. Use `e3 rack list`, `e3 rack remove <id-or-label>` and
`e3 rack stop` to manage the shared hub. See the
[rack setup guide](packages/e3-rack/README.md) for tunnels and certificates,
worker prerequisites, encrypted connection configuration, which sources may
share a worker, independent VM allocations, policy commands, version
compatibility and the remaining managed host/source lifecycle and
capacity-activation work.

### Ad-hoc Run

```bash
e3 run <repo> <pkg.task> <inputs...> -o <out>
e3 run <repo> <pkg@1.0.0.task> <in.beast2> -o <out.beast2> [-v]
e3 run <repo> <pkg.task> <inputs...> -o <out> --rack   # on an enrolled rack (above)
```

Task spec uses dots: `pkg.task` (or `pkg@version.task`); a bare package name
runs the greatest version the repository holds. Slashes are no longer accepted.
Each input file is taken in as `e3 dataset set --from-file` takes one, saying
how far it has got: a collection by intake units, a piece of its segments
each, never read whole, so a task split over it runs in pieces; any other value
as a copy of the file, which stays yours to write again. Each is checked by
its header, as a delivery is, and is not decoded whole. The output is written
to `-o` as the value itself, a collection from its segments a segment at a
time: the file at `-o` is replaced, never written into, as `e3 call -o`
replaces its own. In a directory you may not write, where nothing
can be made beside it, a file nothing else links to is written into, and one
another name links to is refused.

### Call (named functions)

```bash
e3 call <repo> <pkg.fn> [args...]            # call by package: pkg.fn or pkg@1.0.0.fn
e3 call <repo> -w <ws> <fn> [args...]        # call the workspace's deployed package
e3 call <repo> -w <ws> <fn> @.inputs.sales 5 # pass a dataset of the workspace
e3 call <repo> -w <ws> <fn> [args...] --draft <record>.<mutation> [args...]  # over an unsaved edit; nothing is saved
e3 call <repo> <pkg.fn> 2 3 -o sum.beast2    # write raw result to a file
e3 call <repo> <pkg.fn> 2 3 -v               # print the runner's timing/perf to stderr (local repos)
e3 call <repo> --ir score.beast2 '[1.0, 2.0]' 5                 # a function from its IR file
e3 call <repo> --ir score.beast2 --runner east-node 5           # on east-node, in place of east-c
e3 call <repo> --ir score.beast2 --platform none 5              # given no platform package
e3 call <url> -w <ws> --ir score.beast2 @.inputs.sales 5        # one of a server's one-shot calls
e3 call <repo> -w <ws> <fn> @.inputs.sales --rack               # on an enrolled rack (above)
```

Arguments are `.east` literals (`5`, `"hello"`, `[1.0, 2.0]`) or paths to
`.beast2` / `.json` / `.east` files, parsed against the function's declared
parameter types. With `-w`, an argument written `@<keypath>` is that dataset
of the workspace — no East literal starts with `@` — which the function reads
where it is stored, at the hash it holds when the call starts, as a task reads
its inputs: a large collection is never sent with the call. Without `-w` one is
refused, and an unassigned dataset is refused before anything runs. A function
that declares inputs reads them itself, so it is given its arguments alone and
called with `-w`; without it, it is refused, naming its inputs. On success
the decoded result prints to stdout; failures
(wrong arity, runtime error, timeout, over-size result) exit non-zero with
a diagnostic. Calls are graph-free — they trigger no dataflow and change no
dataset or record of the workspace; a call on a rack writes its program, and
an argument or a value too large to travel inline, as objects nothing names,
which `e3 repo gc` removes.

With `-w`, each `--draft <record>.<mutation> [args...]` lays an unsaved edit
over a record the function lists in `drafts`: the mutation runs as `e3 mutate`
would run it, its arguments read the same way, and the function reads the
record at the state that leaves. Nothing is saved. Drafts are laid in the order
written, each over the state the one before it left:

```bash
e3 call . -w dev jobs_on '"P1"'                                    # as saved
e3 call . -w dev jobs_on '"P1"' --draft jobs.move '"j2"' '"P1"'    # with j2 moved, unsaved
e3 call . -w dev jobs_on '"P1"' --draft jobs.move '"j2"' '"P1"' --draft jobs.move '"j1"' '"P2"'
```

`--draft` reads every word up to the next option, so it is written after the
call's own arguments, or the drafts are ended with `--`. A draft ends where its
mutation's arguments do — as many words as the mutation declares — and a word
that starts with a dash is written `--draft=<word>`. A draft that names no
record or mutation of the workspace, or whose arguments do not match, is
refused before anything runs, named by its place (`Draft 2 (jobs.move): …`). A
draft the record refuses ends the call before the function runs, and exits
non-zero saying which:

- `Draft jobs.patch (2 of 3) failed with exit code: 1; the function did not run`
- `Draft jobs.patch (2 of 3) had not been laid when the call timed out after 600000ms; the function did not run`
- `The call's drafts were laid, and its timeout of 600000ms ended before the function ran: the function did not run`,
  when laying them took all of the call's time
- `Draft jobs.patch (2 of 3) conflicted: … — the edit no longer matches the record; re-read it and call again`,
  when the record changed under the edit

The objects a drafted state is made of are stored, and named by nothing once
the call is gone, so `e3 repo gc` collects them. With `--rack`
the drafts are laid here, over this repository's records, and the function
runs on the rack.

`--ir <file>` calls the function an IR file holds — a `.beast2` bundle, or the
`.json` / `.east` a runner's CLI reads — with no package: its signature is read
from the IR, its arguments are read against it as a named call's are, and it is
named by the file's name. It runs on `--runner` (`east-c`, the default,
`east-node` or `east-py`) with that runtime's standard platform package, or the
packages `--platform` names, repeated. A package is one runtime's, so naming one
takes `--runner` too; `--platform none` names none, which makes a platform-free
call. A local repository runs it here, or with `--rack` on a
rack. A server's URL needs `-w`: the call is one of the workspace's one-shot
calls, kept and polled as a workspace function's call is, under the grant the
server gives you — a reader runs a platform-free call alone, and is refused any
other with the server's reason. It reads no record,
so it takes no `--draft`.

### Watch / Live Development

```bash
e3 watch <source.ts> <repo> <ws> [--start] [--schema <policy>] [--inputs <policy>] [-j <n>] [--memory <size>] [--abort-on-change]
```

The source file is the first argument — that's the thing you're editing, the rest is plumbing. `-j` and `--memory` are the budget its deploys and the runs `--start` launches share, as for `e3 dataflow run`. `--schema` and `--inputs` are the deploy's (`e3 workspace deploy`); a record whose type changes with no migration stops the watch, naming `--schema=reset`, and each save keeps the inputs someone set while their types are the package's, naming `--inputs reset`, which resets them all, and says which inputs it resets.

**Cancellation:** Press Ctrl-C in a running `e3 dataflow run` to abort it. In watch mode, `--abort-on-change` cancels in-flight runs when files change.

### Utilities

```bash
e3 completion install            # Detect $SHELL and wire up tab completion
e3 completion uninstall          # Undo
e3 completion {bash|zsh|fish}    # Print the raw script if you'd rather install it yourself
```

`e3 completion install` is the recommended way — it edits the right rc file once, idempotently. After install, restart your shell (or `source ~/.bashrc` / `source ~/.zshrc`).

Completion covers subcommands, flag names, format enums, workspace names, and dataset paths. Dynamic lookups go through a hidden `e3 __complete` handler.

### Authentication Commands

For remote servers that require authentication:

```bash
e3 auth login <server>            # OAuth2 device-flow login
e3 auth logout <server>           # Clear saved credentials
e3 auth status                    # List saved credentials
e3 auth token <server>            # Print access token (curl integration)
e3 auth whoami [server]           # Show current identity
```

The `e3 auth token` command is useful for debugging API calls with curl:

```bash
# Use token with curl
curl -H "Authorization: Bearer $(e3 auth token http://localhost:3000)" \
  http://localhost:3000/api/repos/my-repo/status
```

### Remote URLs

All commands that take a `<repo>` argument also accept HTTP URLs. Start a server with `e3-api-server`, then use the same CLI commands:

```bash
# Start a server (serves all repos under ./repos/)
e3-api-server --repos ./repos --port 3000

# All commands use the same URL format: http://server/repos/name
e3 repo create http://localhost:3000/repos/my-repo
e3 repo status http://localhost:3000/repos/my-repo
e3 repo remove http://localhost:3000/repos/my-repo

# Works the same for workspace and package commands
e3 workspace list http://localhost:3000/repos/my-repo
e3 workspace create http://localhost:3000/repos/my-repo dev
e3 package import http://localhost:3000/repos/my-repo ./pkg.zip
e3 workspace deploy http://localhost:3000/repos/my-repo dev myapp@1.0.0
```

**URL structure:**

```
User-facing URL:  http://localhost:3000/repos/my-repo
                  └──────────┬───────┘ └─────┬──────┘
                           origin      /repos/{name}

API endpoint:     http://localhost:3000/api/repos/my-repo/workspaces
                                        └─┬─┘
                                    inserted by CLI
```

The CLI automatically inserts `/api` when making requests. This keeps user-facing URLs clean (shareable, works in browser) while the server handles API routes under `/api/repos/...`.

---

## Project Setup

### TypeScript Project

```
my-e3-project/
├── package.json
├── tsconfig.json
├── pyproject.toml      # For Python runner (east-py)
├── src/
│   └── index.ts        # Package definition
└── repo/               # Repository (created by e3 repo create)
```

**package.json:**
```json
{
  "name": "my-e3-project",
  "type": "module",
  "scripts": {
    "build": "tsc",
    "main": "node dist/index.js"
  },
  "dependencies": {
    "@elaraai/east": "^0.0.1-beta.11",
    "@elaraai/e3": "^0.0.2-beta.5"
  },
  "devDependencies": {
    "typescript": "^5.0.0"
  }
}
```

**tsconfig.json:**
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "strict": true,
    "esModuleInterop": true
  },
  "include": ["src"]
}
```

**pyproject.toml** (for Python runner):
```toml
[project]
name = "my-e3-project"
version = "1.0.0"
requires-python = ">=3.12"
dependencies = [
    "east-py>=0.0.1b11",
    "east-py-std>=0.0.1b11",
]

[tool.uv]
dev-dependencies = []
```

### Makefile (recommended)

```makefile
WORKSPACE ?= dev
PACKAGE_NAME ?= myapp
PACKAGE_VERSION ?= 1.0.0

build:
	npm run build

package: build
	npm run main

import: package
	e3 package import . /tmp/pkg.zip

deploy: import
	e3 workspace create . $(WORKSPACE) || true
	e3 workspace deploy . $(WORKSPACE) $(PACKAGE_NAME)@$(PACKAGE_VERSION)

run: deploy
	e3 dataflow run . $(WORKSPACE)

all: run

clean:
	rm -rf dist /tmp/pkg.zip
```

---

## Development Workflow

### Watch Mode

The fastest development workflow uses `e3 watch`:

```bash
e3 watch ./src/index.ts . dev --start
```

This:
1. Compiles your TypeScript on save
2. Exports and imports the package
3. Deploys to the workspace
4. Executes the dataflow
5. Repeats when files change

Use `--abort-on-change` to cancel running executions when you save:

```bash
e3 watch ./src/index.ts . dev --start --abort-on-change
```

### Manual Workflow

```bash
# Build and export
npm run build && npm run main

# Deploy in one step
e3 workspace deploy . dev --from-zip /tmp/pkg.zip

# Run
e3 dataflow run . dev

# Check results
e3 workspace status . dev
e3 dataset get . dev.mytask
```

### Caching

Tasks are cached by content hash. A task only re-runs when:
- Its program changes: its East function's IR, or a line it was written at. The program carries the source locations of its body and of every function it embeds, an imported python or node function's too, since its errors, a caught error's stack and the closures it returns name them — so moving one of those lines, as a comment or an import added above a function does, re-runs the task, and an edit that leaves them where they were, in another function, at the end of a module or in another package, does not
- Its runner changes — its runtime, its platforms, or how it reads its inputs (`decode`)
- Its environment changes: the code of a `{ custom }` platform package its runner names, or of a local package that one depends on
- Any of its input values change

Changing one task doesn't invalidate unrelated tasks. A stream task split over
an input is also cached a unit at a time — each piece, and each merge of their
outputs — so a re-run after an append or an insertion runs only the pieces it
touched and the merges they reach. A loop is cached a step at a time, and each
task of a step on its own. Use `--force` to bypass cache:

```bash
e3 dataflow run . dev --force
```

---

## File Formats

`e3 dataset set` and `e3 load` read a `.beast2` or a `.east` file.

### .east (Human-Readable)

```east
42                      # Integer
"hello"                 # String
[1, 2, 3]              # Array
(name="Alice", age=30) # Struct
```

### .beast2 (Binary)

Compact binary format with self-describing types. Use for efficiency.

### .json

`e3 dataset get -f json` writes a value as JSON, and an argument of `e3 call`
or `e3 mutate` may be a `.json` file. An Integer is written as a string:

```json
[{"name": "Alice", "age": "30"}]
```

### Converting

`east-c`, from `@elaraai/east-c-cli`, converts between the three. Only a
`.beast2` file says its own type, so a text file is given one:

```bash
east-c convert data.beast2                                   # Print it as East text
east-c convert data.json --type ".Integer" -o data.beast2    # JSON to beast2
east-c convert data.beast2 -o data.json                      # beast2 to JSON
```

A CSV file is read in code, against its row's type:

```typescript
import { readFileSync, writeFileSync } from 'node:fs';
import { ArrayType, IntegerType, StringType, StructType, decodeCsvFor, encodeBeast2For } from '@elaraai/east';

const Row = StructType({ id: StringType, qty: IntegerType });
writeFileSync('rows.beast2', encodeBeast2For(ArrayType(Row))(decodeCsvFor(Row)(readFileSync('rows.csv'))));
```

---

## Tips

1. **Use watch mode** for fast iteration during development
2. **Let dependencies flow** - only pass leaf tasks to `e3.package()`, dependencies are collected automatically
3. **Check status** with `e3 workspace status . <ws>` to see task states
4. **View logs** with `e3 task logs . workspace.taskname` for debugging (add `--all` for the whole log)
5. **Use inputs** for values that change between runs, tasks for computations
