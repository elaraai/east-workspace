# Composite records — `e3.recordComposite`

Multi-source audited state where external systems and solution mutations share one
record without overwriting each other. Part of the `e3` skill.

## Contents

- Sources — `source.loadDiff`, `source.load`, `source.mutations`
- Reading a composite record (full record, indexes, UI)
- Fed sources (dataflow) vs manual sources (`e3 load` and HTTP FIFO queue)
- How long a row may be, and a longer one stored before
- Rolling back — `$rollback`
- Integrity verification — `e3 verify`
- Migrations and schema evolution

## Sources — `source.loadDiff`, `source.load`, `source.mutations`

`e3.recordComposite(name, rowType, spec)` declares a record whose state is
`Dict<Variant<{ [sourceName]: KeyType }>, RowType>`: every row's key carries the
source tag that owns it. Each source's primary segments and secondary index
segments are stored independently in a `$composite_record` envelope, so loading
an external source touches only that source's segments and leaves every other
source — and every user mutation — untouched.

| Builder | Owner | Delivery / writes | Use it when |
|---|---|---|---|
| `source.loadDiff(keyType, delivery, fn, options?)` | External (replace) | `delivery` is an `EastType` (manual) or a `DatasetDef` / `TaskDef` (fed). Body `($, delivery, emit)` calls `emit(k, row)`. | A system of record delivers snapshots; rows omitted from the next delivery are removed automatically by diffing against the source's prior state. |
| `source.load(keyType, delivery, fn, options?)` | External (patch) | Same `delivery`. Body `($, delivery, current, emit)` reads existing source rows lazily via `current` and calls `emit.set(k, row)` / `emit.delete(k)`. | Incremental or delta feeds where omitted keys stay as they were. |
| `source.mutations(keyType)` | Solution | Written only by the record's `mutations` (`reduce`, `edit`, `patch`). | User edits, manual overrides, or application-owned records coexisting beside external feeds. |

`options` on `source.loadDiff` and `source.load` takes `{ runner?, partition? }`:
- `runner`: defaults to `east-c` with no platforms, matching ordinary record indexes and mutations. Load bodies are **pure, synchronous East** — no async bodies and no platform calls — because loads are content-cached and may re-run on compare-and-swap retries.
- `partition: { by?: string[] }`: splits a large collection delivery into bounded-memory byte-range pieces (for `source.load`, requires a keyed `Set` or `Dict` delivery co-partitioned with the source's existing rows). A partitioned `source.load` body sees one piece's rows of `current`, so it writes, deletes and looks up only keys in that piece's range; a key outside it fails the load, naming the key.

```typescript
import { ArrayType, DateTimeType, IntegerType, OptionType, StringType, StructType, some, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';

const DeliveryRow = StructType({ id: StringType, qty: IntegerType, group: StringType });
const DeliveryArray = ArrayType(DeliveryRow);
const OrderRow = StructType({
  qty: IntegerType,
  group: StringType,
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
});

const erpFeed = e3.input('erp_feed', DeliveryArray, variant('value', []));

const orders = e3.recordComposite('orders', OrderRow, {
  sources: (source) => ({
    // Fed source: refreshed automatically when `erp_feed` changes during `e3 dataflow run`
    erp: source.loadDiff(StringType, erpFeed, ($, rows, emit) => {
      $.for(rows, ($, row) => {
        $(emit(row.id, { qty: row.qty, group: row.group, start: some(new Date('2026-06-01T00:00:00Z')), end: some(new Date('2026-06-01T08:00:00Z')) }));
      });
    }),
    // Manual source: delivered via `e3 load` or the HTTP load queue API
    wms: source.load(StringType, DeliveryArray, ($, rows, current, emit) => {
      $.for(rows, ($, row) => {
        const prev = $.let(0n);
        $.match(current.get(row.id), {
          some: ($, existing) => { $.assign(prev, existing.qty); },
          none: () => {},
        });
        $(emit.set(row.id, { qty: prev.add(row.qty), group: row.group, start: some(new Date('2026-06-01T00:00:00Z')), end: some(new Date('2026-06-01T08:00:00Z')) }));
      });
    }),
    // Solution source: editable via mutations and UI Saves
    own: source.mutations(StringType),
  }),
  initial: {
    own: new Map([['init-1', { qty: 1n, group: 'base', start: some(new Date('2026-06-01T00:00:00Z')), end: some(new Date('2026-06-01T08:00:00Z')) }]]),
  },
  indexes: (index) => ({
    by_group: index.on(['group']),
    totals_by_group: index.totals({ on: ['group'], from: 'start', to: 'end', tile: 'week' }),
  }),
  mutations: (m) => ({ patch: m.patch() }),
});
```

### Rules enforced at build and commit time

- Every external source key is **read-only to mutations**: a `patch`, `edit`, or `reduce` mutation that attempts to insert, update, or delete an external source key is refused as `invalid` (and fails closed in `recordLayDraft` as well).
- `m.edit(...)` requires at least one `source.mutations(...)` source (refused at definition time otherwise); `m.patch()` and `m.reduce(...)` targeting an external source key are refused at commit time.
- Source names must match `^[A-Za-z_][A-Za-z0-9_]*$` (at most 16 sources per composite record).
- Turning a `source.mutations` source that holds rows into a load is refused at deploy, since a delivery would write over them. A load turned into a `source.mutations` source keeps its rows.
- `initial` maps each `source.mutations` name to its initial rows (a `Map`, `SortedMap`, or zero-argument thunk `() => ...`); external sources start empty and are populated by their first load.

## Reading a composite record

A composite record reads like any `Dict<Variant<...>, Row>` record:

- **Whole record:** pass `orders` to `e3.task`, `e3.streamTask`, `e3.partition(orders)`, or `e3.function` — its type is `Dict<Variant<...>, OrderRow>`, where each key's tag identifies its owning source (`$.match(key, { erp: ..., wms: ..., own: ... })`).
- **Indexes:** every index builder (`index.on`, `key`, `keys`, `interval`, `area`, `flatSeries`, `summary`, `totals`, `nestedSeries`, `entries`) works on composite records, and `e3.index(orders.indexes.<name>)` reads across all sources transparently (in `e3.task`, pass it via the `{ inputs: [...] }` spec overload). Entry indexes maintain one manifest per source and merge lazily on read (`VirtualIndex`); summary and totals indexes maintain per-source summaries and a merged summary updated incrementally on commit.
- **UI:** `Record.bind(orders)` automatically locks external-source rows in planning builders (`Plan`, `Sheet`, `Record`, `Calendar`, `Roster`, `Allocation`, `Flowchart`, `Schematic`) rendered under `<E3Provider>` while keeping solution-source rows editable, and the `e3-ui` TUI (`3 Sources` tab) displays per-source status, feeds, and manual loads.

## Fed sources vs manual sources

### Fed sources (dataflow)

When `delivery` is an `e3.input(...)` or a `task.output`, the source is a **fed source**:
- `e3 dataflow run` schedules a synthetic load node `<record>.<source>` automatically whenever its feed changes.
- Downstream tasks reading the record (or that source) wait until the load node settles through the dataflow alignment barrier.
- **Each delivery is given to a source once.** A `source.load` that adds to `current` never adds the same delivery twice, whatever run asks: a repeat answers `noop`. Pass `--force` to give a `source.loadDiff` its last delivery again; a `source.load` is never given one again.
- **Changed load code:** a fed `source.loadDiff` is given its last delivery again on the next run. A `source.load` takes its new code with its next delivery. `e3 workspace deploy` says which.
- A delivery that produces an empty diff commits no new record version (`noop`) while recording the feed version vector so subsequent runs do not re-run.
- Manual `e3 load` / HTTP loads against a fed source are refused — update its feed input and run the dataflow instead.

### Manual sources (`e3 load` and FIFO queue)

When `delivery` is an `EastType`, the source is a **manual source** loaded on demand without a dataflow run:
- Each manual source has a durable, per-source **strict FIFO queue** (`RecordLoadStore`). Loads for the same `<record>.<source>` execute strictly in submission order (`queued → running → committed | noop | invalid | failed | conflict | cancelled | lost`), while sibling sources and solution mutations run concurrently.
- Each delivery is validated against `deliveryType`, capped at `MAX_LOAD_BYTES` (10 GiB), content-addressed by SHA-256 (deduplicating identical deliveries before upload), and pinned from GC while queued or kept.
- `e3 load` streams `.beast2` deliveries with `--from-file` (O(1) RAM), parses East text, a `.east` file's or stdin's (`-`), using the source's `deliveryType`, or references an existing workspace dataset (`@<dataset>`) or stored hash (`--hash <sha256>`).
- Pass `--no-wait` (remote repositories) to enqueue and return the load job ID immediately; `--force` bypasses the transform execution cache; `-j` / `--memory` tune local load runners; `-v` emits runner profiling to the workspace-scoped load log readable via `e3 task logs <repo> <ws>.<record>.<source>`.

```bash
# Stream a large .beast2 delivery (O(1) RAM) into a manual source
e3 load ./repo orders.wms -w main --from-file ./wms-delta.beast2

# Parse East text against the source's declared deliveryType
e3 load ./repo orders.wms -w main ./wms-delta.east

# Load from an existing workspace dataset or stored object hash
e3 load ./repo orders.wms -w main @.inputs.staging_wms
e3 load ./repo orders.wms -w main --hash <sha256> --no-wait

# Inspect load logs and download the composite record in O(1) RAM
e3 task logs ./repo main.orders.wms
e3 dataset get ./repo main.orders -o ./orders.beast2
```

## How long a row may be, and a longer one stored before

A row is at most 64 MiB (67,108,864 bytes) before compression, its key, which holds the source's name, and its value together. A load or a Save that makes a longer one fails, naming it by its key (`beast2: the element at key .erp "k" holds … bytes, more than the 67108864 one may`), and the record stays as it was. In a delivery given with `e3 load --from-file`, a longer row is refused by its key where its segment is at most 72 MiB. A longer segment is refused before it is read: the message gives its place, and no key. What a load or a Save changes is not held to that: replacing one text of 40 MiB by another commits.

An earlier release stored longer rows. Such a row stays where it is, can be read whole, and a load or a Save beside it commits. What gives it out again as a row is refused, naming it:

- a `source.load` that writes its source anew — one delivered more than 4,096 rows, and more than a quarter of the rows its source holds — though its delivery does not hold the row: every such load, until the row is gone;
- a `source.loadDiff` whose delivery still holds it;
- a Save that changes another field of it, and a migration that gives it back;
- the build of an index that carries its long field ([record-indexes.md](record-indexes.md)).

To make the row short, or to remove it, once:

| The row's source | The way out |
|---|---|
| `source.loadDiff`, `source.load` | a delivery that brings the row short, or takes it away, of any size; or a migration. A `source.load` with `partition` that is cut inside the row's segment is refused, and the migration is left |
| `source.mutations` | a Save by a mutation that is given the key, and the new value if there is one; or a migration. A `patch` says the row as it was, so over a server it is refused where the request comes to more than 64 MiB |

A plain `e3.record` is held to the same, and its way out is that of `source.mutations`. One that is an Array writes itself whole at each Save, so with a longer row in it every Save is refused but one that removes the row or makes it short, and the words name no position.

## Rolling back

A rollback (`recordSystemCommit` with `$rollback`, [from code](from-code.md)) takes back the whole record: people's edits and every source's rows. It stays back: a dataflow run does not load the same deliveries again, and each source moves on with its next delivery. To undo a rollback, roll back to the commit before it.

## Integrity verification — `e3 verify`

`e3 verify <repo> <record> -w <ws>` verifies any record (plain or composite) in bounded streaming memory across three tiers:

| Tier flag | Cost | Checks |
|---|---|---|
| `--structural` (default) | 0 segment downloads | State envelope (`$composite_record`), manifests, primary splice equality across sources, fence bounds, declared index parity, bounded commit chain (`--history-limit`). |
| `--segments` | 1 segment in RAM | Byte lengths, SHA-256 digests, headers, element counts, fence bounds, strict ascending East key order, composite source-tag purity, and summary bounds. |
| `--equivalence` | Bounded streaming RAM | Re-runs each index's compiled `buildIr` one primary segment at a time and verifies 256-bit multiset equivalence (entry indexes) or streaming S-way merge equivalence (summary indexes). |

## Migrations and schema evolution

Composite records support the same `migrations` chain (`migration.rows`, `migration.rekey`, `migration.value`) as ordinary records:
- Adding or removing an external source changes the composite key `VariantType` and requires a migration step or `--schema reset` on deploy.
- Changing a record between plain `e3.record` and `e3.recordComposite` is treated as a schema transition gated by `--schema` policy (`migrate` / `fail` / `reset`).
