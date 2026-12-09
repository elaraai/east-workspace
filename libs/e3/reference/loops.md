# Loops: `e3.for` and `e3.while`

A loop is a small dataflow run once per **step**, in order, each step reading
the state the step before it left. `e3.for` runs a step per item of a
collection that is only known when the loop runs; `e3.while` runs steps while a
condition over the state holds, up to a bound. They mirror East's `$.for` and
`$.while`, as `e3.forEach` mirrors `forEach`: `forEach` is independent items in
any order, `for` is ordered, with state carried.

Use a loop when the number of steps is data, each step depends on the last, and
a step is worth a runner start: a rolling plan over a horizon of shifts, a
simulation advanced a period at a time, an iterative solve. A step cheaper than
a runner start belongs in a `$.for` inside one task.

## Declaring one

```typescript
const plan = e3.for('plan', {
  over: shifts,                                  // a dataset: an input, a record, a task's output
  state: backlog,                                // the state the first step runs from
  output: e3.output.dict(StringType, FloatType), // optional: collects every step's output
  runner,                                        // optional: where the collected output's merges run
}, (step) => {
  const capacity = e3.streamTask('capacity', {   // a unit per line, in parallel
    inputs: [e3.forEach(lines), step.item],
    output: e3.output.dict(StringType, FloatType),
  }, ($, line, shift, emit) => { $(emit(line.key, line.value.rate.multiply(shift.hours))); });
  const made = e3.task('made', [capacity.output, step.state], madeFn);
  const remaining = e3.task('remaining', [step.state, made.output], subtractFn);
  const byDay = e3.task('by_day', [step.item, made.output], byDayFn);
  return { state: remaining.output, output: byDay.output };
});

const balance = e3.while('balance', {
  state: initial,
  condition: ($, solution, round) => East.greater(solution.residual, 0.01),
  max: maxRounds,                                // an Integer dataset: the most steps it runs
}, (step) => {
  const improved = e3.task('improved', [step.state], improveFn);
  return { state: improved.output };
});
```

The body is **called once, where the loop is declared**. It is handed datasets
that stand for the step, defines ordinary tasks over them, and returns the
dataset that is the next state and, for a loop given an output kind, the step's
output.

| The body is handed | Is |
|---|---|
| `step.state` | the state the step runs from: the loop's `state` for the first step, then what each step returned |
| `step.item` (`e3.for`) | the step's item: an Array's element, a Set's key, a Dict's `{ key, value }` — `e3.forEach`'s rule and order |
| `step.index` | the step's index, an Integer from 0 |

| The loop gives | At | Is |
|---|---|---|
| `plan.state` | `.tasks.plan.output` (`<ws>.plan`) | the state the last step left; the state given, when no step ran |
| `plan.output` | `.tasks.plan_output.output` (`<ws>.plan_output`) | every step's output, combined by the output kind in step order; the empty collection or the fold's `zero` when no step ran |

A loop is one task named for it, and, with an output kind, a second named
`<name>_output` that collects the steps' outputs. Pass the loop, or either
dataset, to `e3.package` or to another task's inputs.

- A step's tasks are ordinary tasks: `e3.task`, `e3.customTask`, and
  `e3.streamTask` with `e3.partition` or `e3.forEach`, each with its own runner
  and environment. Inside a step, every task whose inputs are ready runs at
  once, and a step's stream task splits its work as wide as the run.
- A task the body defines that **reads nothing of the step** is no part of it:
  it is an ordinary task of the package, runs once, and every step reads its
  output. Put work that does not change from step to step there.
- A step task reads the loop's other inputs whole: pass the dataset to the task.
- `condition` is a pure, synchronous function of the state and the index,
  checked before every step, the first too. `false` ends the loop; so does
  reaching `max`. Both are a success.
- **The author's contract:** each step task is a pure function of its inputs,
  so two steps given equal inputs are one execution. A task that must differ by
  step reads `step.index`.

❗ Refused where the loop is declared, naming it: an `over` that is no
collection dataset; a state the body returns of another type than the state
given, that is the state given, or that reads nothing of the step; an output
with no output kind, a kind with no output, or an output of another type; two
step tasks of one name, or one named with a `.` or a leading `$`; a loop or a
`ui()` task inside a step; the `custom` runtime for `runner`. `e3.package`
refuses a step's dataset read outside its body.

## What re-runs

A step is found in the cache by **what it read**: the state it runs from, its
item, its index when a task or the condition reads it, and the loop inputs its
tasks read. Never by its place in the collection.

| Change | Runs again |
|---|---|
| The collection grows | only the new steps |
| An item changes | from its step on, until a step leaves the state it left before |
| A loop input only some step tasks read | those tasks in each step, and what reads them |
| A step task fails, or the run is stopped | the loop fails, naming the step and the task (`Step 3, task 'made' failed …`); the next run takes it up at that task |
| `--force-task plan` | every step and every task of it |
| `--force-task plan_output` | the collection alone: no step |

A step the cache holds is not checked against its condition again. The loop
keeps a list of its steps as it runs, each named before it runs, and of the
items it has yet to run a step over, so `e3 repo gc` never takes a step of a
loop in flight, an item a later step reads, nor a step a workspace's state came
from.

## Limits

- At most 100,000 steps (`MAX_LOOP_STEPS`): a longer collection, or a `max`
  above it, is refused as the loop starts.
- No loop inside a step, and no early exit from `e3.for`: bound a loop that may
  end early with `e3.while`.
- e3's memory does not grow with the steps beyond their hashes: states and
  outputs stay in the store, and the collected output is assembled through
  merge units.

## Running one

```bash
e3 dataflow run . dev
#   [STEP] plan 12/96 [3204ms]            each step as it ends
#   [PART] plan.capacity 2/3 #2 [812ms]   a unit of a step's task
e3 task logs . dev.plan                 # each step and each task of it, with its execution
e3 dataset get . dev.plan               # the final state
e3 dataset get . dev.plan_output        # the collected output
```

A poll of the run (`GET …/dataflow/execution`) names each loop in flight in
`loops`, with the steps that have ended and the steps it may run, and `e3-ui`
draws it on the loop's row: `plan · 11 of 96 steps`.

Each step task is named `<loop>.<task>` wherever a task is named, so a rack
policy places it by rule: `e3 rack policy . set 'plan.capacity' rack`, or
`'plan.*'`. The loop and the task that collects its steps run on the launching
machine; the collection's merges follow their own rule (`plan_output`). A rack
that keeps scopes holds the state one step wrote for the step after it. Loops
run in a browser too (`@elaraai/e3-web`), each task of a step on a worker.
