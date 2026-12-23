# Composite Records v2 — Design of Record

Design for composite records ([#1465](https://github.com/elaraai/east-workspace/issues/1465)),
built fresh on `main` (`v1.0.122`, post-`#1707`, `#1739`, `e3-rack`, `e3-sync`,
`e3.forEach`, `deploy-keeps-outputs`, `#1916`, and `#1917`). Supersedes the
monolithic-storage design in [#1468](https://github.com/elaraai/east-workspace/pull/1468)
and its stacked draft PRs (`#1663`–`#1690`), incorporating Rulings 57–59
(independent per-source storage and indexes), a strictly forward-only reactive
dataflow model without backwards catch-up executions, full `e3-cloud`
(S3 + DynamoDB + Step Functions + multi-instance API) seam readiness, and a
reusable 4-layer formal verification harness.

Applies to all backends: local (`e3-cli` / `e3-api-server`), `e3-rack`,
`e3-web`, and `e3-cloud` (`elaraai/e3-cloud#280`).

---

## 1. Goals & Non-Negotiable Invariants

A **composite record** combines one or more **external systems of record**
(primarily task outputs in the dataflow, plus manual `e3 load` deliveries) with
one or more **internal mutable sources** under **one logical record** and
**shared secondary indexes**.

### Hard Invariants
1. **Zero Write Interference Across Sources:** Syncing 250k–1M+ rows into an
   external source (`erp`, `wms`) runs heavy compute exclusively inside
   `TaskRunner` (`east-c` / `e3-rack` / `e3-cloud` / `e3-web`) and commits via
   an $O(\text{segments})$ (`< 1 ms`) manifest splice — never rewriting `own`'s
   primary or entry-index segments, never replaying sibling loads' deltas, and
   never blocking or starving `own` saves (~2–10 ms).
2. **Absolute Source Ownership:** External entries are written only by their
   declared load. Mutations, UI saves, patches, drafts, and optimisers write
   only solution sources (`source.mutations`) and fail closed (`invalid`) on
   any external entry (including `insert` and stale `replace`).
3. **Exact Primary ↔ Index Equivalence:** At every committed state `H`, every
   index read (point lookup, range scan, time window, pagination,
   summary/totals, `e3.index` in tasks/functions) equals rebuilding that index
   from `H.primary`, with exact `#1916` overflow guards.
4. **No Reader or Stored-Form Changes:** `key_bound.ts`/`key_bound.c`, the
   BEAST2 v5 readers and every stored form require zero changes. The runners
   (`east-c`, `east-node`, `east-py`) have since gained one unit of work,
   `patch` (`e3-data-architecture.md` §3.5, #1990), which applies operations
   by key to a stored collection; nothing they read or ran before changed.
5. **Cloud-Native Seams (`e3-cloud` First-Class):** Zero process-local
   coordination (`WeakMap`s, in-RAM `wake()`), zero blocking unbounded locks,
   zero `LocalStorage`-only worker hacks, dedicated `< 100`-byte DynamoDB
   `WAKE` control items (preventing hot-item WCU throttling), strict 400 KiB
   DynamoDB / 256 KiB Step Functions state budgets, and explicit blue/green GC
   cutover safety.
6. **Zero Hand-Rolled East Utilities:** Every comparison, equality check, print,
   parse, sorted collection, patch diff/apply, and fuzz/property generator uses
   `@elaraai/east` and `@elaraai/east/internal` (`compareFor`, `equalFor`,
   `isValueOf`, `printFor`, `parseFor`, `SortedMap`, `SortedSet`, `variant`,
   `some`, `none`, `StructType(entries)`, and `fuzz.ts`: `randomStream`,
   `seedFuzz`, `randomType`, `randomValueFor`).
7. **Formally Verified Before Merge:** Pure state-transition modules backed by
   BFS safety + Tarjan SCC fair-cycle liveness model checking, Deterministic
   Simulation Testing (Step Functions amnesia + ambiguous writes +
   multi-instance), multi-segment differential oracle property testing, and
   O(1)-RAM streaming `e3 verify` — reusable across all of `e3`.

---

## 2. Public SDK Surface (`@elaraai/e3`)

```ts
export const orders = e3.recordComposite('orders', OrderType, {
  sources: (source) => ({
    // Fed by a dataflow task output, input, or another record (first priority):
    erp: source.load(StringType, combineErp, loadErp),
    // Manual push via `e3 load` (PR 6):
    wms: source.load(StringType, WmsDeliveryType, loadWms),
    // Solution's own mutable source:
    own: source.mutations(StringType),
  }),
  initial: { own: new Map() },
  indexes: (index) => ({
    by_customer: index.on(['customer']),
    by_window: index.flatSeries({ key: 'line', from: 'start', to: 'end', tile: 'day' }),
    summary: index.summary({ key: 'line', from: 'start', to: 'end', tile: 'day' }),
  }),
  mutations: (mutation, { state, key, edit }) => ({
    // `edit` is typed ONLY to solution sources' cases (variant('erp', ...) is a TS compile error):
    plan_order: mutation.edit(East.function(
      [state, StringType, OrderType, edit], NullType,
      ($, _current, id, order, edit) => {
        $(edit.set(variant('own', id), order));
      },
    )),
    patch: mutation.patch(),
  }),
});
```

### SDK Validation & Contract Rules
- **Source count cap (`MAX_COMPOSITE_SOURCES = 16`):** Enforced in SDK, package
  import, and deploy (strictly `< SEGMENTS_CACHE_MAX_ENTRIES / 2 = 32` so no
  single composite index can thrash `e3-api-server`'s 64-entry manifest cache).
- **Source names:** Must match `IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/` (never
  contains `.`, so `<record>.<source>` splits uniquely at `lastIndexOf('.')`).
- **Composite key & row types:**
  - `CompositeKeyType = VariantType` built from `sources` in canonical
    `compareFor(StringType)` order.
  - Each source key type `K_s` must satisfy
    `isImmutableType(K_s) && !containsNever(K_s)`.
  - **`checkPureDataType` (cycle-safe recursive validator):** Walks `Struct`,
    `Variant`, `Array`, `Set`, `Dict`, and `Recursive.node` (with a `visited`
    set) and rejects `FunctionType`, `AsyncFunctionType`, `RefType`, and
    `NeverType` anywhere in `RowType` or any index `value` projection. This
    closes the `RecursiveType` gap in `libs/east/src/types.ts` and guarantees
    an empty BEAST2 v5 `sourceMap` and byte-identical canonical `header` hashes
    across TS, C, and Python writers.
- **Load function signature — Lazy `current` reader capability:**
  - Rather than passing a materialized `Dict<K_s, RowType>` (which forces an
    $O(N)$ unwrap copy and OOM on non-partitioned deliveries), `loadFn`
    receives a lazy source-scoped reader capability:
    ```ts
    (delivery: DeliveryType, current: SourceReadHandle<K_s, RowType>, emit: SourceLoadEmit<K_s, RowType>) => NullType
    ```
    where `current` provides `.get(id)` / `.has(id)` / `.each($, (row, id) => ...)`
    lowering directly to `old_source.tryGet(variant(s, id))` and
    `$.for(old_source, ...)` with zero copy and 100% native `east-c` lazy
    paging, plus convenience helper `source.loadDiff(keyType, feedOrDelivery, nextRowsFn)`
    for the common snapshot-diff case.
  - Pure, synchronous East — checked by `checkPureIR(..., LOAD_PURITY)` both at
    definition time and post-link in `export.ts` (`#1916` import-smuggling
    protection), with index `refer` registered under both mutation and
    load/index runners.
- **Name clash & cycle refusals (`package.ts`):**
  - Refuse any task named `<record>.<source>` for **all** external sources
    (both fed and manual `e3 load`).
  - Refuse any cycle through a fed load; widen `readPath` in `package.ts` to
    handle `ForEachDef` (`e3.forEach`).
- **All 12 index kinds supported uniformly:** `on`, `key`, `keys`, `interval`,
  `area`, `flatSeries`, `summary`, `totals`, `nestedSeries` (+ `<name>_span`),
  and `entries` (+ `<name>_rows`).

---

## 3. Storage, Manifest Splicing & Shared Index Architecture

### 3.1 Distinct `$composite_record` State Envelope

Keeping `RecordStateType` (`'$record'`) untouched and adding a distinct tagged
kind **`'$composite_record'`** avoids breaking `gc-graph.ts`'s prefix match on
existing 3-field `$record` objects and avoids rewriting immutable
`RecordCommit.state` hashes in deployed repositories:

```ts
export const COMPOSITE_RECORD_STATE_KIND = '$composite_record';

export const CompositeRecordIndexStateType = StructType({
  /** RecordIndexObject hash this index was built under (unchanged from plain records). */
  index: StringType,
  /**
   * Per-source standard `Dict<{ ik, k }, P>` CollectionManifest hashes, keyed by source name.
   * - Entry indexes (9 kinds): k = CompositeKeyType (100% mathematically disjoint across sources).
   * - Summary indexes (3 kinds: summary, totals, _span): k = NullType.
   */
  sources: DictType(StringType, StringType),
  /**
   * Present (`some(hash)`) ONLY for summary indexes (`summary`, `totals`, `_span`):
   * materialized globally-merged `Dict<{ ik, k: Null }, RecordSummaryTotalsType>` manifest.
   * Absent (`none`) for all 9 entry index kinds (virtually merged on read).
   */
  merged: OptionType(StringType),
});

export const CompositeRecordStateType = StructType({
  /** Always '$composite_record'. */
  kind: StringType,
  /** Zero-copy spliced CollectionManifest hash of `Dict<CompositeKeyType, RowType>`. */
  primary: StringType,
  /** Per-source primary CollectionManifest hashes (`Dict<CompositeKeyType, RowType>`, only `.s` rows). */
  sources: DictType(StringType, StringType),
  /** Index name -> CompositeRecordIndexStateType. */
  indexes: DictType(StringType, CompositeRecordIndexStateType),
});
```

**Envelope & GC Invariants:**
- **Always stored** (even with 0 indexes) so `sources` survives every commit.
  Decoded with strict BEAST2 limits (`maxTypeSectionBytes: 4096`,
  `maxEntries: 256`, `backReferences: false`), matching `decodeBoundedCommit`.
- **`dataset-open.ts`:** `readRecordStateObject` returns a discriminated union
  (`RecordState | CompositeRecordState | null`) with full defensive cloning of
  `sources` and every `indexes[k].sources` `Map`. `openDatasetObject` unwraps
  `$composite_record` → `state.primary` identically to `$record`.
- **One shape above the store (`record-state.ts`, #2064):** the two envelopes
  are read into one `RecordStateRefs`, its rows and each of its indexes a
  source at a time. A plain record's is a state of one source,
  `PLAIN_SOURCE`, whose rows are all of its rows. So a Save, a load, a reindex,
  a deploy, a migration and a restore are each written once, over the sources
  a state holds, and only `readRecordState` and `writeRecordState` know the two
  envelopes. What is stored of either kind did not change with it.
- **`gc-graph.ts`:** Dispatch in `extractChildren` by matching
  `(value as { kind?: unknown }).kind` against `TAGGED_KINDS` and validating
  its field prefix (eliminating field-order prefix collision fragility).
  `$composite_record` extracts `primary` (`'value'`), all `sources.values()`
  (`'value'`), all `indexes[*].index` (`'node'`), all
  `indexes[*].sources.values()` (`'value'`), and `indexes[*].merged` when
  `some` (`'value'`).
- **`packages.ts` (`walkPackageObjects`):** Updated to walk
  `$composite_record` completely (all `sources`, `indexes[*].sources`,
  `indexes[*].merged`), plus fix the pre-existing `addRecordIndex` omission of
  `index.form.value.mergeIr`.
- **`e3-rack/src/lease/closure.ts`:** Zero changes required (every staged task
  input resolves via `openDatasetObject` / `inputObject` to a single standard
  `CollectionManifest` hash).

### 3.2 Primary Manifest Splicing & Downstream `pieces.ts` Canonicality

- **Splicing (`splicePrimaryManifest`, `< 1 ms`, zero segment reads):**
  - Sources ordered strictly ascending by `compareFor(StringType)`.
  - Always-on commit-door assertions verify: `level === 0n`,
    `rule === SEGMENT_RULE_KEYED`, identical canonical `headerHash`,
    structurally equal `type`, `count >= 1n` on every entry, valid 64-hex hash,
    and every decoded fence carries `tag === source` and is strictly `>`
    previous fence.
  - Empty sources contribute 0 entries; when all sources are empty,
    `entries: []` still stores the canonical `headerHash`.
- **Preserving deterministic piece hashes under downstream `e3.partition(orders)`:**
  - Direct `entries` concatenation leaves a `< 256`-row source tail as an
    interior segment. To prevent `recut.ts` from producing alignment-dependent
    piece hashes when a downstream task partitions `orders`, `pieces.ts` detects
    `$composite_record` primary inputs and emits separate `CollectionSource`
    spans per source-tag range (breaking `continues` and omitting `nextFence`
    at the source seam). That keeps `< 1 ms` primary commits while guaranteeing
    100% canonical deterministic piece hashes (re-cutting at most 1 tiny seam
    segment only in the single piece that straddles a source boundary).

### 3.3 Entry Indexes (9 Kinds): Per-Source Standard Manifests + Batched `VirtualCompositeIndex`

All 9 entry index kinds (`on`, `key`, `keys`, `interval`, `area`, `flatSeries`,
`nestedSeries`, `entries`, `<idx>_rows`) store per-source standard
`Dict<{ ik, k }, P>` manifests under `indexes[name].sources[s]`. Because
`k = variant(s, id)`, `(ik, k)` is **100% mathematically disjoint across
sources**.

**HTTP API (`e3-api-server`) — `VirtualCompositeIndex` over `M_1, ..., M_S`
(pinned under immutable `$composite_record` hash `H`):**
- **Single-source fast path:** When $\le 1$ source manifest is non-empty,
  delegate directly to that single `DatasetSegments` (zero overhead).
- **Metadata:** `elementCount = Σ M_i.elementCount`, `bytes = Σ M_i.bytes`,
  `segmentCount = Σ M_i.segmentCount`.
- **A page's size is a plain record's** (#2061): at most the rows asked, and no
  more than the byte budget takes by the rows' average **stored** size, a joined
  row's record row included. One rule, `pageRows` (`dataset-reads.ts`), for
  every paged read of either, so a composite's page is as full as the plain
  record's of the same rows.
- **Shared concurrency & deadline discipline:** Every endpoint shares **one**
  per-request concurrency limiter (`SEGMENT_READ_CONCURRENCY = 8`) across all
  $S$ sources (never `8 × S`). The deadline is asked before a segment read and
  nowhere else (`decodedSegmentsAcross`): what the segments in hand hold is
  answered whatever the time, as for a single manifest. A read of rows or of
  runs answers the entries it reached; a search, `within` or `place` left short
  is refused (`DeadlinePassedError`, `503`).
- **The event loop's turns:** a read counts its steps, each a row decoded or a
  fence compared, and gives the event loop a turn every `STEPS_PER_TURN`
  (`Pace`, `segments.ts`), so a long batch over segments in memory holds no
  other request up.
- **`?find=true` & `?findKeys=true` (`locateAll`, `key-search.ts`):** one search
  for one manifest or several. Each bound's segment in each $M_i$ is found by a
  bisect of its fences, every segment so found is read once for all the bounds,
  and the bound's row is the sum of its rows in each $M_i$, its key the least of
  theirs (`compareFor(entryKeyType)`) — one exact contiguous
  `{ found, row, count }` in global `(ik, k)` order.
- **Rows by their place (`VirtualCompositeIndex.rowsIn`), for `?page=true`,
  `?runs=true`, `?within=true`, `?place=true` and `?rows=true`:**
  - **The segments, from the fences, with no read:** taking every source's
    segments in the order of their fences, the segments begun before a fence
    hold every row before it, and all of their rows but those of each source's
    last are before it. So a global row lies between two fences its place says,
    in one segment of each source or in one begun between the two. The runs,
    ascending, are placed in one pass over the fences.
  - **Those segments, read together**, each once, in the order the runs need
    them. A run reads some $S$ segments past the ones that hold its rows at
    each end, and no segment waits on another.
  - **One merge over them**, a heap of each source's next key. Each run is
    reached from where the one before it ended: a row at a time when it is
    close, and otherwise by aiming some rows on in every source and passing the
    source whose key is least, which passes many rows a step.
- **Result:** Zero wire changes to `/datasets/*` and zero changes to `Plan`,
  `Calendar`, `Sheet`, `Record`, `Slice`, `Nested`, `Drafts`, `Schematic`, or
  `Flowchart` index readers.

### 3.4 Summary Indexes (`summary`, `totals`, `_span`) — Materialized `merged` + Segment-Diff Commit

For the 3 summed index kinds (`indexObj.form.type === 'summary'`),
`$composite_record.indexes[name]` stores both per-source `sources[s]` and
materialized `merged: some(hash)`.
- **Interactive `own` mutation:** Updates `sources[own_i]` and applies the net
  tile delta across all touched solution sources to `merged` (single
  `INTEGER_MAX` overflow check; ~2 ms).
- **External `erp` load:** a load made by its changes adds them to `merged` as
  to its source's own totals, a launch each; one made anew merges every
  source's in Stage 3 (`mergeSummaries` on `TaskRunner`). Either way
  `candidate_merged` is computed in `east-c`, off the server thread (§4.2).
- **At commit time (100% immune to `$compact`, zero S3 commit-chain walks,
  associative overflow safe):** Compare `latest.indexes[sum].sources` against
  the manifest hashes the load's `candidate_merged` was made of:
  1. **Identical** → `< 1 ms` pointer swap.
  2. **Changed in `<= 8` segments of non-`source` manifests** (detected in
     $O(\text{segments})$ by comparing segment hashes — 0 commit reads) → diff
     only those changed segments (`latest_other_sum - base_other_sum`) into one
     exact net tile delta and apply once through the summary's fold
     (`summaryFold`, `record-fold.ts`).
  3. **Changed in `> 8` segments** (e.g. concurrent sibling `wms` load) **or if
     the fold refuses a total past an overflow/underflow boundary** (eliminating
     non-associative intermediate overflow false positives) → re-run Stage 3
     `mergeSummaries(latest.indexes[sum].sources)` on `TaskRunner` (~20–50 ms
     in `east-c`, never blocking the API server).
- **Zero-count deletion invariant:** Deleting the last row of a tile in `own`
  removes that tile from `sources['own']` while preserving `erp`'s positive
  count in `merged`, and deletes from `merged` only when combined
  `count === 0n`.

### 3.5 East Tasks & Functions Reading `e3.index(composite.indexes.<name>)`

- **Summary indexes (`summary`, `totals`, `_span`):** `inputObject` returns
  `indexes[name].merged.value` — 1 standard `CollectionManifest` hash; works
  unchanged in `e3.task`, `e3.streamTask`, and `e3.function`.
- **Entry indexes (9 kinds) — expanded at SDK definition time:**
  - `TaskInputType` and `FunctionInputType` (both package-borne, hard cutover)
    gain `source: OptionType(StringType)`.
  - **`InputReadType` (`FunctionCallJobType.call.inputs`) stays unchanged**
    (zero upgrade step needed for function calls): `InputRead` records
    `{ path, index, hash: recordStateHash }`, and `stagedInputs` resolves
    `fn.inputs[i].source` directly against `$composite_record`.
  - Inside `e3.streamTask` and `e3.function` — and a callback overload of
    `e3.task` — a composite entry index expands at definition time into $S$
    standard `Dict<{ ik, k }, P>` parameters and passes a composite `IndexRead`
    object whose `.of`/`.between`/`.events`/`.overlapping`/`.within`/`.unset`/
    `.unplaced` read each run of the index as one over the $S$ `Dict` inputs,
    in the index's order: the key `ik`, then `k`, as a plain record holds it
    (#2059). The merge is East the SDK generates (`walkRun`, `index-read.ts`)
    over native `dict.prefix`/`dict.range`, so every runner runs it. The source
    with the most rows is walked once and gathered 64 rows at a time; the
    others' rows beside them join them in memory where they are few, and are
    read a stretch at a time, source by source, where they are not. The body is
    in the program once. A `nestedSeries` reader reads the tree of one row,
    whose source `k`'s case names, and reads that source's `Dict` alone.
    Raw single-`Dict` `e3.task` refuses composite entry indexes at compile time
    with a clear message pointing to `e3.streamTask` or the callback form.
  - Thread `source` through all 5 `inputObject`/`taskInputRead` sites
    (`dataflow.ts`, `workspace-bundle.ts`, `executions.ts`,
    `workspaceStatus.ts`, `oneShot.ts`), decouple `resolveInputs` to iterate
    `TaskObject.inputs`, and deduplicate `dataflowGetGraph`'s displayed
    `inputs`.

---

## 4. Write Protocols: Mutations, 3-Stage External Loads & Lifecycle Operations

### 4.1 Internal Mutations (`source.mutations`) — Multi-Source & Linearizability Safe
- **Compile-time:** `edit` capability in
  `mutations: (mutation, { state, key, edit }) => ...` accepts only solution
  source cases.
- **Runtime external refusal (100% compatible with `#1916` conflict short-circuit):**
  - `dictPatchOps` checks `whole.before` vs `whole.after` for external-source
    key changes **before** checking `whole.before !== state` (so stale
    `replace` touching external keys returns `invalid`, never `conflict`).
  - `patch`/`reduce` programs check touched keys' source tags **before**
    `rowChanges` and emit a dedicated refusal marker `$external` (checked
    before `$conflict` in `applyCompositeDelta` → `ExternalSourceWriteError` →
    `invalid`).
  - 0-index fast path `patchDelta` rejects external source keys immediately and
    demuxes by `key.type`.
  - `RecordDraftLaid` gains `{ kind: 'invalid'; message: string }`;
    a drafted state keeps the `kind` it was laid over (`RecordStateRefs`, §3.1),
    so `recordLayDraft` / `functionDrafts` preserve `$composite_record`.
- **`applyCompositeDelta` (`record-apply.ts`):** Handles single or multiple
  solution sources (`own1`, `own2`) atomically in one mutation: demuxes
  `'primary'` ops by `key.type` into `sources[s]`, demuxes entry-index ops by
  `key.k.type` into `indexes[idx].sources[s]`, and folds per-source summary
  deltas (`sources[s]`) + combined net delta (`merged`, single `INTEGER_MAX`
  check). Never opens any external source's segments.
- **In the program's launch (`routeMutation`, `record-launch.ts`, #1990):** the
  same demultiplexing (`routeCompositeDelta`) writes each of those collections'
  ops as one job of a `patch` unit, which the program's runner applies beside
  it: a job for each source changed, one for each source of each index, and a
  summary's `merged` after its sources. The launch answers `$external`,
  `$conflict` and a job's refusal as `applyCompositeDelta` raises them. It
  leaves the delta to `applyCompositeDelta` where the routing meets anything
  else, such as an op on a source no mutation may write, or sources' changes to
  one total whose sum no Integer holds (`e3-data-architecture.md` §3.7). A
  load's delta (§4.2) is applied by launches of its own, one a collection.
- **The spliced primary and its commit, one batch:** a Save names its new
  primary by its content's hash and stores nothing for it (`primarySplice`,
  `record-composite.ts`), then stores it with the state object, the arguments'
  tuple and the commit that name it (`storeCommit`): a write of its own was a
  round trip more on a store whose writes are round trips. Nothing reads any
  of the batch until the ref names the commit. A draft stores no commit, so it
  stores the primary as it answers. A load (§4.2), a deploy and a system
  commit splice and store theirs as before (`splicePrimaryManifest`).
- **CAS & Linearizability:**
  - `mutation.patch()` (never reads external rows): commits as long as
    `latest.sources[s] === baseSource[s]` for every touched solution source `s`
    (re-splicing `primary` in `< 1 ms` if an `erp` load landed mid-save).
  - `mutation.edit` / `mutation.reduce` (reads `state`, which may inspect `erp`
    rows for cross-source business invariants): checks
    `latest.primary === basePrimary` and retries once (~5 ms) in the rare
    `< 1 ms` window where an `erp` commit lands mid-mutation (preserving strict
    linearizability while staying 100% unblocked during the entire multi-minute
    `erp` load execution).

### 4.2 External Loads — By Their Changes, or Anew in 3 Stages, on a `TaskRunner`

```mermaid
flowchart LR
  D["delta program<br/>Split TaskObject (east-c/rack/cloud)<br/>(delivery, old_source_primary) → delta"] --> P["a launch a collection, side by side<br/>route + patch in east-c<br/>source's rows, its part of each index, each summary's merged"]
  P --> CAS
  S1["Stage 1: load_primary<br/>Split TaskObject (east-c/rack/cloud)<br/>(delivery, old_source_primary) → new_source_primary"] --> S2["Stage 2: N index builds in parallel<br/>Existing buildRecordIndexes over new_source_primary<br/>→ new_source_indexes[0..N-1] + stats"]
  S2 --> S3["Stage 3 (summary indexes only):<br/>mergeSummaries(latest_sources) in east-c<br/>→ candidate_merged"]
  S3 --> CAS["< 1 ms Stateless Commit CAS<br/>1. Check latest.sources[s] === base AND index schemas match<br/>2. touchReachable(new manifests), less what the ref holds<br/>3. Splice primary + swap indexes[*].sources[s] + update summary merged<br/>4. writeIf + wake(repo, ws)"]
```

Both ways leave the same manifests, byte for byte, and in both a runner reads
and writes every row.

- **Which way:** by its changes costs what the load changes, about 40 µs a
  changed row with two indexes; anew costs what the source holds, about 10 µs a
  held row.
  - A `source.load` goes by its changes, over a delivery of any size and
    whether or not it is partitioned. One of more than 4,096 rows, and of more
    than a quarter as many as the source holds, is made anew
    (`rewritesSource`).
  - A `source.loadDiff` finds the rows that are gone by reading every row held,
    so it is made anew, but for one that is not partitioned whose delivery and
    source are both small.
  - A load whose changes the record refuses as stale, or as leaving a total no
    summary holds, is made anew. One that would write another source is
    `invalid`.
- **By its changes:**
  - **The delta program (`deltaIr`):** a `TaskObject` with the partition Stage 1
    has, whose body reads the rows it is asked for from `old_source_primary`.
    It emits a mutation's delta (§4.1): each row's op as the body writes it, and
    every index's changes for the rows written, given in lots of 1,024 rows, so
    a unit holds no more of them than that. A summary's changes to one key come
    in several lots, and from several pieces, so the output's `merge` adds them
    up (`deltaMerge`, `record-delta-programs.ts`).
  - **The apply (`patchSource`, `record-patch.ts`):** one launch
    (`TaskRunner.executeMutation`) for each collection the delta changes: the
    source's rows, its part of each index, and a summary's `merged`. A
    collection it changes much of is changed in ranges of its keys, a launch
    each, sized as a split task's pieces are by the segments the changes land
    in, and the ranges are concatenated. A launch's program is the delta's route
    to its collection (`deltaRoute`), East that e3-core writes and `east-c`
    runs, and a `patch` unit beside it takes what it emits as its operations.
    e3-core reads manifests and fences, never a row.
  - The commit names the delta (`commit.delta`), so history shows what the load
    changed. One made anew names none.
- **Anew, the 3-stage pipeline:**
  - **Stage 1 (`load_primary`):** Standard split `TaskObject`
    (`output: dict(merge: none)`) over `(delivery, old_source_primary)` using
    dedicated `TaskSplitType` case
    **`cut_case: { by: Array<String>, case: String }`** on `old_source_primary`
    (leaving `TaskPartitionType` & `SplitCallRequestType` wire-unchanged).
    `pieces.ts:cutOf` unwraps `key.value` symmetrically for both `first` and
    `other`. Emits `(variant(s, k), row)` directly into **`new_source_primary`**
    (`CollectionManifest` of `Dict<CompositeKey, Row>`). Unchanged pieces hit
    execution cache. A `source.load` body is held to its piece (#2058): a key
    it reads or writes whose cut is before the first or after the last of the
    rows it is given, in the delivery or in `old_source_primary`, fails the
    load (`record-load-piece.ts`, East the SDK generates into the body). The
    program is told neither its piece's bounds nor that it runs whole, so the
    rule is the same in one piece.
  - **Stage 2 (`N` index builds in parallel):** Reuses the existing
    `buildRecordIndexes` split `TaskObject`s (`indexObj.buildIr`,
    `partition: cut(by: [])`) pointed at **`new_source_primary`** → outputs
    `new_source_indexes[idx]` for all `N` indexes directly in
    `east-c`/`rack`/`cloud`. Companion diff task
    `(old_source_primary, new_source_primary)` (`cut(by: [])`) computes exact
    `{ set, deleted, unchanged }` counts (and optional `deltaHash` for
    `e3 history --delta`, bounded so massive nightly loads do not double
    storage needlessly).
  - **Stage 3 (`mergeSummaries` — summary/totals/`_span` only):** Standard
    `TaskObject` (`output: dict(merge: some(mergeIr))`) merging the $S$
    per-source summary manifests in `east-c` with exact `INTEGER_MAX` guard.
- **Commit CAS Guards:**
  1. `touchReachable` on `new_source_primary`, all `new_source_indexes`,
     `candidate_merged`, and `delta` (GC safety), passing over what the state
     the ref names holds already (`held`): the ref keeps that until the
     `writeIf`, which is refused once the ref has moved. So a load of a few rows
     re-references what it wrote, whatever the record holds.
  2. Verify both **`latest.sources.get(source) === baseSourcePrimary`** and
     **exact `(indexName -> indexObjHash)` schema match** across
     `builtIndexes`, `latest.indexes`, and `resolved.indexes`
     (`assertRecordIndexesMatch`). On index schema drift, restart (Stage 1
     `new_source_primary` is already cached; only added/changed indexes run).
  3. Re-splice `primary`, swap `indexes[*].sources[source]`, reconcile summary
     `merged` via §3.4 segment-diff (0 commit reads), enforce `actorRefusal`
     (1 KiB), update ref slots (`$load.<source>`, `$load.<source>.commit`,
     `$load.<source>.execution`, `$load.<source>.feed`, `$load.<source>.asOf`,
     clear `source` from `$pending`), `writeIf` + `wake(repo, ws)`.

### 4.3 Lifecycle Operations (`migrate`, `deploy`, `reindex`, `rollback`, `restore`, `compact`, `export`)
- **A delivery is given to a source once (`record-load-slots.ts`, #2053):** a
  `source.load` may add each delivery to the rows it holds, so giving it one
  twice counts it twice. One rule, `deliveryDue`, says whether a fed load is
  due, and the run, its prediction and `recordLoad` itself ask it: it is due
  when `$load.<source>` names another delivery, or `$pending` names the source.
  A forced run gives a `source.loadDiff` its delivery again, whose rows are its
  last delivery's whatever they were, and a `source.load` never.
  - A record feed's delivery is its rows (`feedDelivery`: its state's
    `primary`), so an index added to it, a reindex or a compaction delivers
    nothing.
  - A **rollback** or a restore carries every load slot. The whole record goes
    back, what each source was given since with it, and it stays back until a
    feed gives another delivery. Rolling the rollback back brings it back.
  - A **deploy** marks a fed `source.loadDiff` in `$pending` when its code does
    something else: another body (`isSameProgram`, which passes over the lines
    a program was written on), partition or runner. A `source.load`'s new code
    takes effect with its next delivery. The deploy and its plan say which
    (`RecordLoadPlan`).
  - A source **turned from `source.mutations` to a load** is refused while it
    holds rows, as a changed set of sources is, since its deliveries would
    write over them (#2055). One **turned from a load** keeps its rows and
    loses its slots.
  - An **export** carries the slots, and a mint or a reset writes them
    (`importedLoadSlots`) beside the rows they are of.
- **`runRecordMigrations` (`record-deploy.ts`):** `migration.rows` runs
  per-source over `prior.sources.get(s)` and re-splices into
  `$composite_record`. `migration.rekey` / `migration.value` / `$init` /
  `$restore` from a flat manifest splits by variant tag in `TaskRunner` into
  per-source manifests and wraps in `$composite_record`.
- **`buildDeployIndexes`, `recordReindex`, `recordSystemCommit` (`records.ts`):**
  Build through `record-indexes.ts` (#2064), for plain records and composite
  ones alike: `buildRecordIndexes` runs an index's one task (`indexBuildTask`,
  which a load's Stage 2 runs too) per-source over `sources.get(s)` in
  parallel, and merges a composite's summed indexes
  (`indexObj.form.type === 'summary'`, including `<name>_span` and
  `<name>_rows`) with `mergeSummaryManifests`. A deploy and a rollback rebuild
  the indexes `owedIndexes` names: those a state does not hold under the
  declared index, for each declared source, and merged where it is kept merged.
- **`recordCompact` (`records.ts`):** Clears `$load.<source>.commit` slots when
  cutting commit chains (`parent: none`) so no dangling commit hashes remain.
- **`export.ts`:** Exports initial composite state as a full
  `$composite_record` envelope (never a bare flat manifest).

---

## 5. Dataflow Architecture (Strictly Forward-Only + Coordinated `alignBarrier` + Cloud/Rack/Sync)

### 5.1 Strictly Forward-Only Reactive Semantics
1. **Every finished result lands (with monotonicity guard):**
   - `stepTaskCompleted` accepts **`outputVV` (`launchVV`) explicitly** (never
     recomputing from live `state.versionVectors`).
   - **No workspace regression:** Write task output to the workspace ref only
     if `outputVV` is not strictly older than the workspace ref's current VV on
     any root; otherwise keep pinned outputs inside `state.pinnedOutputs` for
     the aligned consumer.
   - **Stale dependent invalidation:** Whenever `stepTaskCompleted` updates
     `state.versionVectors.get(task.output)`, invalidate any `completed`
     dependent whose recorded `outputVV` disagrees with the new upstream VV
     back to `pending` (keeping counters crisp:
     `executed + cached === count(status === 'completed')`).
2. **Strictly forward-only diamond resolution (zero backwards compute):**
   - Suppose `report` reads `forecast` (at `orders@c2`) and `costs` (at
     `orders@c1`):
     - **Forward cache check only:** Check if `costs@c2` is already a valid
       latest `success` in execution cache (`executionGetLatest` /
       `probeExecutionCache` semantics — never `executionGetOutput`). If
       cached, advance `costs` immediately to `c2` (landing `costs@c2` in
       workspace, zero compute) and run `report` on `c2`. Never execute
       `report` backwards on superseded `c1` while `costs` is advancing toward
       `c2`.
     - **Wait forward:** Otherwise `report` enters `deferred` until `costs@c2`
       lands.
3. **Coordinated Monotonic `alignBarrier` (Provable Liveness Under Non-Stop Edits):**
   - When any diamond hits its 2nd consecutive deferral, the pure step machine
     creates/extends one coordinated monotonic
     **`alignBarrier: Dict<rootPath, { vvHash: String, contentHash: String }>`**
     covering all root inputs in the transitive ancestor cone of every stuck
     diamond:
     - If an overlapping or multi-root diamond triggers while a barrier is
       active, it joins the existing barrier monotonically (reusing
       already-pinned roots, adding newly-conflicting roots — zero conflicting
       pins, zero multi-root ping-pong).
     - **Works identically for both records and plain inputs:** `contentHash`
       is snapshotted directly when the barrier is created (no
       `readBoundedCommit` needed), and `gc-roots.ts` adds `runStateRoots`
       scanning `alignBarrier` + `pinnedOutputs` of active `running` states so
       neither `recordCompact` nor retention-window `repoGcStep` can sweep a
       pinned hash.
     - **Never runs fed loads backwards:** Fed load nodes always run
       forward-only on latest feed; `reconcile(orders, erp_book)` pins
       `erp_book` only to `orders`'s already-committed
       `$load.erp.feed['.inputs.erp_book']` (forward-consistent with `orders`).
     - Clears once all barred diamonds complete.
4. **Fed External Sources in Dataflow:**
   - Load node (`DataflowLoadType` on `DataflowGraphTaskType.load`) depends on
     the feed's producer; no task depends on a load node.
   - **Exclude `task.load.type === 'some'` from `outputToTask`,
     `taskOutputPathsSet`, `producerOf`, `predictionRefs.made`, and
     `restoreCachedOutputs.made`** across all 5 sites so `.records.orders`
     stays a root input and multiple fed loads on one record never collide.
   - **`--filter` closure:** `dataflowGetDependencyClosure` includes fed load
     nodes for any composite record read by a task in the closure when that
     load's upstream feed is also in the closure (so `--filter reconcile` runs
     `orders.erp` instead of waiting forever).
   - **Per-`(record, source)` feed provenance & content-identical no-op:**
     Track feed provenance per `(record, source)` (checking consistency only on
     roots shared with the task's other inputs). When a fed load's feed VV
     moves but produces the exact same `deliveryHash` (no-op), advance the
     source's effective feed VV in `DataflowExecutionState` (and lightweight
     slot update) so `reconcile` never deadlocks.
   - **Feed input `$userSet` retention:** Set `$userSet` on user writes
     (`e3 set` / HTTP PUT) and file-source adoption, strip in
     `workspaceExport` (keep in `workspaceBundle`), and check type equality
     (`isTypeValueStructurallyEqual`) **before** feed-input retention in
     `planInputDeployments`.
   - **Launch-loop atomicity:** Snapshot `(inputHashes, inputVVs)` atomically
     from the same ref read inside `execution.mutex`, and serialize all `state`
     mutations (including `deferred`) inside `execution.mutex`.

### 5.2 Race-Free Durable `wake`, 4-Level Lock Hierarchy, Load Logs & Cloud/Rack/Sync

1. **Durable Workspace `wake` & Atomic Handed-Start (`ExecutionStateStore`):**
   - `StateWriteOutcome` gains distinct **`'wake_changed'`** (never overloading
     `'refused'` = superseded). Finalize builds candidate state on a clone
     (mutating live `state` only on `'applied'`).
   - **Cloud DynamoDB scaling:** Store `wakeGen` on a dedicated `< 100`-byte
     item `(PK=repo#ws, SK=WAKE)` (1 WCU/edit instead of 100 WCU/edit on the
     100 KiB state item), using `TransactWriteItems`
     (`ConditionCheck(WAKE == expectedWake)` + `Update(EXEC_STATE)`) only on
     finalize.
   - **Cross-process local safety:** `FileStateStore` guards `wake` +
     `update({ expectedWake })` with cross-process lock `${ws}~state` (not
     in-process `withKeyedLock`).
   - **Atomic Wake-Then-Inspect Handed-Start Protocol:**
     1. On `#dataflow` contention, `POST /dataflow` calls `wake(repo, ws)`
        **first**.
     2. Reads `latest = readLatestSummary(repo, ws)` (including `filter`)
        **after** `wake()` returns.
     3. Returns `handed { since: latest.lastSeq }` only if
        `latest.status === 'running' && !latest.cancelRequested && latest.failed === 0n && latest.filter.type === 'none'`.
     4. Otherwise returns `workspace_locked` with `Retry-After` so the client
        starts a fresh run once `#dataflow` releases.
   - **Crash-before-wake protection:** Orchestrator reads `wakeGen` before
     running one final `stepDetectInputChanges` scan right before finalize,
     passing that `expectedWake` to `update(clonedFinal, { expectedWake })`.
   - **Step Functions idempotency & fencing:** Treat
     `stored.id === runId && stored.status === targetStatus` on retry as
     idempotent success; verify `#dataflow` lease / fencing token before
     `stepApplyTreeUpdate` / load commits.
2. **Strict 4-Level Global Lock Hierarchy:**
   - **Canonical order across all of `e3-core`:**
     1. `TASKS_LOCK` (repo-level)
     2. Workspace locks in **canonical `compareFor(StringType)` sorted order**
        (both `workspaceCopy` and `withRepositoryHeld`)
     3. `${workspace}#dataflow` (released strictly after `sharedLock` and
        terminal state write, preserving `endedRunHolds`)
     4. Per-dataset ref locks (`${ws}~data~${path}`) & state lock (`${ws}~state`)
   - Refactor all 6 existing L2→L1 callers (`workspaceDeploy`, `workspaceCopy`,
     `withDatasetWriteLock`, `withSharedWorkspaceLock` sequential instead of
     `Promise.allSettled`, external-lock `workspaceExport`, unsorted
     `withRepositoryHeld`) to acquire `TASKS_LOCK` strictly first.
   - `LocalOrchestrator` acquires `TASKS_LOCK (shared)` [L1] → `ws (shared)`
     [L2] → `ws#dataflow (excl)` [L3] once at start and passes held-lock tokens
     into `stepApplyTreeUpdate` & load commits so active runs never re-acquire
     `ws (shared)` or `TASKS_LOCK (shared)` mid-run.
   - Fix `LocalOrchestrator.completeTask` on yield
     (`if (execution.yielded || execution.aborted) return;`) and never release
     `sharedLock`/`#dataflow` while tasks remain unfenced.
   - Add `AbortSignal` to `LockService.acquire` (throwing
     `signal.reason ?? AbortError`, preserving `null` strictly for contention,
     cleaning up waiter/intent immediately; Web Locks passes `signal` only when
     `wait: true`).
   - `workspaceCopy`: never hold `TASKS_LOCK` + `min(ws)` across a 30s wait on
     `max(ws)` (release & retry on contention); require `from#dataflow` idle
     for snapshot consistency (or explicit opt-in). `workspaceExport` stays
     shared/non-preempting. `workspaceDeploy` stops scheduling new tasks and
     drains/aborts cleanly only when configured.
3. **Workspace-Scoped Load Logs (Never Mutates Record Ref):**
   - Never write `$load.<source>.lastAttempt` onto the record `DatasetRef`.
   - Record `{ taskHash, inputsHash, executionId }` on failure inside
     `DataflowExecutionState.tasks.get('<record>.<source>').execution` +
     `DataflowRun.taskExecutions` (fed loads) and `RecordLoadStore` (manual
     loads).
   - `executionFindCurrent` / `workspaceFindTask` uses `lastIndexOf('.')` +
     `storageMemoKey` and resolves the workspace's latest execution (max UUIDv7
     across `DataflowExecutionState` / `DataflowRun` / `RecordLoadStore`),
     providing the exact `(taskHash, inputsHash, executionId)` tuple for
     `storage.logs.read` — works on unassigned records, zero CAS interference
     with `own`, zero cross-workspace leakage.
4. **`e3-sync`, `e3-rack` & `deploy-keeps-outputs` Hardening:**
   - **Strict `$` vs `.` namespace separation:** `checkVersionConsistency` &
     `mergeVersionVectors` (`dataset-refs.ts`) ignore `$`-prefixed slots (only
     `.` keypaths participate; `$load.<source>.feed` is decoded into real `.`
     keypaths first). `sync/replica.ts` runs `checkHash` only on `.` keypaths
     and validates `$` slots against an explicit allowlist.
   - **`e3-rack`:**
     - `rackRunSelection` excludes load nodes and every task downstream of any
       composite record whose fed load is `unanswered` in `dataflowPredict`;
       acquire shared workspace lock across `rackRunSelection + syncDescribe`
       so continuous edits do not silently drop rack grants.
     - `createRackRunBody` (`run-body.ts`) on `'unknown'`: mint `freshIds`;
       call `local(freshIds)` (`planHere` → routes all units via `inner`) when
       `isSplitTask(request.task) || inner === undefined`, and call
       `inner({ ...request, ids: freshIds }, local)` only for non-split tasks.
     - Wire `handedBack`, `takesWhole`, `SplitScope`, and `e3.forEach`
       `unitRuns` into load nodes.
   - **`restoreCachedOutputs`:** Run `checkVersionConsistency` before restoring
     any task output; skip load nodes.

---

## 6. UI Builders, Search Records & TUI (`e3-ui`, `e3-ui-components`, `e3-ui-cli`)

Built fresh on post-`#1707` / post-`e3-rack` `main` (L0 `#1696` and Ruling 51
`#1709` already landed):

1. **`Record.bind`, `RecordRuntime` & `deriveUiAccess`:**
   - `record_bind` carries `sources: Array<{ name: String, external: Boolean }>`
     (`binding.sources` + `deriveUiAccess(ir).records[].sources` validated with
     `isValueOf`, merging/refusing conflicting bindings across `Record.bind`
     and `Data.bindPaged`).
   - **Stable handle identity (zero React perf regression):** Key
     `RecordRuntime.handleCache` by
     `(name, sourcesKey, canonicalTypeHash(handleType))` with frozen `binding`
     & `binding.sources`.
   - **Eager signature refresh on redeploy:** Refresh
     `RecordRuntime.signatureCache` whenever the workspace deployment version
     changes, validating `binding.sources` against deployed
     `RecordSignature.sources` eagerly (locking newly-external sources /
     surfacing a reload banner before users draft edits).
   - Emit composite refusal IR only when `sources` has $\ge 1$ `external: true`
     source.
2. **Primary Key = `Variant` Full Builder & Search Support:**
   - **`keyField` & `checkMadeKeys`:** Widen `checkRecordKeyField` and
     key-field writers (`bind/record.ts`, `schedule/session.ts`,
     `sheet/record.ts`, `record-kind.ts`) for composites with a resolved
     solution source `s`: accept `keyField` matching either full `K` or inner
     `K_s` (unwrapping `variant(s, inner) -> inner` on write for `own` rows).
     `caseKeys` auto-synthesizes `newKey` when `K_s` is `String`/`Integer` so
     editable kinds over composites work out of the box.
   - **Search Records on `Variant` primary keys:** Extend `parseKeyInput`,
     `splitRange` (resolving `.case(...)..` / `...` delimiter collision),
     `keyQueryRange`, `record-slice.ts:keySearch`, `keySignature`, and server
     `key-search.ts` to support case-scoped prefix/struct queries
     (`erp:ORD-` / `.erp("ORD-"`) and bare-text fan-out across `String`-keyed
     cases returning `Range[]`.
3. **Fail-Closed Unified Per-Row / Per-Event Lock (`locked: Option<String>` across all 8 builders):**
   - One shared `externalSourceOf(key)` check evaluated strictly **before** any
     user `try/catch` (fixing fail-open `.catch(() => {})` in `events.ts` and
     `editing.ts`).
   - **`<Sheet>` & `<Record>`:** Thread `row.locked: Option<String>` across all
     6 write paths (`writableAt`, `deleteRows`, `writeCells` blocking even
     `force: true`, `use-drops.ts`, `sheet/optimise.ts` blocking both
     `was.locked` and external-key `insert`, off-page `RecordTicks` /
     `SheetEntryHold.wire.locked` in `executeRemoval`, and select-all for
     delete; `data-locked` attribute).
   - **`Plan`, `Calendar`, `Roster`, `Allocation`, `Flowchart`, `Schematic`:**
     Add `locked: OptionType(StringType)` to `ScheduleItemType` (inherited by
     Calendar/Roster/Allocation/Plan), `ScheduleKindType.locked`, `Plan*Type`,
     and Flowchart/Schematic per-row wires. Block both `was?.locked` and
     `now?.locked` in all optimisers (closing the external-key `insert` bypass).
   - **`RecordDrafts` & `@elaraai/e3/browser`:** Export composite
     `builtIndex`/`indexMaintenance` from `@elaraai/e3/browser`, and reconcile
     `own` drafts silently when background `erp` syncs bump the composite
     revision (via `equalFor(rowType)(held, entry.before)`).
4. **TUI (`e3-ui-cli`):**
   - Re-split `main`'s `dashboard.ts` cleanly on top of `e3-rack` live
     placement (`RackPlacementTask`, `rackLine`, `currentPlaces`), unifying
     loads with `StepPhase` + rack placement, and fixing `recordDescribe`
     refresh on ref-slot change, `/task <record>.<source>` opening `'stdout'`,
     `dataflowGraph` error isolation, distinct-step `runProgress`, settling
     guard, `catalogue.ts` autocomplete, and `equalFor(StringType)`.

---

## 7. Wire Migration, Upgrade Chaining & `e3-cloud` Cutover Plan

Every wire change follows `docs/conventions/WIRE_MIGRATION.md` with explicit
blue/green GC safety:

| PR | Wire / Object Change | Kind | Migration / Rollout Gate |
|---|---|---|---|
| **PR 2** | `DataflowExecutionStateType` (`alignBarrier`, `pinnedOutputs`) + `ExecutionStateStore.wake`/`readWake`/`'wake_changed'` | **Stored state** + Seam | **Upgrade #9 (`dataflow-align-barrier`)** chained from v1.0.122; dedicated `< 100`-byte DynamoDB `WAKE` item. |
| **PR 2** | `POST /dataflow` → `DataflowStartResultType` | **API wire** | Lockstep API server + client/UI deploy. |
| **PR 3** | `$composite_record` envelope + `RecordObjectType.sources` + `TaskInputType.source` + `FunctionInputType.source` + `TaskSplitType.cut_case` + `RecordSignatureType.sources` | **New stored kind** + **Package-borne** + **API wire** | **Upgrade #10 (`composite-records-gate`)** — gates old v1.0.122 API & GC workers via `repositoryOpen` refusal so old GC can never sweep `$composite_record` or widened untagged `RecordObjectType`. **`e3-cloud` cutover rule:** drain old API/SFN/GC workers before applying Upgrade #10. `TaskPartitionType` & `InputReadType` stay **unchanged**. |
| **PR 4** | `DataflowGraphTaskType.load` (`DataflowLoadType`) + snapshotted `loadFeeds` | **Stored state** | **Upgrade #11 (`dataflow-graph-loads`)** chained strictly from Upgrade #9's frozen output type; upgrades **both `state.graph: some(...)` and S3 `state.graphHash: some(hash)`**. |
| **PR 5** | `record_bind` 2-arg + `RecordBindingType.sources` + `UiAccessType.records[].sources` + `locked: Option<String>` across UI payloads | **Package-borne** | Re-export UI packages; `RecordRuntime.validate()` + eager redeploy refresh catches stale UIs. |
| **PR 6** | `RecordLoadStore` durable FIFO queue + `RepoStore.gcScanLoadRoots` + `ObjectUploadStore` + `recordLoad` routes (`LoadAccess`, `sendRouteError`, `actorRefusal`, `0n <= size <= MAX_LOAD_BYTES`, `checkName`/`checkHash`, `touchReachable`, `withRunningWork`) | **Seam** + **API wire** | Contract suites (`recordLoadStoreTests`, `objectUploadStoreTests`) + `e3-api-tests` + `json-sites.spec.ts` clean. |

---

## 8. Reusable 4-Layer Formal Verification & Consistency Assurance (PR 1 First)

Built as a permanent, zero-JVM verification platform for **all of `e3`** using
`@elaraai/east/internal`:

1. **Layer 1 — Exhaustive Safety + Liveness Model Checker (`e3-core/src/verify/model-check.ts`):**
   - Runs directly on the real production pure state-transition modules
     (`record-commit-machine.ts`, `dataflow-machine.ts`, `lock-queue-machine.ts`).
   - **BFS safety + Tarjan SCC fair-cycle liveness detection** (proving both
     safety and absence of starvation/livelock cycles under weak fairness).
   - Fast canonical tuple / FNV-1a-128 state hashing (BEAST2 used only for
     counterexample trace serialization); **fails CI immediately if state cap
     is ever hit** (no silent truncation).
   - Mandatory non-atomic yield points: `writeSegments` / `touchReachable` /
     `writeIf` / `wake`; GC `mark` / `decide` / `delete`; ABA `$rollback`;
     $\ge 2$ external + 1 `own` source; cross-subsystem lock sequences across
     `deploy`, `copy`, `gc`, `upgrade`, `dataflow`, `mutate`, and `load`.
2. **Layer 2 — Deterministic Simulation Testing (`e3-core/src/verify/sim-cluster.ts`):**
   - Seeded (`randomStream(seed)`) `FaultInjectingStorage` + `SimulatedRunner`
     + `SimulatedClock`:
     - **Step Functions Amnesia Mode:** wipes all in-process
       state/caches/orchestrators between every step invocation.
     - **Multi-Instance API Mode:** 2–4 independent servers sharing one
       simulated S3+DynamoDB backend.
     - **Ambiguous-Write Faults:** commit succeeds on storage while returning
       timeout to client (verifies true idempotency).
     - **Hard Cloud Payload Assertions:** fails any simulated DynamoDB item
       `> 400 KiB` or Step Functions state `> 256 KiB`.
   - Plus a real-`east-c` + real-`LocalStorage` kill-9 crash test tier in
     `e3-api-tests`.
3. **Layer 3 — Multi-Segment Differential Oracle (`e3-core/src/verify/record-oracle.ts`):**
   - Powered by `@elaraai/east/internal` (`randomStream`, `seedFuzz`,
     `randomType`, `randomValueFor`, `diffFor`, `applyFor`, `compareFor`,
     `equalFor`, `SortedMap`, `SortedSet`).
   - **Valid schema generator + negative refusal suite** (asserting
     `Function`/`AsyncFunction`/`Ref`/`Recursive(Function)`/mutable keys are
     refused).
   - **Multi-segment scale tier:** 300–1,200 rows per source (crossing BEAST2
     v5's `256`-row CDC cut → 3–8 segments/source) and wide-row fixtures
     (`> 64 KiB` in `< 10` rows) testing `VirtualCompositeIndex` across segment
     seams.
   - **Adversarial value mixer:** `MAX_INTEGER`/`MIN_INTEGER` (summary overflow
     & zero-count deletion), `NaN`/`±Infinity`/`-0.0`,
     `\u0000`/`\u{10FFFF}`/`..`/`"`, pre-1970 & `LAST_INSTANT` `DateTime`s,
     colliding `ik` values across sources.
4. **Layer 4 — Commit-Door Assertions & 3-Tier Streaming `e3 verify`:**
   - Always-on `< 0.1 ms` commit-door assertions (fences, source-tag purity,
     header/rule, `assertRecordIndexesMatch`, `actorRefusal`,
     `readBoundedCommit`).
   - **`e3 verify` (O(1) RAM, safe on 10M-row production records):**
     - `--structural` (default, 0 segment downloads): manifests,
       `level === 0n`, `rule`, shared `header`,
       `primary.entries === concat(sources[*].entries)`, fences, index objects,
       bounded commit chain (`--history-limit`).
     - `--segments` (1 segment in RAM at a time): row sort order, row-0 fence
       match, every row's source tag, exact `count`.
     - `--equivalence` (~32 MiB RAM): streams primary 1 segment at a time
       accumulating an order-independent 256-bit modular-sum multiset hash
       (`Σ SHA-256(encode(ik, k, P)) mod 2^256` — detects duplicates unlike
       XOR), compares against 1 streaming pass over `indexes[idx].sources[s]`,
       and stream-verifies $S$-way merge of source summaries against `merged`.

---

## 9. Phased Delivery Plan (Direct Clean PRs on `origin/main`)

| PR | Scope | Verification Gate |
|---|---|---|
| **Design PR** | `libs/e3/design/e3-records-composite.md` (this document); supersedes `#1468` and `#1663`–`#1690` | Adversarial review complete (23 Critical, 16 High, 10 Medium resolved) |
| **PR 1** | Reusable 4-Layer Verification Harness (`model-check.ts` BFS+Tarjan SCC, `sim-cluster.ts` DST w/ SFN amnesia + ambiguous writes + 400 KiB cap, multi-segment `record-oracle.ts`) running over existing `e3` plain records, mutations, indexes & dataflow | 1,000+ fuzzed multi-segment oracle ops + DST seeds passing in `make test` |
| **PR 2** | Global 4-Level Lock Hierarchy (fixing all 6 `ca4576c5d` inversions) + `AbortSignal` on `LockService.acquire` + Forward-Only Dataflow + Coordinated `alignBarrier` + Durable `wake` (`WAKE` item + `'wake_changed'` + atomic wake-then-inspect) + Upgrade #9 (`dataflow-align-barrier`) + `e3-rack` `run-body.ts` fix + `bin/e3.mjs` | Model checker (Lock + Dataflow safety & Tarjan SCC liveness) + DST SFN Amnesia & Multi-Instance |
| **PR 3** | Composite Records Core: `e3.recordComposite` SDK (`MAX_COMPOSITE_SOURCES = 16`, `checkPureDataType`, lazy `current`), `$composite_record`, primary splice + `pieces.ts` seam canonicality + `cut_case`, per-source entry indexes + batched `VirtualCompositeIndex`, materialized summary `merged` + segment-diff commit, `applyCompositeDelta` + `patchDelta`/`dictPatchOps`, definition-time `e3.index` expansion, lifecycle (`migrate`/`deploy`/`reindex`/`rollback`/`compact`/`walkPackageObjects`), `e3-sync` `$`-slot allowlist, Upgrade #10 (`composite-records-gate`), 3-tier `e3 verify` | Model checker (Commit/GC) + Multi-Segment Differential Oracle over all 12 index kinds + DST GC/CAS chaos |
| **PR 4** | Fed Task-Output Sources in Dataflow: 3-stage `TaskRunner` pipeline, load nodes, Upgrade #11 (`dataflow-graph-loads` incl. `state.graphHash`), `$userSet` feed retention, `dataflowPredict`/`restoreCachedOutputs`/`e3-sync`/`e3-rack` integration, workspace-scoped load logs (via `DataflowExecutionState`/`DataflowRun`, zero record-ref mutation) | Model checker + DST SFN + `e3-rack` & `e3-api-tests` |
| **PR 5A & 5B** | `e3-ui` `Record.bind` sources (stable handle cache + eager redeploy refresh + `deriveUiAccess`), `keyField`/`checkMadeKeys`/`caseKeys` + Search Records `Variant` support, fail-closed unified `locked: Option<String>` across all 8 builders (`<Sheet>`, `<Record>`, `Plan`, `Calendar`, `Roster`, `Allocation`, `Flowchart`, `Schematic`), `RecordDrafts` + `@elaraai/e3/browser`; `e3-ui-cli` TUI built cleanly on `e3-rack` `dashboard.ts` | Playwright responsive/DOM specs (incl. mid-draft `erp` sync) + TUI frame specs |
| **PR 6** | Manual `e3 load` CLI/API, durable per-source FIFO `RecordLoadStore` queue + `gcScanLoadRoots`, `ObjectUploadStore`, hardened routes (`LoadAccess`, `sendRouteError`, `actorRefusal`, bounds, `touchReachable`, `withRunningWork`), `e3 dataset get -o`, real-`east-c` kill-9 + Ruling 55 chaos suite, skills/docs/index + `e3-cloud` companion contract | Model checker (FIFO queue) + full `e3-api-tests` chaos suite across local/`e3-web`/`e3-cloud` |
