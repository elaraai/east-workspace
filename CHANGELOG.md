# Changelog

What changed for a user of the packages, release by release, with the
migration a breaking change needs. A release's page on GitHub lists its pull
requests; this file is the record of behaviour. Changes land under
*Unreleased* and move into the release's section when it is cut
(`docs/conventions/WIRE_MIGRATION.md` names the kinds of wire change).

## Unreleased

### One result on every runner (breaking: a few programs are refused)

- **One program gives one result on every runner** (#2177). In nineteen places
  it did not, or it ran on one runner and not on another. A new suite, made from
  the table of builtins, holds every callback on every runner: what it is
  handed, in what order, and what is made of its answer. *Wire:* no type
  changes. Two builtins that only east-c and east-py had are gone
  (`docs/conventions/WIRE_MIGRATION.md`).
- **What is refused now**, and what to write in its place:
  - **A plain function that waits**: a call of an async platform function or of
    an async function in an `East.function`'s own body, or in a callback such as
    a `map`'s. east-c ran it, and east-node did not wait. Write an
    `East.asyncFunction`, and a `for` loop in place of the callback. Declare a
    platform function that the host implements as async with
    `East.asyncPlatform`.
  - **Python: a variable made in an `if`, a `while` or a `try`, and read after
    it.** Python refused that already, unless the body held only that one
    statement. Then east-c ran it, and east-node did not. Make it before.
  - **A stored package whose Python calls `sorted()` with no key**, which
    east-node refused. Export it again: `sorted()` writes what `sort()` writes.
    A function in a dataset or a record that calls it ran on east-c until now, and
    is refused there at its call. east-node can't read it, as before. Write that
    value again.
  - **A callback that adds to or takes from a collection while it is walked
    through.** Most builtins refused that already. So do now an Array's `sort`,
    `flatMap` and `getKeys`, a Dict's `getKeys`, `unionInPlace` and `mergeAll`,
    and `flattenToDict` of the dict its callback gives. Change it after.
    Replacing a value stays allowed.
  - **A builtin the runner does not have**, before the program starts. east-c
    gave the answer of a `catch` around it, and no error.
- **Mended on east-node**, and in a browser but for the last:
  - `flatMap`, `flattenToSet` and `flattenToDict` of an Array hand their
    callback the index, which was missing.
  - A function that Python built sees the value a variable is given after the
    function was made, where it saw the earlier one.
  - `sort` asks its key once for each row, in order, as east-c does, so a shuffle
    by a seeded random key gives the same order. Long lists sort three to five
    times faster. A key that fails for a single row fails the sort.
  - `findSortedRange` of a list that is not sorted gives what east-c gives.
  - An Array's `merge` whose callback leaves fewer rows than stood before that one
    fails, as on east-c, where it left holes in the list.
  - An Integer to a huge power wraps, where no `catch` got the error.
  - A seeded `Random.logNormal` multiplies as east-c and python do, so its draws
    change in their last digits.
  - An optional platform function that the host lacks is missing whatever its
    name, `toString` among them.
  - A function prints as `λ`.
  - A run that ends without an answer, since what it waits for never came, says
    so and exits 1, where it exited 0 and wrote nothing.
- **Mended on east-c and east-py**: a file whose type has three recursive types
  inside each other is read, and a Matrix's error writes its size as `2×3`.
- **Mended in the builders**:
  - `firstMap` states an Option where its callback gives only `some`, and so
    finds `none` over no rows, where it failed.
  - TypeScript takes a variable that holds only `some` as the answer of a
    function that states an Option.
  - TypeScript writes one value that stands at two types, such as an empty list,
    as a value at each, where east-c refused the file. That is in beast2's current
    version, 5. Write a file again that east-c refused.
  - Python's old `sorted()`, and an `EastArray`'s `sort()` with no key, are an
    `ArraySort`, as elsewhere. They take longer: about a quarter to a third for
    10,000 rows, and up to twice as long for 100. An `EastArray` of a few rows
    takes at least twice as long: some 5 µs more for numbers and text, and 55 for
    rows of 60 fields.
- *Migration:* a task that gave a wrong answer is answered from the cache until
  it is run again with `--force`. For what is mended in the builders, export the
  package again.
- `exp`, `log`, `pow`, `sin`, `cos` and `tan` may differ in the last digits
  between runners, machines and releases, and so may Random's log-normal,
  Weibull and Pareto draws. Don't make a key of one.

### east-c

- **east-c-datascience is a package beside the runner, not a build of it.**
  The OR-Tools, XGBoost and neural-network platform functions ship as
  `@elaraai/east-c-datascience` (with `@elaraai/east-c-datascience-linux-x64`),
  installed beside `@elaraai/east-c-cli`: the runner opens the package's
  libraries when a program names `east-c-datascience`, and the `east-c`
  launcher points it at them. libtorch is fetched at install
  (`east-c-datascience fetch-libtorch`; `EAST_LIBTORCH=skip` skips it), and
  OR-Tools and XGBoost run without it. `east-c version -p east-c-datascience`
  reports the package, its libraries and where it was found. A new Docker tier
  `east-c-datascience` (FROM `east-c`) carries both. For a build from source,
  `-DEAST_C_DATASCIENCE=ON` now produces the two libraries
  (`libeast-c-datascience`, `libeast-c-nn`), which the build tree's CLI opens;
  the CLI needs CMake 3.24. OR-Tools' pinned archive is the AlmaLinux 9 build,
  so the libraries load on the runner's glibc floor (2.34).
- `EAST_C_PACKAGE_PATH` names the directories a package library is looked for
  in, instead of the installed packages.
- `east_dict_load` (the C API): `east_dict_set` for pairs arriving in key
  order, loading a large dict's tree in a pass — what a platform function
  answering thousands of keyed results calls.

- `east-c-datascience`'s native dependency pins (`libtorch` in
  `libs/east-c/scripts/libtorch-pins.json`, `xgboost` in `CMakeLists.txt` and
  `third_party/`, and `ortools` in `libs/east-c/scripts/fetch-ortools.sh`) are
  kept in lockstep with `libs/east-py/uv.lock` via
  `make -C libs/east-c sync-datascience-deps` (`scripts/sync-c-datascience-deps.mjs`)
  and verified by `scripts/check-version-drift.mjs`.

### east-py-datascience and east-c-datascience (the solver family)

- **Dual-capable OR-Tools MathOpt LP/MIP solvers on both `east-py-datascience`
  and `east-c-datascience`**: `google_or_linear_solve_with_duals`
  (`GoogleOr.linearSolveWithDuals`) and its columnar twin
  `google_or_linear_solve_columns_with_duals`
  (`GoogleOr.linearSolveColumnsWithDuals`) solve `LinearModelType` /
  `LinearColumnsModelType` via OR-Tools MathOpt on both Python and C++
  runners, returning exact constraint duals (`row_duals`, `∂obj / ∂rhs_i` in
  constraint order) and variable reduced costs (`reduced_costs`) on continuous
  LPs, applying `config.hints` as MathOpt `SolutionHint` warm starts on MIPs,
  combining duplicate variable terms within an expression, and falling back
  across solvers (and presolve-off dual recovery) when a primary solve fails
  or omits duals.

- **Every solver result carries `build_time` and `solve_time` beside
  `wall_time`**, in seconds, defined the same way for every solver on both
  runners: the call's entry to the solver's start, inside the solver, and the
  whole call (so what is left is the write-back). A `google_or_cpsat_solve_all`
  entry carries them on its last solution, 0 on the others. The CP-SAT results
  (`CpSatResultType`, `CpSatColumnsResultType`) gain `best_bound`, the
  solver's proven bound on the objective, present when `optimal` or
  `feasible`. *Wire:* the result struct types gain fields, so a value stored
  under the old types (a task output kept in a dataset) is re-run, not read;
  nothing stored by e3 itself changes.
- A CP-SAT `seed` outside the solver's 32-bit range is refused, with the same
  message, on both runners (python set it unchecked).
- The exact-LP parity test runs SCIP beside Glop and HiGHS, with infinite
  bounds spelled `±1e20` and `±Infinity` alike; generated W1-shaped workloads
  (a 500- and a 33,526-variable LP, assignment models of 50, 300 and 600
  decisions) hold both runners to one answer, bit for bit.
- `bench/solvers.mjs` (east-py-datascience) measures the three times of each
  solver call on both runners at the requirements' sizes.

### The std random streams (breaking: every runtime's seeded stream)

- **One seeded stream on every runtime.** After `random_seed(s)`, every
  runtime now draws the same `random_uniform`, `random_range` and
  `random_normal` values, bit for bit; the first 1,000 of each are pinned in
  the Random suite every runtime replays. What changed: east-node-std's
  generator wraps at 64 bits as XorShift128+ does (it let a shifted word grow
  past 64 bits, parting from the other runtimes at the second draw), and its
  `random_normal` returns the polar method's first draw, as the others do
  (east-web-std, which ports east-node-std's generator, follows both); and
  the normal draw's logarithm on every runtime is one algorithm (fdlibm's,
  carried in TypeScript, C and python) rather than the host's — libm rounds a
  few inputs in a thousand differently from one host to the next, and V8's
  `Math.log`, the same algorithm, differs between its x64 and arm64 builds. So
  a seeded east-node program draws a different sequence from this release, and
  a seeded east-py or east-c program a normal differing in its last bit now
  and then.
  *Migration:* a result that depends on the old draws is recomputed; nothing
  stored by e3 changes.

### The JSON readers (breaking: what follows a whole document is refused)

- **A file that holds two JSON documents, or anything else after the first, is
  refused on every runner** where a program goes through it an element at a
  time (`Json.open`, `Json.openText`, `Json.more` and `Json.next`; East's
  `JsonReader` and `AsyncJsonReader`). It loaded as the first document alone
  and said nothing of the rest. A container opened at `""` now answers `more`
  with false only where the document has ended, and names what follows with the
  byte it starts at, as `Json.value` does: `json_more: expected end of
  document, got an array at byte 24`. What follows a container at a pointer
  (`/data`) is not examined, as before. *Wire:* none. What a caller may notice:
  - A file that loaded is refused where something follows its document. A task
    that already ran over it is answered from the cache until it is run again
    with `--force`.
  - A program that catches what `next` says of an element and goes on can be
    refused where nothing follows the document, if the value refused was the
    last inside any object or list, at any depth, that closes with the
    container's own bracket: the last value of a list in a row of an array of
    rows, say. Where such a program is refused now, it was told before that the
    document was done, and lost any rows after that one without a word. At a
    pointer it still is.
  - A loop that catches what `more` says too does not end over such a file:
    `more` says the same each time.
  - The last `more` of an `AsyncJsonReader` waits for what follows the closing
    bracket, or for its source to end.
  - `east_json_reader_more` (the C API) takes a `char **error_out`, and is true
    with a message where something follows.

### Rows of at most 64 MiB (breaking: a longer one is refused where it is made)

- **A row of a collection is at most 64 MiB, and whoever makes a longer one is
  refused then, by its key, on every runner** (#2142): its beast2 bytes before
  compression, a Dict's key and value together. `beast2: the element at key "k"
  holds 69206038 bytes, more than the 67108864 one may`. A longer one was
  stored, and what goes through a collection a row at a time then failed, and
  blamed an older writer. So a task, a Save, a load or a `dataset set` that makes
  a longer row fails, and what was there stays as it was; so does the export of
  a package whose default or initial value holds one. It is an East error like
  any other, which `$.try` catches around the `emit`. *Wire:* a task's output
  kind and a unit's each gain `changes`, which e3 alone writes
  (`docs/conventions/WIRE_MIGRATION.md`); no stored form changes. What a caller
  may notice:
  - An index's entry is a row of the index. An area's and a series' entry
    carries the whole row and its key, so a row a few bytes short of the limit
    is saved without such an index and refused with one.
  - East by itself refuses a longer row too: `east-c run -o`,
    `east-node run -o`, `encodeBeast2PagedFor` and python's
    `Beast2FileWriter`.
  - A task whose `merge` would make a long value short is refused at the long
    value.
  - A delivery from a file or over a server is read a segment at a time, and a
    segment of more than 72 MiB is refused before it is read. So a row that
    makes its segment longer than that is refused by the segment's place in the
    delivery, and no key is named.
- **A change is not held to it.** A Save or a load whose rows are within the
  limit commits however long its change is, up to the 1 GiB a frame holds; and a
  `source.load` with `partition` replaces a text of 40 MiB, which failed where a
  piece ended with it.
- **A longer row that an earlier release stored stays where it is**, can be read
  whole, made short and removed, and a Save or a small load beside it commits.
  What gives it out again as a row worked, and is refused now, by its key:
  - an index that carries the long field, built over it: by `e3 reindex`, by a
    deploy that adds such an index or changes it, and by a rollback to a commit
    from before the index;
  - a `source.load` that writes its source anew (one delivered more than 4,096
    rows, and more than a quarter of the rows its source holds), though its
    delivery does not hold the row;
  - a migration that gives the row back, a Save that changes another field of
    it, a task that emits it, a dataset set again with it, and a
    `source.loadDiff` that still holds it;
  - every Save of a record that is an Array with such a row in it, but one that
    removes it or makes it short; the words name no position there.

  *Migration:* make the row short, or remove it, once. In a record, or a source
  its mutations write: by a Save, of a mutation given the key alone where a
  client's patch would be more than 64 MiB to send, or by a migration. In a
  source a load writes: by a delivery that brings the row short or takes it
  away, or by a migration, which is what is left where a `source.load` with
  `partition` is cut inside the row's segment. A dataset that is set is set
  again. A task's output is mended in the task, or in what it reads.

### Functions in stored data (breaking: one that calls a platform function fails)

- **A function that is read from stored data can only calculate** (#2167). If it
  calls a platform function, that call now fails. You can meet this where your
  page, your program or a Python function of yours reads one itself
  (`decodeBeast`, `openBeast`), where a builder (the Plan, the Sheet) hands back
  a row that holds one, and where a merge calls functions that your program
  emitted. A page shows the error in a red box, but from a button only the
  browser's console has it. A page's handlers work as before, but for one that
  reads a stored function itself. *Wire:* none.

  *Migration:* Keep the function in your page or program, not in the row. Or let
  the stored one take yours as an argument: its type changes, so the rows must be
  written again.
- C and python refuse a platform function that is not there after its arguments,
  as TypeScript does: what they do is done, and an error of theirs comes first.
  As before, TypeScript does not start a program that needs one it lacks.
  *Wire:* none.

### A row's function is kept (breaking: one that changes what it holds is refused)

- **A Save that changes a function in a row keeps the new one** (#2165). It said
  "Committed" and kept the old one. A patch now holds a function as it holds a
  number: another one is a replacement, and a conflict where somebody else
  changed it meanwhile. That goes for a mutation of any form, an index that
  carries the row or makes a function of it, a page's drafts, and `East.diff` and
  its fellows on every runner. Two functions are the same where they are one
  program, wherever it was written and whatever East named its variables, and
  hold the same values. `==` calls any two functions equal, as before. *Wire:*
  none.
- **What is refused now: a program that changes what a stored function holds.** A
  function can hold a list, or a variable it counts in, from where it was made. A
  task, a Save and `openBeast` read that frozen, as they read the rest of the
  row. A call that changes the list fails with `cannot mutate a frozen value (task
  inputs are immutable) — copy first`, and one that gives the variable another
  value with `cannot assign a variable that a frozen function captured (task
  inputs are immutable)`. The change was made on a copy and lost. So two kinds
  of program that gave a right answer are refused too: one that changes a list
  the function returns, and one that calls a function that counts.

  *Migration:* change a `.copy()` of the list. Make a function that counts where
  it is called, and store the number.
- **What takes longer**, on east-c. Rows that hold no function take as long as
  before.
  - An `edit` of every row, whose functions stay, takes 3 to 13 % longer.
  - Another function in each of 20,000 rows takes 0.7 s, where it took 0.3, and
    large ones in each of 1,000 rows 5.4 s, where they took 1.5.
  - **A long list in one row takes far longer.** In 1,000 steps, each given another
    function of 1, 10 or 50 additions, a Save takes 2, 10 or 44 s, where it took
    0.05, 0.1 or 0.5. Past a Save's limit of 60 s it ends as timed out, and the
    record is as before. A page that works the change out itself takes some 2 s
    for 1 addition and 13 for 10. Where the steps' functions differ by a number
    alone, keep the number in a field beside one function, or give each step a row
    of its own: 1,000 steps of 10 additions then compare in 0.02 s.
- *Migration, for a package that an earlier release exported:* its programs still
  ask `==`. Export it again, deploy it, run `e3 reindex`, and save again what was
  dropped. Until then:
  - where the function is all that changes in the row, the change is still dropped
    by an `edit`, by a patch that replaces the whole record, and by a page's
    change of rows inside an entry or of the Plan's nested rows;
  - where an index carries the row, and a `reduce` or a page has changed its
    function alone, three later writes of the row are refused, which committed
    before: a move to another key of the index, a delete, and another function
    together with another field. `e3 reindex` mends it, until the function is
    changed alone again.
- **On Node, a function in a file of beast2's version 4 runs where it was read
  frozen**, as a task reads it. One like `x => x + n` failed there with `Cannot
  add property isAsync, object is not extensible`. C and python ran it.
- `unchangedFor(T)` (`@elaraai/east`) says from TypeScript whether a value
  changed, as a patch does. `equalFor` calls any two functions equal, and
  `equivalentFor`, which is for a screen that must be drawn again, can call one
  changed that was only written and read back.
- `isSameProgram` passes over the names of variables and loops, as well as where
  a program was written. So a deploy gives a `source.loadDiff` no delivery again
  where its body only names them otherwise.

### Two people's changes of one row (breaking: a page's package is exported again)

- **A conflict's choice is one person's whole** (#2185). Fields that belong
  together are asked as one: an item's dates with its lane, press, bay or shift,
  a quantity with its split and when each part lands, a place on a drawing, the
  two ends of a link. That holds too where each person changed another of them,
  which the page joined into a value that neither had made. Nothing is asked
  where one person's holds all of the other's change. What is typed after a choice
  stays: the card says "Changed by hand", and a button for all the conflicts
  passes over it. The card's own buttons take one person's whole in its place, and
  Undo brings it back.
- **A conflict's card says by name all that its choice takes** (#2185). A row
  stands there by its name and not by its key, a time of day by its hour, and a
  field that one side leaves empty by the field's name, `Lands: None`. "Show all"
  shows every line of a long split.
- *Wire:* the kinds of a Flowchart, a Plan's links and a Schematic carry
  `together`, an event's roles carry `parts` as a list, and a Roster's duties
  carry the names of the fields of their `position` and `activity`, where they
  said whether there is one.

  *Migration:* export a package with such a page again. In
  `@elaraai/east-ui-components`, `EditSession.settleTogether` and
  `EditHistory.settleConflicts` are gone: `settle` and `settleConflict` take the
  whole.
- **A saved change stays saved** (#2186). Where a Save that got no answer was
  refused on Retry, and the next Save saved some of its rows, a page loaded again
  before that Save was read back showed those rows as they were before, and its
  next Save wrote that.

### east-py

- **What the bridge remembers by its address it holds until the value is made.**
  A list, set, dict or `EastRef` met twice in one value is one container to
  East, and its later place could be given a wrong value where a Dict before it
  was given one key twice (two datetimes in one millisecond, two NaNs). So could
  the rows of a sequence that makes them as they are read: each row of a numpy
  array of two dimensions crossed as the first. A Dict given one key twice holds
  the last value it was given, as before. *Wire:* none.
- **One python list at two types in one value is a value at each**: an empty list
  given for the numbers and for the names, or one list given as an Array and as a
  Set. The second place was given the first's value, of another type, or the value
  was refused. At one type it is one container to East, as before.
- `is_value_of` looks at every node of a recursive value that east-c holds, and
  at one that stands at two recursive types at each, where it could pass over
  one that does not conform. It goes once into what stands in several places of a
  recursive value, and ends for such a value that holds itself, where it raised
  `RecursionError`. It marks more on its way: 200,000 leaves take it 1.7 times as
  long, or 4.5 times where they are a level further down, and 25 MB more until it
  is done.
- **A tree that names one child twice at each level crosses into python and back
  at once** (#2165), where each level more took twice as long: 0.9 s at 18. The
  child is one object in python too, where it was one for each way to it. A tree
  of 65,535 nodes that names each once takes some 14 ms longer to east-c, and 25
  to 33 back. A tree that names a child twice still takes twice as long for each
  level in `variant()`, `struct()`, `equal_for`, `compare_for`, `==`, `coerce_to`
  and `type_of`, and wherever it is printed or written, which writes every way to
  a child. So does one whose structs are plain dicts on its way to east-c, since a
  sequence may give one dict for every row, filled again for each. But where the
  rows are of a recursive type, one `variant()` or `struct()` given for every row,
  over a dict, a numpy buffer or an object that is filled again, arrives as the
  first row each time: make it anew for each row. *Wire:* none.

### east-py-std (breaking: text files keep their line endings)

- **`FileSystem.readFile`, `writeFile` and `appendFile` change no line ending
  on python**, as on Node and C. `readFile` turned `\r\n` and `\r` into `\n`,
  and on Windows the other two wrote `\n` as `\r\n`. So a python program that
  splits a Windows file at `\n` now finds the `\r` at the end of each line, as
  it does on the other runners. *Wire:* none. A task that already ran over
  such a file is answered from the cache until it is run again with `--force`;
  one with a python environment of its own runs again once it is deployed with
  this release.
- `readFile` and `writeFile` on python refuse a file's path that ends in a
  slash, as on Node and C.

### east-py-datascience and east-c-datascience (XGBoost; breaking for pre-UBJSON blobs)

- **A model blob from before the UBJSON form (a cloudpickle) is refused by
  every XGBoost function, on every runner, naming the conversion**:
  `xgboost_resave(blob)` reads it — on the python runner, which alone reads a
  pickle — and writes the same model in the UBJSON form, its class labels and
  quantiles carried over; a UBJSON blob comes back as the library writes it
  again. The python runner used to read a pickle silently; east-c never did.
  *Migration:* re-save each such blob once with `xgboost_resave` on the
  python runner (the blobs an e3 dataset holds under the old `ModelBlobType`
  union need re-training or re-saving in any case, see above).
- A seeded, single-threaded fit (`random_state`, `n_jobs: 1`) writes the same
  UBJSON blob on both runners, byte for byte; the XGBoost suite holds both to
  the blob the python runner wrote.

### east-py-datascience (breaking: Optimization and Simulation removed; pure-Python package)

- **The `Optimization` and `Simulation` namespaces and platform functions are
  removed.** Gone: the TypeScript `Optimization` and `Simulation` namespaces
  and types, and the python `east_py_datascience.optimization`
  (`optimization_iterative*`) and `east_py_datascience.simulation`
  (`simulation_run`) Cython modules. Because those were the only two `.pyx`
  sources in the package, `elaraai-east-py-datascience` is now a pure-Python
  `setuptools` package (`py3-none-any` wheel) with no CMake or Cython build.

### east-py-datascience (breaking: the Torch MLP and Lightning modules are gone)

- **The `Torch` and `Lightning` namespaces, their platform functions and their
  `ModelBlobType` cases are removed.** Their fixed architectures are stated as
  data by `NeuralNet` now (`NetType`, `nn_init`, `nn_train`, `nn_run`), on the
  python runtime and on east-c alike. Gone: the TypeScript `Torch` and
  `Lightning` namespaces and types, the python `east_py_datascience.torch`
  and `east_py_datascience.lightning` modules (`torch_mlp_*`,
  `lightning_*`), `SHAP`'s kernel explainer over a `torch_mlp` blob, and
  `ModelBlobType`'s `torch_mlp` and `lightning` cases — so the union's
  type descriptor hash changes. *Wire:* a blob stored under the earlier
  union (an e3 dataset holding a `ModelBlobType`) no longer matches the
  type; the other cases' values are unchanged in bytes but need re-storing
  under the new type (`docs/conventions/WIRE_MIGRATION.md`: a variant losing
  cases). *Migration:* state the network as a `NetType` value and train it
  with `nn_train` (the MLP is a few `linear` and activation nodes; the
  Lightning autoencoder its encoder and decoder modules), re-train or
  re-save the models the removed functions produced, and read a `shap`
  explanation from a predictor on the new model. The pytorch-lightning
  dependency is gone with its extra: **`[lightning]` stays for one release
  as an alias of `[torch]`** (it installs torch and nothing else), so a
  project naming it keeps installing; name `[torch]` before the release
  after this one removes the alias.

### east-py-datascience and east-c-datascience (the neural networks: the network operations)

- **Operations to select, expand and grid** (`NetType` nodes, on both
  runners): `mask_select` (the rows a boolean mask picks), `mask_indices`
  (their indices), `repeat` (rows expanded by counts), `range` (an integer
  grid short of a rank-0 `stop` operand), `take_along` (a gather along an
  axis), `searchsorted`, and the element-wise `floor`, `ceil`, `round`
  (halves to even) and `remainder` (the divisor's sign). `docs/neural-networks.md`
  §4 states each.
- **A `float64` element type** beside `float`, `integer` and `boolean`: for
  inputs (`NnValueType` gains a `float64` case), `cast` and `constant`
  (`NnConstantType` gains one), kept by the element-wise, axis and segment
  operations and promoted — a `float` with a `float64` answers `float64`, as
  torch promotes; the dense operations, attention and the normalisations take
  `float` alone, and `nn_train`'s `bf16` autocast leaves `float64` alone. A
  `cumsum` of a million values of 1e-3 is within 1e-9 relative of its sum in
  `float64` (1.7e-11), and is not in `float` (6e-8).
- **`rotary` takes a `convention`**, `halves` (dimension `i` paired with
  `i + dh/2`) or `interleaved` (`2i` with `2i + 1`); the field is required.
- **Masked attention in memory proportional to the allowed pairs**, on both
  runners: a `segments` mask (its ids in any order, batched or not) groups the
  tokens by id, buckets the groups by length to the next power of two and
  attends within each bucket through the fused kernel; a `key_sets` mask
  scores each listed pair in chunks, normalises by segment operations and sums
  the values by index. The dense path stays for `none`, `causal` and any
  attention given a `bias`. The keys one query lists must be distinct (a key
  listed twice is refused). Measured by `bench/attention.mjs` at 12,288
  tokens, 8 heads, width 256, 600 segments with one of 1,500: the `segments`
  call takes about 100 MB over its inputs on east-c and the `key_sets` call
  (2.4 million pairs) about 260 MB, against the dense path's 4.6 GB of scores
  (9.2 GB with the softmax).

### east-py-datascience and east-c-datascience (the neural networks: training)

- **Weight decay per parameter**: `NnParamSpecType` gains `decay`, the
  parameter's multiplier of the optimiser's `weight_decay` (1 the full decay,
  0 none), and `nn_train` groups the trainable weights by it (one AdamW group
  per distinct value) on both runners; the field is required.
- **`nn_train`'s configuration** (`NnTrainConfigType`): `validation` is now
  an option of `{ value, weight }`, monitored as Σ value / Σ weight over the
  validation batches (the weight a rank-0 output; 1 per batch when `none`,
  the mean as before); `ema_decay` becomes `ema: Option<{ decay, warmup }>`,
  the warm-up `min(decay, (1 + s)/(10 + s))` after `s` steps; `shuffle` runs
  each epoch's batches in a seeded permutation of its own (Fisher–Yates on
  SplitMix64, stated in the specification, the same on both runners); the
  `warmup_cosine` and `warmup_linear` schedules take a `unit`, `step` or
  `epoch`; `progress: Option<Integer>` writes a line to stderr every so many
  steps and per epoch, on both runners. The validation pass draws from a
  generator seeded afresh each pass, so every pass sees the same noise; the
  batches stay on the host and move to the device one at a time; and the C
  runtime now honours `recompute` (a module's call recomputed in the backward
  pass, its draws replayed) as the python runtime does.
- **NeuralNet R31–R44, backward fixes, and ergonomic TS/Python builders**
  (both `east-py-datascience` and `east-c-datascience`):
  - *Per-parameter learning-rate scale (R31)*: `NnParamSpecType.lr_scale`
    scales each AdamW group's effective learning rate (grouped by `(decay, lr_scale)`).
  - *Attention upgrades (R32)*: `attention.dropout` (`NnAttentionDropoutType`:
    `none | fused | deterministic`), sparse `[pairs, heads]` / `[pairs, 1]`
    additive bias on `key_sets` with `-inf` per-head masking (zero weight &
    zero gradient, all-`-inf` rows → 0), and GQA/MQA (`kv_heads | heads`).
  - *Operations & initialisers (R33, R40, R41, R42, R44)*: `rms_norm`,
    `scatter_update` (out-of-place across all 4 dtypes + broadcastable values),
    `shape_of`, `floor_div`, `argsort`, `argmin`, `lgamma`, `expm1`, `erf`,
    `maximum`, `minimum`, `is_finite`, `conv2d`, `max_pool1d`, `max_pool2d`,
    `upsample_linear`, `trunc_normal` & `orthogonal` initialisers, optional
    `dtype` (`float` / `float64`) on `random_normal`/`random_uniform`,
    `float64` support on `segment_softmax`/`segment_log_softmax`, and explicit
    `constant(±inf, NaN)` support.
  - *Training & precision controls (R34–R39, R43)*: per-call `call.training`
    and `call.precision` overrides (replayed by `recompute`), `loss_weight`
    zero-weight batch skipping, `select: best | last`, `metrics` dict on
    `NnTrainConfigType`/`NnTrainHistoryType`, `nn_run` `precision: f32 | bf16`,
    `grad_accum_steps`, and `reduce_on_plateau` LR schedule.
  - *Backward fix*: `log1mexp` now uses double-`where` masking in both
    runtimes so backward gradients remain finite across `(-∞, 0)` without
    `0 * inf = NaN` poisoning.
  - *Host-side builders*: `NeuralNet.build`, `NeuralNet.trainConfig`,
    `NeuralNet.runConfig`, `NeuralNet.paramSpec` in TypeScript and
    `NetBuilder` (with `TensorRef` arithmetic operators), `train_config`,
    `run_config`, `param_spec` in Python (zero wire/runtime overhead).

### east-py-datascience and east-c-datascience (the neural networks: long-lived models, draws, weights)

- **A model's prepared form follows the weights' identity, not their bytes.**
  `nn_run` keys its cache by each weight's name, shape and the address and
  length of its data vector (a Vector is immutable; the cache retains the
  vectors it keys on), so a program calling it thousands of times with one
  model pays the preparation once and O(weights) per call after, on both
  runners — the python runner hashed every byte of the weights on every call.
  `bench/model.mjs` measures a seven-million-parameter model over 564 calls.
- **Every random draw is a function of the seed, the node, the row's key and
  the element** (`random_normal`, `random_uniform` gain `keys: Option<name>`,
  an integer per row of `like`; `dropout` keys rows by position): SplitMix64
  over them in 64-bit integer arithmetic, uniforms from the top 53 bits,
  normals by Box–Muller, stated in `docs/neural-networks.md` §4 — the same on
  every runner and device, and in a batch of one row or of a thousand. The
  runners' torch generators no longer draw for a network (`nn_init` keeps
  torch's, as before), so a seeded network draws other values than it did.
  *Migration:* a result that depends on the old draws is recomputed; nothing
  stored by e3 changes.
- **`nn_import_torch(blob, names)` and `nn_export_torch(weights, names)`**:
  a torch state dict (`torch.save`'s bytes) as weights under a name map, and
  back, on both runners — east-c reads python's archives (an `OrderedDict`
  state dict included) through libtorch, and python's `torch.load` reads
  east-c's.
- The CUDA libtorch build (`cu132`) is pinned by SHA-256 beside the CPU one
  in `scripts/libtorch-pins.json`, so `EAST_LIBTORCH_VARIANT=cu132` fetches it
  checked; the neural-network suites on a GPU runner in CI wait for one.

### east-c-datascience (the profiler)

- **Every solver and neural-network call reports what it spent outside its
  library** — the build of the library's structures and the write-back of the
  result — to east-c's profiler, which prints it as the bridge line under the
  function's entry (what east-py's bridge prints for its python functions),
  so what a runner adds around OR-Tools or libtorch is read off a `--profile`
  run on either runner. The compliance harness arms the profiler under
  `EAST_PROFILE`.

### Fixes from the review of the above (east-c-datascience, the std random streams)

- CP-SAT on east-c read every variable's value from a response that held no
  solution (infeasible, invalid, or out of time), past the end of its empty
  value array — garbage discarded for a small model, a crash for a large one;
  it reads values only from a solution now. `google_or_cpsat_solve_all`
  labels every solution its observer collected `feasible`, as the python
  runner does, and only the solver's own fallback with the solver's status.
  An integer variable with domain [0, 1] serves as a literal (in `bool_or`,
  `bool_and`, an implication, a circuit arc, an interval's `is_present`), as
  python's OR-Tools takes it. The flow and routing functions refuse arc arrays
  of unequal lengths, a matrix row shorter than the nodes and a `demands`
  vector of another length, where they read out of bounds.
- `rotary`'s inverse frequencies are computed in double and rounded to float
  on both runners (the specification says so now): for a head dimension that
  is not a power of two the two runners' frequencies differed in the last bit,
  and far along a sequence the angles by up to 7e-4.
- On east-c, a module recomputed in the backward pass (`recompute`) under
  `bf16` is re-run under the same autocast, so its gradients come from the
  precision that made the loss, as python's checkpoint does; each recomputed
  call's state lives in its autograd node, freed with the graph, where a
  process-wide table kept it when no backward ran.
- east-c-std's `random_log_normal` draws its normal with the same fdlibm
  logarithm as `random_normal` (it kept the host's), so a seeded log-normal is
  the same on every runtime; the first 1,000 values of one are pinned in the
  Random suite beside the other three streams.
- east-c-datascience prints floats as python's `repr` does in its messages and
  `nn_train`'s progress lines (`1e-05`, `1.5e+16`, `nan`), where it printed
  them as JavaScript does; `google_or_linear_solve_columns` reports its
  profiler bridge line under its own name; `make build` no longer turns the
  datascience option off in a build directory configured with it on;
  `nn_import_torch` refuses a weight two state-dict entries name instead of
  leaking one. The CUDA libtorch fetch keeps every library of the archive
  (cuDNN's sub-libraries and the others loaded on demand), while the CPU fetch
  keeps the declared closure; the dependency scan reads only the ELF tables.
  The full `e3` Docker image installs `@elaraai/east-c-datascience` with its
  libtorch, as the datascience tier does, now that e3 lists the package as
  stock for an east-c runner. `xgboost_resave`, `nn_import_torch` and
  `nn_export_torch` have examples, and `xgboost_resave` is exported from the
  TypeScript package.
- `shap_kernel_explainer_create` on an XGBoost model trained with categorical
  features: it failed (`property 'feature_names_in_' of 'XGBRegressor' object
  has no setter` — shap clears the feature names of an estimator whose bound
  `predict` it is handed, and such a model, trained on a frame, has read-only
  ones), and the blob's categorical encoding was read on a path no XGBoost
  blob reached and applied by no tree model's predict function. The explainer
  is given a function that replays the encoding on the rows it perturbs, as
  `xgboost_predict` does, and a test holds each row's attributions plus the
  base value to the model's own prediction. The `google-or` extra's guard also
  probes scipy, which `google_or_linear_solve_columns` imports, so a host with
  OR-Tools from elsewhere and no scipy is told to install the extra. The
  east-c-datascience compliance binary exports only the runtime, as the CLI
  does: its third-party archives (miniz among them, which libtorch's archive
  reader carries a copy of) stay private.

### The test harnesses

- **A test named `… (x86-64)` pins an answer only x86-64 gives** — a native
  library's own floating point, such as the bytes of an XGBoost fit. The
  east-c, east-py and east-node harnesses skip it on another architecture,
  reported as `[-]` outside the passed and failed counts.

### e3

- **A task or a function that names no runner runs on east-c**, on a machine or
  in a container; in a browser it runs on `east-web`. The `east-py` and
  `east-py-datascience` images hold east-c for it. The `east-node` image does
  not, since east-c is BUSL-1.1 and that image is AGPL-3.0 alone: a host that
  builds over it and runs such tasks adds `@elaraai/east-c-cli` and `libcurl4`.
  A package exported by an earlier release keeps such a task on east-node until
  it is exported again. To keep it there, name the runner:
  `runner: { runtime: 'east-node', platforms: ['@elaraai/east-node-std'] }`.
- **A published image says its own licence** in its labels, and what it is,
  where all six said `NOASSERTION` and the repository's description.
- **A Save of a record with indexes is applied on the record's runner**, in the
  launch that runs its mutation (#1990): east-c reads and writes the segments
  the change touches, in the primary and in each index, where e3's own process
  did. A browser's e3 does it on a worker. The record, its indexes, its history
  and every refusal are what they were, byte for byte and word for word, and
  nothing is to be migrated. What a caller may notice: a mutation's time limit
  (`limits.timeoutMs`, `budgetMs`) covers an apply its launch makes; its execution's
  peak memory is the higher of the two units'; and its log has a line where its
  launch left the apply to e3's process, saying why. *Wire:* the runner
  protocol's unit gains a `patch` work and its result a `conflict` outcome,
  neither package-borne nor stored, so a runner of an earlier release refuses
  this release's units.
- **A Save of a few rows into a large record is faster** (#2161): one row of
  1,000,000, with nine indexes, takes 109 ms on a desktop where it took 162. The
  runner writes the list of each changed collection's segments, and e3 encoded
  each a second time, to the same bytes; it stores the runner's now. A load
  gains where it changes what the record holds. On every store, a Save makes one
  call less for each collection it changes. *Wire:* none.
- **A Save that changes very many rows costs e3 itself less** (#2179). e3 places
  the parts of a record that a runner asks for, and looks besides for a request
  that the operating system did not tell it of. It now does so one look at a
  time, and goes through them only where there are more than last time. With the
  other changes of this release, a Save of 10,000 rows spread over 10,000,000
  takes 295 s where it took 327, and e3's own process 297 s of processor time
  where it took 509, on a machine with four cores. *Wire:* none.
- **Such a Save needs less memory of e3's own at its end** (#2045). It leaves
  some 285,000 files in its scratch directory, and e3 began to remove all of them
  at once. It removes 16 of a directory at a time now: 100,000 files take it 28
  MiB, where they took 96. The same goes for the scratch directory of a call, of
  an intake, and of a process that died. *Wire:* none.
- **A deploy that stops part way no longer loses the workspace's records**
  (#1998). A deploy removed every dataset ref and then wrote them again, so
  one whose process was killed, whose host ran out of time, or whose store
  failed a write in between left records without their state. The next deploy
  took each as new and started it from the package's initial value, and said
  nothing. A deploy now writes each ref once, over the one the workspace
  holds, and removes those the package no longer declares last. Deploying
  again finishes one that stopped, migrations included, and a reader never
  finds a dataset gone meanwhile. *Wire:* none.
- **A deploy refuses a record its workspace has lost**, naming it, where it
  made one from the package's initial value: one the deployed package declares
  and the workspace has no ref for. `--schema=reset` makes it anew.
- **A program that sends a record one request after another can have each
  applied once, however late it is sent again** (#2143). `recordMutate`
  (`@elaraai/e3-core`) takes `sender: { name, after, key }`: who sends, the
  commit of its own request that this one follows (`null` for its first), and
  this request's own key. Sent again, its last request is answered with its
  commit, whatever others wrote since. Any other that does not follow the last
  one the record took from that name applies nothing and throws
  `RecordSenderError`. `recordSenders` gives the last request of each name, its
  commit and its key, which a program that was stopped asks before it goes on:
  the e3 skill's guide to driving e3 from code has the lines, and how a mutation
  does the same by itself, over HTTP too. A Save reads and writes as often.
  *Wire:* none to migrate; a record's ref gains one reserved slot for each name
  (`$sender.<name>`), kept until the record is begun anew.
- **A page's Saves of one record land once, in the order they were made**
  (#2176, #2168). Two Saves could overtake each other and leave the older
  value, and one sent again after sixteen others was applied twice. A page now
  sends one request at a time, numbers its Saves, and asks the record what
  became of one that got no answer.
  - **Deploy again, and load open pages again.** Until then a Save from an open
    page is refused: "This page is out of date. Load it again, then save."
  - **A program that gave `idempotencyKey`** gives `sender: { name, after, key }`
    instead (above). `idempotencyKey`, `RECORD_KEYS_REMEMBERED` and the
    `Idempotency-Key` header are gone: a request that names no sender is sent
    once, and is not protected where it is sent again.
  - **A UI that matches on a mutation's outcome, or on its `error`,** meets two
    more cases: `not_saved`, with why (`no_connection`, `no_reason`,
    `others_first`, `page_left`, `server_failed`, `signed_out`), and `unknown`,
    where nobody can tell whether the Save is in. `error` is `unknown` too where
    some Saves that were on their way together are in and some are not, since
    whoever made either reads it. The case `transport` is gone:
    what it told of is one of these two now, or `invalid`, where the server
    itself refused the Save. A page's Save that others beat at every try was a
    `conflict` that named nothing, and is `not_saved` with `others_first`. A
    `committed` whose answer was lost names the record's newest commit, which may
    be somebody else's and whose state holds the Save, where it named the Save's
    own.
  - **The browser's Back from another page loads this one again.** Its drafts are
    kept, as after any reload; the steps of Undo are not.
  - **With Autosave on, a change that the record refused** is sent again once it
    is changed or Save is pressed, and once by a page that is loaded again. Until
    then the page says why it isn't saved. It was sent again each time that
    somebody else saved.
  - **Save stays on where nothing is wrong with the change**: where access was
    taken away, the write ran out of time, the machine ended its program, or its
    mutation is no longer deployed. The page says why, and to press Save. It said
    that the change was rejected, and to change what is flagged, where nothing
    was, and Save stayed off. Only what the mutation's own program refuses has to
    be changed first. An `onApply` answers the others with `not_saved`, whose
    `other` holds the reason in words, where it answered `rejected`.
  - **What a button's press came to is said until a button is pressed.** A table
    beside it whose own Save was in, also one that Autosave made, turned its
    "Not saved" into `committed`.
  - **A host that switches over `recordMutate`'s answer** meets three kinds
    more in its type, `not_saved`, `unknown` and `cut`. Only a page's numbered
    Save (`from`) is answered so.
  - **A host that mounts the record routes** names the largest request body it
    takes, `maxRequestBytes`, which a page's requests of several Saves stay
    under. Unset, it is this server's own, 64 MiB. The handler
    `callMutationSync` is now `callMutationsSync`, which takes several. **One
    that lets a caller make only some mutations** reads their names from the
    body (`saves`): the address names none any more.
  - **A program that sends a mutation over HTTP by itself** posts it to
    `…/records/:rec/mutations`, and names it in the body: `…/mutations/:mut`
    takes none any more. `post` of `@elaraai/e3-api-client` has lost its
    `extraHeaders`, so `request` comes right after `options`.

  *Wire:* the outcome's type is package-borne, so packages are exported again.
  A record's ref gains one reserved slot (`$pages`) and loses `$idem`,
  `$idem.commit` and `$idem.log` at its next write: no upgrade step. Over HTTP,
  `POST …/records/:rec/mutations` takes a page's Saves, and a workspace's status
  gains `records`.
- **An open "Delete …?" never becomes another page's or query's** (#2176).
  Where somebody else deleted the one it was asked about, it moved to the card
  that took its place, and a press deleted that page, a live one too. It closes
  now, also where its card only moves.
- **A Record says "Applied 2 changes" only of a Save that landed** (#2176). It
  said so too of one that met somebody else's change, above the banner that said
  that it conflicts.
- `STOCK_PLATFORMS_BY_RUNNER.east_c` lists `east-c-datascience`, and rack
  routing sends a runner listing it to the new `c-datascience` tier.
- The export's check of an imported function's platform calls knows which of
  its family's functions a stock package implements (`STOCK_PLATFORM_SUBSETS`:
  `east-c-datascience` carries the `google_or_*`, `xgboost_*` and `nn_*`
  families of east-py-datascience and no other). A task on an east-c runner
  listing it that imports a function calling, say, `lightgbm_train` is refused
  at export, naming the package and the function, where it passed and failed
  at run time. `runnerProvides` takes the function's name; without one it
  answers as before.
- **A rack rule's `--gpu` takes an `east-c` task whose platforms name
  `east-c-datascience`**, on the `c-datascience` tier (`resources.gpu` true),
  where it was refused for every runner but `east-py` (`gpu-not-east-py`,
  which still names every other runner's refusal: east-node, east-c without
  `east-c-datascience`, custom). Such a lease goes only to a rack whose report
  names `c-datascience-gpu` (`RACK_C_DATASCIENCE_GPU`), the word a rack says
  when its guest gives the GPU to east-c-datascience's work: a rack with a GPU
  that does not name it is never granted one, nor a rack run whose tasks ask
  for one, and the work runs locally, `no-rack-holds:gpu`, while no rack that
  names it could hold it. `py-datascience` GPU work asks no word, as before.
  `rackEverHolds(needs, all, tier, features)` takes the lease's tier and the
  rack's features (`rackGivesGpu`, `RACK_GPU_FEATURES`), and the routes'
  `canEverHold` is given the lease. *Wire:* none; the lease carries no new
  field, and the word is one more in a report's JSON list.
- **`@elaraai/e3-rack/launch` exports the event a runner container is started
  with**, its answer and the closures, for a host that starts containers of its
  own. Such a host updates its containers before its launcher:
  `docs/conventions/WIRE_MIGRATION.md` says what fails in each order, in the
  entry of a runner container's event (#2100). *Wire:* none.
- **A task whose runner could not read what it was started with ends in an
  error, and not as failed** (#2155), as where the runner is of another release
  than the e3 that started it. The error says that the runner exited 2 without
  recording how its unit ended, and then what the runner wrote to stderr. Over a
  rack such a task now runs on the developer's machine, or in the cloud, where
  it was taken for the task's own failure. *Wire:* none. What a caller may
  notice:
  - A Save, a load, a reindex and a piece of a function call that end so are
    `failed` as before, with exit code -1 in place of 2, since an error has none,
    and a deploy that builds an index throws as before. Each says before the
    runner's words that it exited 2 without recording how its unit ended. A
    function call that runs whole is told as before, with exit code 2.
  - A Save or a load whose launch ends in any error, such as a full disk, says
    that error first. It gave the launch's log alone, which may say no more than
    how long the launch took.
  - A program that ends its runner by itself with exit code 2 (`os._exit(2)` in a
    python function) ends in an error too, and over a rack runs once more
    elsewhere. A command of `e3.customTask` that exits 2 has failed, as before.
  - A build of an index, or a merge of a summary's totals, that ended without a
    result is `failed`, where it was `invalid`, as if the request were wrong.
  - `e3 dataflow run` lists a task that has no exit code by its error alone,
    where it said "spawn failed" of a runner that had run.
  - `@elaraai/east` exports the exit code, `UNIT_LOST_EXIT_CODE`.
- **A task or a call goes on, with the same result, on its project's own runner
  of an earlier release** (#2162): of any release after 1.0.147, up to e3's own.
  Many runners come from a project's `node_modules` or `.venv`, or from a task's
  environment, and such a task stopped wherever a later e3 had changed its own
  work. It may still stop where East itself gains a type or a file format.
  Records are outside it: a Save (a call's drafts too), a load, an index, and the
  program e3 writes to merge a summary, on a runner their author names, need a
  runner of e3's own release. *Wire:* a unit names nothing that sorts after what
  it holds, but for `steps`, whose list names every kind of step and which only
  records write; and a result is read in an earlier form. No stored form changes.
  - *Migration:* a project whose runners are of 1.0.147 or earlier moves to this
    release once: lock its East at it and install it, and export the package
    again if a task has an environment, whose tasks are then computed once more.
  - Below the words of a runner that did not come with e3, and may be of a
    release that e3 does not run, e3 says what to do: where it exited 2, and
    where its result does not read.
  - `@elaraai/east` exports `encodeUnit`, which writes a unit's file. A host that
    writes units of its own, and lets a project bring its runner, uses it in
    place of `encodeBeast2For(UnitType)`.
- **A lock whose holder died is given to one at a time in a local repository**
  (#2154). Two that found it dead at once could both be given it, and so could
  two where its holder let go and ended as one of them read it. Then a write
  could be lost, though its writer was told that it was made, and a deploy, a
  workspace's removal or a garbage collection could run beside a write. Now one
  process at a time removes a dead lock, in a turn that is a file beside it
  (`exclusive.beast2.stale`), and only the one it found dead. *Wire:* none. What
  a caller may notice:
  - Every process on a repository must run this release: an earlier e3 beside it
    still removes a lock that somebody holds.
  - Who only looks at a lock, as a status does, removes nothing. A dead one's
    file stays until somebody asks for the lock, or its workspace is removed.
  - The first lock after a death takes a few milliseconds longer. On a volume
    that refuses hard links it takes some 2 s longer, and so does a shared one,
    which made no link before. Where several want it at once, one that waits asks
    again after about 100 ms, as for any lock, and one that asks once, as a
    deploy from the command line does, is told that the workspace is locked.
  - A refusal (`WorkspaceLockError`) names no holder that has died.
  - A garbage collection asked for just as a workspace is removed can be told
    that a dataflow runs there. Sent again, it goes through.
  - On Windows a dead lock can seem held once another process has its holder's
    process number. A look may have removed it before that, and no longer does.

### east-node-io and the agent plugins (libraries off vulnerable releases)

- **east-node-io moves to `mongodb` 7, `basic-ftp` 6 and SheetJS `xlsx`
  0.20.3, and to `fflate` in place of `adm-zip`; east-plugin and the two
  plugins to zod 4 with `@modelcontextprotocol/sdk` 1.32**, releases that fix
  what a dependency audit flags in the ones before. What a program sees is
  unchanged but for:
  - `xlsx` is fetched from SheetJS's CDN
    (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`), where SheetJS
    publishes its fixed releases (npm has none after 0.18.5), so an install
    needs that host. This repository's lockfile holds the tarball to a
    pinned SHA-512, which pnpm checks on every install here, and
    `make check-version` (`scripts/check-pinned-tarballs.mjs`) fails when the
    lockfile's hash is missing or not the one pinned. A project installing
    east-node-io fetches the same URL: npm writes the tarball's SHA-512 into
    its own `package-lock.json` at the first install and checks it after;
    pnpm 10 writes none for a tarball, so a pnpm project holds it to a hash
    only by adding the `integrity` to its own lockfile. `Format.XLSX` reads
    and writes dates as it did.
  - `Compression.Zip` writes and reads archives as it did, and still refuses
    an encrypted entry and one whose bytes do not match their CRC-32.
  - FTP: a PASV answer naming another host than the one connected to is
    refused, as an FTP bounce would be; EPSV, which is tried first, names
    none.
  - MongoDB: `authMechanism=MONGODB-AWS` takes no credentials in the URI and
    needs `@aws-sdk/credential-providers` installed beside the driver.
