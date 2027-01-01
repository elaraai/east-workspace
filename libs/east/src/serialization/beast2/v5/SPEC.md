# Beast2 v5 Specification — segment-terminated record stream

v5 makes bounded-memory encode/decode of large collections a property of the
container itself (issue #416). It removes v4's structural blockers — global
sections in fixed order, the global string table, the whole-value mutable
table, and count-prefixed containers — in favour of a **single-pass, tagged
record stream** with per-segment compression and an optional trailing index
for random access.

## Format v2

The container is unchanged since v5 shipped; what a writer puts in it is not.
**Format v2** is the set of rules under which a stored collection's bytes are
a function of its value alone: the same in every runtime, and whichever
process writes them. Each rule is specified in its own section.

- **Aliasing is scoped per root element** (*Aliasing scope in a
  self-contained collection*), so an element's bytes depend on it alone.
- **Segments are cut by the `/2` rules** (*Segmentation rules*): content-defined
  for every root kind, size-aware and normalized.
- **A value has one encoding.** No encoder option changes where a cut falls,
  and frames compress with the deterministic DEFLATE encoder under the frame
  codec rule (*Value stream — frames*).
- **East order decides Set and Dict content** (*Order*).
- **A manifest** names every object by its SHA-256 and records the collection
  type with canonical recursive ids (*Segment manifests*).
- **Sorted runs** close at fixed caps and merge in input order, a fold whose
  values do not grow folds a key's values as they are added, a **re-cut**
  writes the canonical writer's segments, and a **patch** writes them for a
  stored collection with operations applied by key (*Sorted runs and merges*,
  *Folding as added*, *Re-cutting*, *Patching*).

Readers accept every form ever released: v4 containers, index-less blobs,
segments cut by the earlier rules (*Earlier rules*), aliasing scoped per root
segment, and manifests that record recursive types under any ids.

### The conformance corpus

The corpus is this specification's executable half.
`libs/east/test/beast2_corpus.spec.ts` defines collection values, emission
sequences and merges, and writes each case with its bytes: a value's
whole-value blob, paged blob and manifest; the runs a run sorter closes for a
sequence, and their merge; a merge's output as a blob and as a manifest. A fold
travels as the IR of a `(K, V, V) -> V` function. `make test-export` in
libs/east writes the corpus beside the compliance IR, in `beast2_corpus/`,
where east-c's `test_beast2_corpus` and east-py's
`tests/conformance/test_beast2_corpus.py` write every case again and must match
its bytes. TypeScript and east-c each re-cut every value from pieces
(`test/beast2_corpus.spec.ts`; east-c's `test_beast2_recut`, which also patches
every Set and Dict of the corpus and holds each result to the writer); east-py
reaches both through east-c. A change to a rule changes bytes there, so it
fails in every runtime it has not reached.

### Order

A Set's elements and a Dict's keys ascend in East's total order, the order
every runtime compares in. Key types are immutable, and they order as follows:

- **Boolean**: `false` before `true`.
- **Integer** and **DateTime**: numerically.
- **Float**: numerically, with `-0` before `0`, and NaN after every other
  value (all NaNs are one value).
- **String**: by code point, which is the order of the UTF-8 bytes.
  JavaScript's `<` compares UTF-16 code units, which puts a character above
  U+FFFF before one in U+E000–U+FFFF; a TypeScript implementation compares
  code points instead.
- **Blob**: byte by byte, and a blob before any longer blob it starts.
- **Struct**: field by field, in declaration order.
- **Variant**: by case name, as a string, then by payload.
- **Recursive**: as the type it wraps.

## Blob layout

```
magic[8]               0x89 "East" 0x0D 0x0A 0x05
type_section           well-known (id + hash) or structural (v4 type table)
source_map_section     varint(len) + stacks, filenames inline
value stream           frames carrying the logical value encoding
[index_section]        optional — per-segment offsets and element counts
[footer]               u64-LE index_section_offset + footer_magic[8]
```

The header sections and the index/footer are never compressed. Everything a
sequential reader needs arrives strictly before it is used; the value stream
self-terminates, so pipes and other non-seekable inputs work without the
trailing sections.

## Type section

```
varint(kind)
kind 0 (structural):       the v4 type-table section verbatim:
                           varint(byte_len) varint(root_idx) varint(count) entries…
kind 1 (well-known):       varint(id) u64-LE(content_hash)
kind 2 (well-known + fb):  varint(id) u64-LE(content_hash) + structural section
```

- The **structural** payload reuses the v4 type-table encoding byte-for-byte
  (see `../v4/SPEC.md` — entry grammar, tag bytes, recursion). It stays
  length-prefixed so a decoder-side content-hash skip-cache (issue #417)
  applies to custom types unchanged.
- The table is **canonical**: one type, one section, on every runtime, and
  whether the type was built in code or is an `EastTypeValue` read back off
  the wire (issue #770). The rules — post-order in declaration order, a
  Recursive wrapper indexed before its body, one entry per distinct entry
  bytes, wrappers deduplicated up to their naming — are the v4 type table's
  and are stated there. This is what lets an encoder recognise a well-known
  schema by content, and what makes a blob's content hash a function of its
  value alone.
- The **well-known** forms name a schema by reference so decoders skip
  parsing it. `content_hash` is the FNV-1a 64-bit hash (offset basis
  `0xcbf29ce484222325`, prime `0x100000001b3`) of the schema's structural
  section bytes (including the leading length varint).

### Registry — a constant of the format

Ids are pinned; never renumber.

| id | schema | form |
|---|---|---|
| 1 | `IRType` | kind 1 |
| 2 | `EastTypeValueType` | kind 1 |

**The registry is part of the wire format, not a runtime extension point.**
The id set is fixed in each runtime (`v5/type-section.ts`, `v5/container.c`,
and east-py through the C bridge) and adding an id is a format change that
ships in all three together.

It is deliberately **not** open to downstream packages. If a package could
register an id, the same value would encode to different bytes depending on
which packages a process happened to import — and e3 content-addresses
beast2 bytes, so one logical value would land under two different hashes,
splitting caches and duplicating stored objects. An encode must be a pure
function of `(value, type, options)`, which requires the registry to be
constant. (Both current ids qualify precisely because every runtime has them
by construction, so no import can change the outcome.)

Consequences:

- A custom type — however large or recursive — always uses kind 0. The win is
  available to `IRType` and `EastTypeValueType` only. Large third-party
  schemas (e.g. east-ui's `UIComponentType`) get the per-process
  decoder skip-cache (issue #417) instead, which parses them once per process
  rather than never.
- Encoders recognize a well-known schema **by content** (hash of its
  structural bytes, then a full byte compare), so no encode call site names an
  id, and a hash collision can never mislabel an encode.
- Decoders compare the wire hash against their own schema for that id; a
  mismatch is a hard error naming both hashes (runtime version drift). The
  hash is a drift guard, not a security boundary — a forged hash only makes
  the decoder use its own registered schema, which the type-directed decoder
  bounds-checks like any wrong-type input.

### Kind 2 — decode-only, for forward compatibility

Nothing in this release emits kind 2. Decoders accept it so that a **later**
release can add a well-known id and decoders shipped now degrade gracefully:
an unknown id with a fallback parses the structural bytes exactly as kind 0,
and a known id whose hash disagrees also falls back rather than substituting
a drifted schema. An unknown id **without** a fallback (kind 1) is a hard
error telling the operator to upgrade.

Unlike v4, the type section is **exactly the root type closure**. v4 also
registered types discovered during the value walk (capture types, recursive
wrappers) because value-table entry headers referenced types by index; v5 has
no value table — all nested typing is contextual (from the root type and from
IR carried in-band) — so the question of value-walk-discovered types does not
arise (issue #416 verification item 1).

## Source map section

```
varint(payload_len)
varint(stack_count)                      entry 0 (empty stack) is implicit
repeat stack_count times:
  varint(frame_count)
  repeat: varint(filename_len) utf8  varint(line)  varint(column)
```

Filenames are inline UTF-8 (no string table). A blob has **one map**: the
stacks of this section, then those of each function value's inline delta
(below), in stream order. Stack ids are positions in it, and every function
decoded from the blob resolves its `loc_id` integers against it. The section
carries a map the writer is given — an explicit `sourceMap` option, a root
function value's map, or the header map a stream writer is opened with — and
otherwise nothing, the map then travelling in deltas.

A writer never writes a stack the blob already holds: TypeScript's reader
keeps each stack's content once, east-c's appends every stack it reads, and
the two agree on ids only while no stack repeats.

## Value stream — frames

The value stream is a sequence of **frames**; the concatenation of the
decompressed frame payloads forms the logical value encoding.

```
frame:  varint(codec_id) varint(uncompressed_len) varint(payload_len) payload
```

- Codec ids: `0 = none` (payload_len MUST equal uncompressed_len),
  `1 = deflate` — raw DEFLATE per RFC 1951, the mandatory baseline, `2 = zstd`
  (reserved; readers that meet it fail with a clear message naming the
  codec). Any inflate reads a deflate frame: zlib in C and Python, Node's
  zlib, and in browsers a portable inflate on the sync decode path or
  `DecompressionStream("deflate-raw")` on the async one. Writers do NOT use a
  platform deflate — they use the deterministic encoder below, so compressed
  frames are byte-identical in every runtime.
- The codec is a per-frame writer choice, and a blob may mix compressed and
  uncompressed frames. A writer asked for deflate compresses each frame whose
  logical length is at least 64 bytes and keeps the result when it is
  strictly shorter than the logical bytes; every other frame, and every frame
  of a writer asked for no compression, is codec 0. Stored collections are
  written with deflate.
- A deflate frame MUST inflate to exactly `uncompressed_len` bytes.
  Decoders MUST reject frames declaring more than 1 GiB uncompressed
  (decompression-bomb guard).
- **Unit alignment**: a frame's payload must contain a whole number of
  logical units, where the units are: the root container tag; one root
  segment; the root terminator; or (for non-container roots) the entire
  value. A logical unit never spans frames — decoders inflate one frame at a
  time and never need cross-frame refill. Non-container roots (including
  `Ref` roots) are encoded as exactly one frame. Writers MUST NOT emit
  empty frames.
- Writers targeting paging emit the root tag and the terminator as their own
  frames and exactly one segment per frame, so every indexed frame decodes
  standalone as `varint(n) + n elements`. The root tag frame and the
  terminator frame are then the same four bytes, `00 01 01 00`: a codec-0
  frame whose one payload byte is the NEW tag, or the `varint(0)`
  terminator.

## Deterministic DEFLATE encoder

A general-purpose deflate picks its own match finder and Huffman trees, so the
same input compresses to different valid streams under different libraries.
e3 content-addresses beast2 bytes, so every runtime encodes with this one
algorithm, whose output is a pure function of the input (TypeScript
`v5/deflate.ts`; east-c `v5/deflate.c`, which east-py reaches through the C
bridge):

- **One block**, `BFINAL = 1`, `BTYPE = 01`: the fixed Huffman codes of RFC
  1951 §3.2.6, never dynamic trees. The block ends with symbol 256, and the
  final partial byte is padded with zero bits.
- **Window** 32768 bytes; matches of 3 to 258 bytes.
- **Hash** of the three bytes at position `i`:
  `((b[i] << 10) ^ (b[i+1] << 5) ^ b[i+2]) & 0x7FFF`. The last two positions
  of the input are never hashed.
- **Chains.** `head[h]` holds the most recent position with hash `h`, and
  `prev[i]` the position `head[h]` held before `i` was inserted. Inserting
  position `i` (when `i + 3 ≤ n`) sets `prev[i] = head[h]; head[h] = i`.
- **Greedy matching.** At position `pos`, walk the chain from `head[h]`,
  examining at most 32 candidates and stopping at the first more than 32768
  bytes back. A candidate's length is the common prefix of the input at the
  candidate and at `pos`, capped at `min(258, n − pos)`. A candidate replaces
  the best so far only when it is **strictly** longer, so among equal lengths
  the nearest wins; the walk stops early at a match of the cap.
- **Emit.** A best length of 3 or more is a length/distance pair (RFC 1951
  §3.2.5 codes and extra bits); every position the match covers is inserted,
  and `pos` advances by the length. Otherwise the byte at `pos` is a literal,
  `pos` is inserted, and `pos` advances by one.

What is pinned is the symbol stream; how an implementation reaches it (word-
at-a-time compares, pre-reversed codes, rejecting a candidate by its byte at
the best length) is free, and each runtime's tests hold its fast path to a
bit-at-a-time reference. It compresses less than zlib and that is the price of
determinism. Frames are compressed independently, so a writer may compress
them in parallel.

## Value stream — logical encoding

Type-directed and positional, like v4, with these rules:

| Type | Encoding |
|---|---|
| Null | nothing |
| Boolean | u8 `0`/`1` |
| Integer, DateTime | zigzag varint (DateTime = ms since epoch) |
| Float | f64 little-endian |
| String | `varint(byte_len) + utf8` — **always inline, no dedup table**. Value-string repetition is per-segment compression's job. |
| Blob | `varint(len) + bytes` |
| Vector | `varint(len) + raw element buffer` |
| Matrix | `varint(rows) varint(cols) + raw element buffer` |
| Struct | fields in declaration order |
| Variant | `varint(case_idx)` + payload |
| Recursive | transparent (wrapper unwraps, ref delegates) |
| Array/Set/Dict/Ref | container tag (below) |
| Function/AsyncFunction | source-map delta + IR + captures (below) |

### Mutable containers — NEW/REF and segments

Every mutable container position starts with a tag byte:

```
0x00 NEW    define: register in the definition table, then content
0x01 REF    alias:  varint(delta), delta ≥ 1
```

- Definition indices are assigned at definition **start**, preorder — the
  root container (if any) is definition 0. Cycles decode by
  create-then-fill in a single pass: a REF met while its target is still
  being filled resolves to the (partially filled) object, and fills complete
  by end of stream.
- `REF delta` is **relative**: it names the container defined `delta`
  definitions before the current position (`definitions_so_far - delta`).
  Relative deltas make decoding independent of aliasing scope: a paging
  reader decoding one self-contained segment with a fresh table resolves the
  same deltas a sequential reader resolves with a global table. A delta that
  reaches past the visible definitions is a hard error.
- A REF names a container of **its own type**. One object a writer meets at
  two types, such as one empty list in two fields, is defined at each; east-c
  refuses a REF to a container of another type.
- Content, by kind:
  - Array/Set/Dict: `repeat[ varint(n > 0) + n elements ] varint(0)` —
    **segment-terminated**, no totals. Dict elements are key/value pairs
    (`n` counts pairs). Segment counts are never 0 (the terminator is
    unambiguous; writers skip empty batches).
  - Ref: the single inner value (no segmenting).
- **Set/Dict content is the canonical value, split at segment boundaries.**
  East Set/Dict values are total-order-canonical in every runtime, and the
  wire holds exactly that value: elements (Set) / keys (Dict) MUST be
  strictly ascending in East total order (*Order*) within each segment, consecutive
  segments MUST be disjoint ascending ranges (`last(segment i) <
  first(segment i+1)`), and no element/key repeats anywhere in a stream
  (strict ascent implies this; it also outlaws duplicates within a single
  segment). Multi-segment Set/Dict content is therefore **concatenation**,
  exactly like Array roots. This applies to root and nested containers
  alike (nested containers written by these runtimes always use a single
  segment). Writers enforce it — encoders emit canonical order regardless
  of the source container's iteration order, and streaming writers reject
  out-of-order batches. Decoders validate it and reject violations as
  malformed, like any other corruption; a blob holding unsorted or
  duplicated Set/Dict content is not the encoding of any East value.
  Streams whose element order is genuinely data belong in an Array typed
  as such.

### Aliasing scope in a self-contained collection

A writer of self-contained segments (below) scopes aliasing per **root
element** — an Array element, a Set element, or a Dict key/value pair: the
definition table it looks containers up in starts empty at every root
element, so no REF reaches a container another root element defined. Sharing
inside an element is kept; sharing between elements is written out as
separate definitions. (A Set element or Dict key is an immutable type and
holds no container, so between elements only Array elements and Dict values
can ever have shared one.)

Two properties follow, and both are load-bearing:

- **An element's logical bytes depend on the element alone** — never on its
  neighbours, or on which of their objects it shares. A collection's bytes
  are fixed by its elements' own encodings, however the elements were
  produced, grouped or ordered on the way, which is what lets every writer
  of one collection agree on its content hash.
- **An encoded element is context-free**, so it can move between segments —
  sorted, merged, re-cut — by byte copy, without re-encoding.

Readers are unaffected: REF deltas are relative, so a reader resolves them
the same way whatever scope the writer used. Blobs written before this rule
scoped aliasing per root segment — an element could REF a container an
earlier element of its segment defined — and remain valid, since
`self_contained_segments` promises only that no REF crosses a segment
(below). A tool that moves encoded elements by byte copy therefore checks,
as it walks each element, that no REF reaches outside it, and re-encodes the
segment when one does.

### Functions

```
varint(n_new_stacks)  [stack…]     source-map delta (stack format as header)
IR                                 the FunctionIR/AsyncFunctionIR value,
                                   type-directed via IRType
varint(capture_count)  captures    values typed by the IR's capture types
```

A closure carries its IR, its captures, and its program's whole map, and a
blob holds closures of any number of programs under its one map. A closure
of the blob's map writes its location ids as they stand. A closure of any
other map writes each id where its stack, found by content, stands in the
blob's map: a stack the blob lacks is added to it, in that map's order, and
the IR is written with its ids so placed — so it names its own lines, never
another program's. Location ids inside IR are otherwise plain integer data.
The blob's map starts as the header section's; with no header map, it is the
map of the first function value that carries one.

- **A whole value** writes the blob's map once the value is encoded: in the
  header section when the writer has a header map, else in the first function
  value's delta, every other delta being 0. A closure of another map adds the
  stacks it brings to the blob's map, and they reach the first delta, which
  is written again before the logical bytes are framed (nothing in them is a
  byte offset). A value whose closures share one map is written as before,
  and a decoded value, whose closures share the blob's map, is written again
  as the bytes it was read from.
- **A stream that is not self-contained** writes, in each function value's
  delta, the stacks of the blob's map not yet on the wire.
- **A self-contained stream** (below) writes every delta as 0: a segment
  decoded on its own sees only the header's stacks. A closure whose stacks the
  header holds keeps its ids; one whose stacks it lacks writes each of those
  ids as 0, no location. A writer of a collection that holds functions takes
  the map its closures name as its header map — a runner, its program's — so
  they keep their lines.

Data values without functions pay nothing; function values without new
stacks pay one byte.

## Index section and footer (optional)

Written at close, append-only — nothing is backpatched:

```
index_section:  varint(flags)            bit 0: self_contained_segments
                varint(segment_count)
                repeat: varint(byte_offset_delta) varint(element_count)
footer[16]:     u64-LE(index_section_offset) footer_magic[8]
```

- `footer_magic = 0x89 "East" 0x0D 0x0A 0xF5`.
- Offsets are absolute wire offsets of each root segment's frame,
  delta-encoded (first entry from 0). `element_count` is the segment's
  element (or pair) count.
- **Streaming readers ignore it** — after the value stream self-terminates,
  the remaining bytes must be nothing or a well-formed, consistent
  index + footer (whole-stream strictness). Consequence: truncating a blob
  exactly at the index boundary yields a complete index-less stream (no
  value bytes are lost); any truncation that loses value bytes fails.
- **Paging readers** seek to EOF, verify the footer magic, load the index,
  then: `len()` in O(1) from the counts (exact for every root kind —
  Set/Dict segments are disjoint ranges of the canonical value); row N →
  binary search → seek → decode ONE segment. Set/Dict rows address the
  canonical sorted order; readers verify the per-segment first-key fences
  ascend strictly before trusting it, and keyed lookup binary-searches the
  fences. Implemented in all three runtimes: `openBeast2PagesFor` (TS),
  `east_beast2_pages_*` (C), `open_beast2_pages_for` (Python). A paged
  segment decodes against an EMPTY definition table — REF deltas are
  relative, so a self-contained segment resolves identically, and a blob
  whose `self_contained` flag lies trips the delta bounds check instead of
  silently resolving to the wrong container.
- `self_contained_segments` asserts that no REF delta and no source-map
  delta crosses a root-segment boundary, so each indexed segment decodes
  independently (and in parallel). Writers that set it also scope aliasing
  per root element (see *Aliasing scope in a self-contained collection*), a
  stronger promise no reader relies on. Random access requires the flag;
  sequential decode is unaffected either way (relative deltas decode
  identically). Only blobs whose root is Array/Set/Dict may carry an index.

## Segmentation rules

Where a collection's root segments end is not part of what a reader
validates — any segmentation decodes to the same value — but it decides the
bytes, so a store that addresses segments individually needs it to be a rule.
Each rule has an id, which a segment manifest records (below). Every writer of
a stored collection cuts by the current rules, and no encoder option changes
them; the earlier rules are listed because stored manifests name them.

### Fence bytes

A key's (Dict) or element's (Set) **fence bytes** are its logical encoding
alone: no header, container or index, encoded against a fresh definition
table so no container REF can fire. They depend on the key and nothing else,
and they are what the keyed rule hashes and what a manifest stores as a
segment's first key.

### Logical size

An element's **logical size** is the length of its logical encoding as a
writer of self-contained segments produces it, with aliasing scoped to the
element (see *Aliasing scope in a self-contained collection*), so it depends
on the element alone. A Dict element is a key/value pair, and its size is the
key's and the value's together. Sizes are measured before compression, so the
codec never enters a cut.

### `cdc/keyed/fnv1a-fmix32/256-1024-4096/64K-1M-8M/2` — Set and Dict roots, and `cdc/array/fnv1a-fmix32/256-1024-4096/64K-1M-8M/2` — Array roots

The two rules are one test over different bytes. An element's **hash input**
is its fence bytes under a Set or Dict root — the key alone, so updating a
Dict value never moves a cut — and its logical encoding under an Array root,
which has no key.

- The **boundary hash** of a byte string is the low 32-bit word of its FNV-1a
  64-bit hash (offset basis and prime as in *Type section*), mixed by
  murmur3's 32-bit finalizer. The low word evolves on its own, since the
  prime's 2^40 term never reaches it, so it runs in 32-bit arithmetic:

  ```
  h = 0x84222325                                  the offset basis's low word
  for each byte x:  h = (h XOR x) × 0x1b3 mod 2^32  the prime's low word
  h = h XOR (h >> 16);  h = h × 0x85ebca6b mod 2^32
  h = h XOR (h >> 13);  h = h × 0xc2b2ae35 mod 2^32
  h = h XOR (h >> 16)
  ```

  Over raw bytes: `""` hashes to `0x2c773e2c`, `"a"` to `0xa3eabd3f`, and
  `"foobar"` to `0x1f341994`.
- Walk the elements in canonical order, with `c` elements and `b` logical
  bytes in the open segment. The first element opens segment 0. Each later
  element, whose hash input hashes to `h`:
  - starts a new segment when `c ≥ 4096` or `b ≥ 8 MiB`;
  - otherwise joins the open segment when `c < 256` and `b < 64 KiB`;
  - otherwise starts a new segment when `h < T`, and joins the open one when
    not, where `B = max(2^22, ⌊b × 4096 / c⌋)` and `T = ⌊B / 4⌋` while
    `c < 1024` and `b < 1 MiB`, else `T = min(2^32, 4 × B)`.

  An element that starts a segment leaves `c = 1` and `b` its size; one that
  joins adds one to `c` and its size to `b`.
- The base `B` is one element in 1024 until the open segment's average
  element size, `b / c`, passes 1 KiB, and rises with that average after, so
  a segment holds about 1024 narrow elements or about 1 MiB of wide ones. The
  test is **normalized** around that target — a quarter of `B` until the open
  segment holds 1024 elements or 1 MiB, four times it after — so segment sizes
  gather near the target instead of spreading geometrically. An average of
  1 MiB or more makes every element a boundary.
- The parameters were fixed by the segmentation benchmarks
  (`libs/e3/test/integration/src/segmentation-bench.spec.ts`): narrow rows as a
  Dict and as an Array, rows of about a kilobyte, and 1 MiB rows, with and
  without the normalization and at a quarter to twice these sizes. Normalized,
  the 95th-percentile segment is about 1.5 times the median, where without it
  it was three to four times; the stored bytes are the same, and a one-row
  edit or insert still rewrites one segment.
- So every segment but the last holds at least 256 elements or at least
  64 KiB, and at most 4096 elements. A segment closes once it holds 8 MiB, so
  it passes that by at most its last element: an element wider than 8 MiB that
  the rule starts no segment at joins the open one, and closes it. The last
  segment holds what is left.
- An **element's length** is at most 64 MiB, 67108864 logical bytes, a Dict's
  key and value together: a constant of the format. Whatever makes an element
  is asked as it does: a writer that cuts by the rule, a run sorter, in its
  open run and in its fold table, and a re-cut, of an element it is given. Each
  refuses a longer one, by its key in a Dict, and goes on as if it had not been
  given it. So a segment the rule makes holds at most 75497473 logical bytes:
  its count, which is two bytes at most, fewer than 8 MiB before its last
  element, and that element. A reader that takes a segment an element at a time
  reads one so long, and refuses a longer one before it reads it. Not asked are
  an element a re-cut moves by byte copy, so a longer one stored before the
  limit stays where it is and what lies beside it can change; the entries of a
  collection that are changes to another's elements, which say what was and
  what is to be; and the batches a caller cuts for itself.
- A cut falls *before* the deciding element, so a keyed segment's first key
  is the key that decided its boundary, and a keyed segmentation can be
  checked from its fences, counts and logical sizes alone. An Array
  segmentation cannot: the bytes that decided it are whole elements, which no
  fence carries.
- Where a cut falls depends only on the elements since the previous cut, so
  an edit moves the cuts after it only as far as the first cut the old and
  the new value share. The rule is a pure function of the value: nothing
  about the writer — the codec, the compressed size, how the elements were
  produced or batched — enters it.

### Earlier rules

Writers no longer cut by these. A manifest may name one; a store writing to
such a collection lays it out again under the current rule rather than
re-cutting part of it, since a re-cut region lines up with the segments
around it only when both were cut by one rule.

- `cdc/fnv1a64/256-1024-4096/1` — Set and Dict roots. A boundary key was one
  whose fence bytes' FNV-1a 64-bit hash had its low 10 bits zero, and a
  segment held 256 to 4096 elements, cut before a boundary key; the last held
  what was left.
- `pos/1000-2MiB/1` — Array roots. Segments of at most 1000 elements, refined
  toward 2 MiB of written wire bytes each. Where a cut fell depended on every
  element before it, so one edit moved every later cut.

## Segment manifests

A collection can be stored as one standalone blob per root segment plus a
manifest naming them in order. Equal values then name equal segments, and a
one-row edit re-cuts one of them. Every runtime pages a manifest directly,
taking counts and fences from its entries and opening a segment only for a
read that decodes it: TypeScript's `Beast2Pages` over a
`Beast2ManifestSource`, east-c's `east_beast2_pages_new_manifest` over a
segment source, and east-py through east-c.

- A **segment blob** for segment `i` of a segmented, indexed,
  self-contained blob is: the blob's header bytes up to and including the root
  tag frame, segment `i`'s frame byte-for-byte, the terminator frame, and an
  index of that one segment plus the footer. Splicing a manifest's segments
  back under their shared header reproduces the single-blob form exactly. A
  canonical writer can hand a collection over as these segment blobs, one at a
  time, rather than as one blob.
- The **manifest** is a v5 blob whose root type is the struct

  ```
  kind:    String      "$segments"
  level:   Integer     0 — entries name segment blobs (nesting is reserved)
  type:    EastType    the root collection type
  rule:    String      the id of the rule the segments were cut under
  header:  String      the hash of the header bytes the segments share
  entries: Array<{ hash: String, fence: Blob, count: Integer, bytes: Integer }>
  ```

  with, per segment: the segment blob's hash, its first key's fence bytes
  (empty for an Array root), its element (pair) count, and its size in bytes.
  The manifest itself is a whole-value blob: deflate frames, no index.
- A recursive type's `wrapper` ids in `type` are **canonical**: numbered in
  preorder from 0, with each `ref` renamed to its innermost enclosing wrapper
  of the same id. The ids a runtime gives recursive types are its own, and a
  manifest's hash names the collection, so a writer renames them before
  encoding. Readers compare types up to renaming, so a manifest written before
  this rule still reads.
- Every hash a manifest holds is the **SHA-256** of the object's bytes in
  lowercase hex, the name a store gives the object, so each runtime carries
  one: `v5/sha256.ts` in TypeScript, and east-c's, which east-py binds.
- A reader recognises a manifest by its root type's exact field names, in
  that order, and then by `kind`. A struct of the same shape with another
  `kind` is not a manifest. A manifest whose `level` is not 0 is refused.
- **On disk**, a manifest directory is the manifest's file at `path` and, in
  `path.segments/`, the objects it names as `<hash>.beast2`: each segment blob,
  and the header's bytes under `header`. A reader opens only the segments; the
  header is written so that a store holds every object a manifest names. A
  runner that opens manifests pages through the directory, reading only the
  segments it touches.
- **Writers.** A canonical writer writes the header object first, then each
  segment as it is cut, then the manifest, so a manifest never names an object
  not yet written, and a writer that fails writes none. TypeScript's
  `Beast2ManifestWriter` hands the objects and the manifest to a sink; east-c's
  writes a directory, as east-py's does through it.

## Sorted runs and merges

A producer that cannot hand its elements over in canonical order — a re-key,
an index built in another order than its source's — writes them as **sorted
runs**, and a **merge** combines the runs into the canonical blob of the whole
value. Where a run closes decides how a repeated key's values group before
they fold, and so the bytes of a fold over floats; both are therefore rules
(TypeScript `v5/runs.ts` and `v5/merge.ts`; east-c `v5/runs.c` and `merge.c`,
which east-py binds).

- **Closing a run.** Elements are added to the open run one at a time, each
  encoded as it is added. The run closes once it holds 131072 elements (pairs,
  for a Dict) or 64 MiB of their logical bytes — checked after each element,
  so the element that reaches either cap is the last it takes — and whatever is
  open when the producer finishes closes too. Both caps are constants of the
  format, not settings.
- **Going on with a run.** A run that closes with its least key above the
  greatest of the run written before it goes on with that one, its elements
  after the ones there, and the two are one run. Any other is a run of its own.
  Runs are numbered from 0 in the order they begin. So a producer that adds its
  elements in key order writes one run however many they are, which is the
  canonical blob of the whole value, and a runner puts it where the output goes
  with no merge. The two share no key, so going on changes how no key's values
  group within the runs; it leaves fewer of them for the merge's rounds.
- **Sorting a run.** A run's elements sort by key in East order, and equal
  keys by the order they were added. A key added more than once then folds: a
  Dict's values fold pairwise in the order added, `merge(key, older, newer)` —
  each value becomes the newest partial fold, and while the newest two
  partials cover equally many values they fold into one; the partials left
  then fold newest into oldest. So two or three values fold as
  `acc = merge(key, acc, value)` from the first, and more group as a balanced
  binary tree: a merge that copies its operands copies each value O(log n)
  times rather than O(n). The entry keeps the first key's bytes; a Set's
  equal elements collapse to the first under union. Without a fold, a
  repeated key is refused.
- **Writing a run.** A run is the canonical blob of its sorted, folded value —
  its elements cut by the segmentation rules, as any writer of that value
  writes them.
- **Merging.** A merge reads sorted Set or Dict collections of one type,
  blobs or manifests, and writes the canonical blob of their union, or the
  union as a manifest and its segments. A key several inputs hold folds in
  input order, `acc = merge(key, acc, value)`, and a merge over a key range
  `[from, to)` merges just those keys. Merging a producer's runs in run order
  folds every key's values in the order they were added, grouped by run, so
  with an associative merge function the result is the value a single run
  would have held. A merge writes its output under the header map it is
  given (*Functions*); a runner merging a task's parts gives its first part's
  when the collection holds functions, since the parts are written under the
  task's program's map, so the merge writes what one run of the whole would
  have.
- **Merging in rounds.** A runner merges at most 32 inputs at once, so a merge
  holds a decoded segment of 32 at most, however many it is of. With more, it
  merges in rounds: each round takes the inputs that are left, in order, in
  groups of 32, writes the merge of each group, and passes a last group of one
  on as it is, until no more than 32 are left, which the last round merges into
  the output. Keys fold in the inputs' order whatever the rounds, so an
  associative merge function comes to the same value; which inputs merge
  together decides how the values group, and so the bytes of a fold over
  floats, so the number is a constant of the format too
  (`RUN_MERGE_FAN_IN`). A program's emitted Set or Dict is written so, in the
  process that emitted it: its runs are merged into one collection, the empty
  one when it emitted nothing.

### Folding as added

A fold whose values do not grow folds a repeated key's values as they are
added, in a **fold table** in front of the open run, rather than holding every
element until the run sorts. For an output with few keys — revenue by region —
the sort is nearly all wasted work. The table takes:

- a Dict with a merge function whose value type's encoding is bounded: Null,
  Boolean, Integer, Float, DateTime, and Structs and Variants of those types;
- a Set under union.

Any other fold — a merge over Strings, Blobs, collections, functions, Refs or
a recursive type, which grow as they fold — and no fold at all add every
element to the open run, as *Closing a run* says.

- **Keys.** The table holds keys by East equality: by their canonical bytes,
  which are equal exactly when the keys are. Each key keeps its values'
  partial folds as a run keeps a repeated key's: each value added becomes the
  newest partial, and while the newest two partials cover equally many values
  they fold into one, `merge(key, older, newer)`, the key being the first one
  added. A Set's key is kept once, the first added.
- **Bounds.** The table holds at most 65536 keys, and 16777216 bytes (16 MiB)
  of their canonical key bytes, each key's counted once, as it enters. Both
  are constants of the format.
- **Spilling.** When the table holds a key, and a key it does not hold would
  take it past either bound, the table spills: each entry, in the order its
  key entered the table, its partials folded newest into oldest, is added to
  the open run as one element, counted toward the run's caps as any element
  is — so a run may close mid-spill — and the table empties. The new key then
  enters the empty table; a key whose bytes alone pass the byte bound enters it
  so, and the next new key spills it. When the producer finishes, the table
  spills before the last run closes.
- **Stepping aside.** At the first spill, a table that absorbed fewer than two
  elements for each key it holds is switched off once the spill ends: the key
  that made it spill, and every element after it, is added to the open run.

Every element a key's spills and the open run hold then folds as a run folds
it. With an associative merge function, which a run already requires, the
value is the one a single fold of every value gives, and since the grouping is
this rule's alone, every runtime writes the same bytes. A Dict whose values
are Floats groups them differently than a sorter without a table did, so its
last bits can differ from what releases before the table wrote. The runs
differ too — fewer, each key in fewer of them — but their merge over an exact
value type writes the same bytes as before.

## Re-cutting

A collection that arrives in **pieces** — the outputs of parts of one
computation, the segments of a record around an edit — is written whole by a
**re-cut** (TypeScript `v5/recut.ts`; east-c `v5/recut.c`, which east-py
reaches through east-c). A piece is a run of consecutive
segments a canonical writer wrote, or elements in canonical order. The
re-cut's segments are exactly the canonical writer's for the whole value.

- **Carrying a segment.** Where a cut falls depends only on the elements since
  the previous cut, so once the whole starts a segment where a piece started
  one, the two cut alike until the piece ends: each of those segments is a
  segment of the whole, byte for byte, and is carried over without being read.
- **A seam.** A piece's last segment ended because the piece did. The whole
  cuts after it when the rule starts a segment at the next element, given that
  segment's element count and logical size. When it does not, the segment's
  elements join what follows, and elements are cut one at a time until the
  whole starts a segment where a piece does again. Under a Set or Dict root the
  next element's hash input is a fence; under an Array root it is the next
  segment's first element, which is read.
- **Elements** are encoded with aliasing scoped to each, and cut by the rule.
- **Moving an element by byte copy.** A segment the re-cut looks inside is
  walked element by element, and none is decoded: each is stepped over by its
  type, against an empty definition table, and held to the one encoding a
  canonical writer writes for it (TypeScript `v5/canonical.ts`; east-c
  `v5/canonical.c`). So an element that refers outside itself is refused
  rather than copied (see *Aliasing scope in a self-contained collection*),
  and so is one that a decoder reads and a writer would write otherwise — a
  varint that is not minimal, a NaN other than `0x7FF8000000000000`, a nested
  container's elements in more than one run, a String that is not well-formed
  UTF-8, a DateTime no `Date` holds. Copied, either would make a segment that
  is no canonical writer's. Only a nested Set's elements and a nested Dict's
  keys are decoded, to be held to their order. An element of a type that holds
  a function is decoded to be stepped over — a function's captures are typed
  only by its decoded IR — and is held to what the decoder reads. east-c's
  walk goes as deep into a value as its decoder does, 8192 values one inside
  another, and refuses a value nested deeper; TypeScript's goes as deep as its
  engine's stack.
- A piece's segments must be a current writer's: cut by the current rules,
  with aliasing scoped per element, and framed with the codec the re-cut
  writes. A collection stored any other way — cut by an earlier rule, or not
  by a canonical writer at all — goes in as its elements: checking its
  segments would cost what re-encoding them does, and a canonical segment
  re-encodes to the same bytes.
- A segment's reference may say more than its count and its fence, and a
  re-cut then reads less: with the segment's logical size, a seam after it is
  decided without reading it; and with the fence of the segment that followed
  it where it was written, a seam where the same key follows it again is
  decided by that alone, since the rule started a segment at that key after
  it once already.

## Patching

A stored Set or Dict is changed by a **patch** (TypeScript `v5/patch.ts`;
east-c `v5/segment_patch.c`, which east-py reaches through east-c): the
collection as its segments, in order, and operations by key, in key order, go
in, and the result comes out whole. Its segments are exactly the canonical
writer's for the value `ApplyPatch` gives for the stored value and the
operations, and a patch reaches them without holding the value.

- **Operations.** One per key, the keys strictly ascending in East order
  (*Order*): for a `Dict<K, V>`, a `delete` naming the value held, an `insert`
  of a value, or an `update` holding a patch of the value held; for a
  `Set<K>`, a `delete` or an `insert`. They are what the `patch` case of the
  collection's patch type holds by key. Keys that do not ascend, a key twice,
  and an operation that is none of the collection's are refused.
- **Where an operation lands.** In the segment whose fence is the greatest at
  or below its key, and in the first segment for a key below every fence. The
  fences are a manifest's entries', so placing every operation reads no
  segment. A collection of no segment holds no key.
- **A segment no operation lands in** is carried into the result by its
  reference and never read, except beside a changed one where the cut rule
  must look inside it (*Re-cutting*, a seam).
- **A segment an operation lands in** is read once, and checked whole before
  any operation is applied to it: it is of the collection's type and holds the
  count its reference says, each of its elements is the bytes a canonical
  writer writes for it (*Re-cutting*, moving an element by byte copy), its
  first key's bytes are its fence, its keys ascend strictly, and its last key
  is below the next segment's fence. One that fails is not the segment its
  reference describes, and the patch is refused: an operation's answer is never
  read off such a segment. The check decodes the segment's keys and none of
  its values. It is then walked with its operations in key order. An element
  no operation names passes on as the bytes it is stored in; the value of one
  an operation names is decoded then, for the operation, and no other value
  is. An operation is applied by `ApplyPatch` to the
  collection of its key alone — an operation at a key reads and writes nothing
  of any other — so a conflict it raises is the one, in the same words, that
  `ApplyPatch` raises for the whole collection.
- **The result** is a re-cut (*Re-cutting*) of what the walk gives: the
  elements passed on and the elements operations left are cut by the rule, and
  the segments between are carried, each with the fence of the segment that
  followed it. A landed segment whose elements are unchanged is written as the
  bytes it was read from.
- **A fold** stands in for a Dict's operations: each key's entry is then a
  change, of any type `A`, and a function `(K, Option<V>, A) -> Option<V>`
  gives the value the key holds after it, from the value it held, `none`
  leaving it absent. An error the fold raises refuses the patch as a conflict
  does. A Set has no value to give a fold, and takes none.
- **How it ends.** Operations are applied in key order, so a patch ends at the
  first refusal in that order: a conflict, or a segment that is not the one
  its reference describes. What a patch that did not complete wrote is part of
  a whole, which is no collection.
- **Hashes.** A patch holds no segment to a hash. A store that names segments
  by their hashes checks each one it reads before a patch parses it, as a
  runner's `patch` unit does (`runner_protocol.ts`); the unit also writes no
  segment its base's manifest already names, so what it leaves is the result's
  manifest and the segments the patch made.

`v5/patch.spec.ts` holds TypeScript's patch to the writer over `ApplyPatch`,
and to the segments it may read; east-c's `test_beast2_recut` holds east-c's
over every Set and Dict of the conformance corpus; and the runner corpus
(`libs/east/test/runner_corpus.spec.ts`) holds every runner's `patch` unit to
the same bytes, outcomes and words.

## Writer memory / reader memory

- A writer of the canonical segments holds one open segment of encoded
  elements; a writer handed its segments as batches holds one batch. Either
  holds an identity map, which in self-contained mode clears per root element
  — O(element). In C, a container with refcount 1 at encode time cannot recur
  in the walk and never enters the identity map, so freshly built/decoded
  trees track O(1).
- A run sorter holds its open run — under 64 MiB of encoded elements, plus the
  element that reaches the cap — and each of its elements' decoded keys. A
  merge holds one decoded segment per input and one open output segment. A
  re-cut holds one open output segment and the segments it has read: at most
  the one it holds at a seam and the one arriving, each as its bytes. A patch
  holds the segment its operations are landing in — its bytes, and its keys
  decoded — and the value an operation is being applied to, beside what its
  re-cut holds, whatever the collection holds and however many operations
  there are.
- A sequential whole-value reader is O(value). The segment iterator is
  O(segment) decoded state (plus one pointer per container definition in
  non-self-contained streams). A paging reader is O(segment) per access,
  beside what its cache keeps (*The pager's cache*).

## The pager's cache

A paging reader keeps the segments its reads by position and by key decode,
so a read into a segment it holds is not decoded again. The cache is not part
of what a blob holds — every cache reads the same values — but every runtime
keeps it by these rules (#1129), so a program reads a lazy input with the same
decodes, and in east-c the same memory, wherever it runs: east-c's pager
(`stream.c`, which east-py's lazy files read through) and TypeScript's
(`stream.ts`).

- **One per pager.** A cache belongs to one lazily read input. Nothing is
  shared between pagers or kept per process.
- **Scans keep nothing.** A scan — a loop over the collection, a segment read
  for a fold — decodes each segment fresh and holds the one it walks; it never
  fills the cache or evicts from it. Element reads, keyed and batched keyed
  reads, the search of a sorted Array, and the two end segments of a key range
  (*A key range of a paged collection*) go through it.
- **Frozen.** A cached segment decodes frozen, so what a read is handed cannot
  change what a later read is served.
- **Decoded weight.** The cache counts what it holds in decoded weight: a
  number defined on the values, the same in every runtime for the same
  segment. The constants are east-c's layout on a 64-bit build — the node each
  value takes from its value slab, and what it allocates beside it — so in
  east-c the weight is the memory a segment holds; anywhere else it is an
  estimate.

  | Value | Weight, in bytes |
  |---|---|
  | Null | 0 |
  | Boolean, Integer, Float, DateTime | 16 |
  | String | 72; past 47 bytes of UTF-8, + its byte length + 1 |
  | Blob | 24 + its length |
  | Array | 104 + 8 per element, + its elements |
  | Set | 104 + 8 per element while it holds at most 256, 16 per element once it holds more, + its elements |
  | Dict | 104 + 16 per entry while it holds at most 256, 32 per entry once it holds more, + its keys and values |
  | Struct | 104 + 8 per field, + its fields |
  | Variant | 0 for a case whose payload is Null; else 104 + its payload |
  | Ref | 104 + its value |
  | Vector | 40 + 8 per element, 1 per Boolean |
  | Matrix | 48 + 8 per element, 1 per Boolean |
  | Function | 360; its IR and captures do not count |

  A segment weighs its root container — the Array, Set or Dict of its
  elements, by the rows above — and its elements. A container met more than
  once through REF tags is one container, and counts where the segment first
  meets it, in the order it decodes; one it first meets inside a function, in
  the function's IR or captures, counts nowhere, as nothing inside a function
  does. A projected segment weighs what it decodes: the fields it keeps.
  `libs/east/test/fixtures/paged-weights.beast2` holds a value of every kind
  with its weight, and each runtime's tests hold its cache to it. What a pager
  keeps beside its cache to search a segment by row is not weighed: east-c
  searches a segment where it lies, and TypeScript, whose segments are trees
  that find a key and not a row, keeps the keys of the last two segments an
  end of a key range was placed in, each only while the cache holds it.
- **The budget** is 256 MiB of decoded weight per pager: enough for every
  input the query planner reads whole in each piece, one that weighs less than
  the smallest piece — 16 MiB stored at the platform's sizes — which decodes
  to at most about 16 times that on the shapes measured. east-c's pager reads
  the `EAST_PAGED_CACHE_BYTES` environment variable at open, and TypeScript's
  takes a `cacheBytes` option, which east-node's CLI sets from the same
  variable; either is in bytes of weight.
- **Least recently used.** A miss puts its segment at the head and evicts from
  the tail until the cache is within its budget. The newest segment is never
  evicted, so a segment heavier than the budget still caches, alone: a budget
  of 1 keeps exactly one. A hit moves its segment to the head. Both are O(1).
- **Dropping behind reads in key order.** A miss that reads one or two
  segments past the previous miss continues a run of misses; any other miss
  starts one, and a hit leaves the run as it is. From a run's fourth miss on —
  its first and three more — each miss drops every segment the run itself
  decoded, from the run's first segment to two before the one it reads: a
  reader in key order keeps the segment it is in and the one before.
  Segments cached before the run, or past what it has read, are left to the
  least-recently-used rule, so a random working set survives a pass in key
  order over the same input. A reader at random lands one or two segments past
  its last miss with odds of about 2 in the segment count S, so a miss and
  three such after it are (2/S)³ — 1 in 80,000 over 87 segments.
- **What empties it**: a change of projection, and a hydration — the whole
  value decoded for an operation the pager cannot serve. A range that decodes
  its own rows leaves it as it was.

A program whose reads land at random across more than the budget, or that
scans an input more than once, reads it whole instead (e3's `decode: whole`,
a runner's `--decode whole`).

## A key range of a paged collection

A paging reader serves a **key range** of a Set or Dict root: the entries
from one key up to another, read at the cost of the range and never of the
collection (#1616). Nothing on the wire changes. Every runtime places a range
and reads it by these rules, so a program reads a range of a lazy input with
the same decodes wherever it runs: east-c's pager (`stream.c`, which east-py
reads through) and TypeScript's (`stream.ts`, `view.ts`).

- **A bound** is a leading part of the key: the key's first fields, in the
  key's order and through nested structs, compared field by field in East
  order (`key_bound.ts`, `key_bound.c`). The test "is this key at or past the
  bound?" is false, then true, over the keys in order, so a bound names one
  row. A range runs from the first key at or past its `from` up to, and not
  including, the first at or past its `to`; a prefix runs from the first key
  at or past it up to the first key past it. An end left out is that end of
  the collection, and a range whose `to` falls before its `from` holds
  nothing.
- **Placing an end.** The fences are verified once per pager, as a keyed read
  verifies them, and read no segment. They are bisected for the first segment
  whose first key the end's test holds for: every key from there on passes.
  The segment before it can still hold passing keys, at its end, so it is read
  **through the cache** and searched. No segment is read when that fence is
  the collection's first row, or when the bound is a whole key that equals the
  fence. With no fence passing, the last segment is read. So an end costs at
  most ⌈log₂ S⌉ + 1 fences compared and one segment, which decodes only when
  the cache does not hold it.
- **A view.** A range of a lazily opened collection is a view of its pager: it
  holds the pager and its two bounds, and making it reads nothing. Its ends
  are placed at the first read that needs them.

  | Read on a view | Segments decoded |
  |---|---|
  | its size | none to two: for each end, at most the segment before the first fence at or past it, through the cache, which may hold none of the range's rows; none between them |
  | a keyed read | the key is tested against the bounds until the view is placed, and from then against its first row's key and the first key past its rows, which reads nothing either way; inside them, the pager's keyed read |
  | a loop | its first and last segments through the cache, rows whole; the segments between them fresh, one at a time, to the fields the loop's body reads (*Projected decoding*) |
  | a range of it | none: a narrower view of the same pager |
  | any other read | the view's own rows, each of its segments once, into a collection the view keeps |

- **Its end segments go through the cache** because many short ranges of one
  index fall in the same few segments; decoded fresh, each would decode its
  segment again. They are read as a keyed read reads its segment: every fence
  verified first, and the segment checked against the next fence. The segments
  between go fresh because a long range is a scan. A cached segment has one
  shape, so a loop's projection does not apply to an end segment: its rows are
  whole, which the loop's body cannot tell apart. The view says which of its
  segments project before a loop asks, so no projected decode of an end
  segment is attempted.
- **A range of a range** is placed among the rows of the range it narrows —
  the fences of the segments those rows span, and a segment before one only
  within them — so it reads no segment outside that range. A range that starts
  inside a segment has no fence at its first row, and that segment is read.
  Once placed, a view holds its rows by their first key and the first key past
  them, read where its ends were placed — a fence, or a key of the segment
  searched — and nothing of the range it narrows. A range narrowed many times
  before any is read is placed by a loop, outermost first, never a recursion,
  and a placed view costs a keyed read two comparisons however many ranges it
  narrows.
- **A new collection.** A view is not frozen, whatever its source is; a change
  to it decodes its own rows and changes those. Its rows decode as its
  source's do. It reads the pager and never its source's own decode, so a
  source decoded whole or changed afterwards changes no range taken before.
  Decoding a view's rows leaves its source lazy and the cache as it was.
- **Refusals are a keyed read's**: segments that are not self-contained,
  fences that do not ascend, and a segment that runs past the next fence each
  refuse in the keyed read's words, at the first read that needs the ends. A
  view's size never answers for ends that could not be placed.
- **For a host**: east-c's `east_beast2_pages_range` and TypeScript's
  `Beast2Pages.rowRange` answer the rows between two bounds, which a row read
  (`slice`) then reads; east-py's `Beast2DictFile.range` / `.prefix` and
  `Beast2SetFile`'s give a read-only collection over the open file.

One read differs between runtimes in what it decodes, and in nothing a
program can observe: `Is` on two ranges decodes their rows in east-c, where
every builtin the pager does not serve reads its arguments whole, and decodes
nothing in TypeScript, which compares two collections that are not frozen by
identity.

## Projected decoding

A reader may decode a value as a **projection** of its type: the wire type —
what the bytes hold — narrowed to a projected type that keeps a subset of it.
Nothing on the wire changes; the same bytes decode whole or projected, and a
projected decode is the kept fields of the whole decode. east-c (`project.c`,
which east-py's lazy files and compiled bodies read through, #599) and
TypeScript (`project.ts`, #1112) decode projections by the same rules:

- **What narrows.** A struct keeps a subset of its fields, by name, in the
  wire's order. Within a variant's payloads, an array's elements, a ref's
  contents and a dict's values, each projects in turn; a variant keeps every
  case, since the wire numbers them. Every other part — a scalar, a Vector, a
  Matrix, a recursive type, a function — must be the wire's whole.
- **What never narrows.** A Set's elements and a Dict's keys order their
  container, so a projection keeps them whole. A function-typed field cannot be
  dropped: it cannot be parsed past without reading its IR.
- **Reading the wire.** A dropped field is parsed past, never built. A
  container in it still takes a definition, so the back-references after it
  stay aligned with the encoder's numbering (*Mutable containers*). Each
  definition records the shape it was decoded to: skipped, whole, or a
  projection's node. A back-reference that names a container decoded to
  another shape than its own — skipped, narrowed otherwise, or whole where the
  reference is narrowed — fails, and the reader decodes that segment whole
  instead. Sharing between a kept field and a dropped one is rare; when it
  happens, it costs the one segment its projection.
- **The bytes are read either way.** A segment's frame is fetched and inflated
  as for a whole decode; projection saves building what is dropped, not reading
  it.

**A loop's projection.** A compiled `$.for` over a lazy Array or Dict — a task
input a runner opened lazily, or a `blob.openBeast` — decodes each segment to
the struct fields its body reads of the loop's value variable: an Array's
element, a Dict's value. Each runtime infers the same projection from the
loop's body (east-c's `east_beast2_projection_for_loop`, TypeScript's
`loopProjectionType`), against the type the bytes hold:

- a chain of field accesses rooted at the variable (`row.address.city`) keeps
  that path, its last field whole;
- an inner loop over an array or a dict on such a chain narrows its elements,
  or its values, to what the inner body reads of its own variable, and the
  chain's size (`ArraySize`, `DictSize`) reads none of them;
- a function called inline on the variable, or on a chain of it, reads through
  its parameter what the body reads of it;
- the variable used any other way — bound to another variable, put in a
  container, passed to a function value, compared — reads the row whole, and a
  binder that shadows it, or an IR node the walk does not know, declines;
- casts (`As`) are seen through, as east-c drops them reading the IR.

The loop decodes whole when the projection declines, keeps every field, or
the row is not a struct; a Set's loop always does. Every segment a loop
decodes is counted, projected or whole — `east_beast2_paged_loop_stats` in
east-c, `beast2PagedLoopStats` in TypeScript, `eager_stats()` in east-py — and
every runner's `-v` reports them beside its lazy-read account, in the same
words: `paged loops: N segments decoded to the fields read, M in full`.
`east/test/loop_projection_corpus.spec.ts` pins the projection of each of its
loops, and of #1093's benchmark queries' piece programs, and exports them for
east-c and east-py to infer and run alike.

## Encoding algorithm (whole value)

1. Resolve the header source map (explicit option, else the root value's
   attached map, else none).
2. Encode the value into logical bytes with a fresh definition table
   (single pass, no pre-walk). Container roots may split content across
   segments; non-container roots are one frame. A closure of another map adds
   the stacks it brings to the blob's map (*Functions*).
3. Write magic, type section, and the source map section — the blob's map
   when a header map was resolved, else empty, the blob's map being in the
   first function value's delta, written again if a later closure brought
   stacks — then frame and append the logical bytes.
4. If indexed (container roots): emit tag / segment(s) / terminator as
   separate frames and append the index + footer.

## Decoding algorithm

1. Verify magic; read the type section (well-known: verify hash, take the
   registered schema; structural: parse) and the source map section. A decode
   asked for a type reads the stream by that type, positionally, so the type
   section must name it or a subtype of it, as East's subtyping has it, whose
   variant tags line up: each of its variants holds the first cases of the
   asked one's, and `Never`, which no value has, stands for any type. A
   collection's element types must be the asked ones, as East's subtyping
   holds them, and so must a function's signature; recursive types compare up
   to how they are named or repeated. So `none` reads as any `Option`, and a
   blob of any other type is refused, `some` alone as an `Option` included,
   in the same words in every runtime, `beast2: cannot decode a blob of type
   <the section's> as <the asked>`, a v4 container as much as a v5 one.
2. Read frames; decode the logical stream type-directed, registering every
   NEW container (create-then-fill) and resolving REF deltas from the tail
   of the definition list.
3. At the root terminator (or end of a non-container root's frame): the
   current frame must be exactly exhausted, and the remaining wire bytes
   must be empty or a consistent index + footer.

## Compatibility

- v5 decoding ships behind the same entry points as v4 (magic dispatch);
  v4 blobs decode unchanged, indefinitely.
- Encoders write v5 by default (issue #416 phase 2), in all three runtimes at
  once. e3 content-addresses beast2 bytes, so the flip changed every object
  hash — cache invalidation, which is why it shipped as one coordinated
  release rather than per-runtime.
- The streaming/paging APIs are v5-only (v4 cannot stream by construction).
- Format v2 changed what writers write, not what readers read: every earlier
  form still decodes (*Format v2*), and a store lays a collection cut by an
  earlier rule out again under the current one on its first write to it.
