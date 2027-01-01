/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/*
 * Regenerates the checked-in runner test fixtures: tiny East IR programs
 * (beast2-encoded, source map included), a TS-written input blob and a unit,
 * shared verbatim by the east-c ctest gates (tests/test_cli_*.c) and the
 * east-py-cli pytest suite (libs/east-py/packages/east-py-cli/tests/fixtures).
 * Keeping the TS writer as the fixture source makes every native-runner test
 * that READS these blobs a cross-runtime decode of TS-written bytes.
 *
 * Run after building the east package:
 *
 *   cd libs/east && make build
 *   node libs/east-c/packages/east-c-cli/tests/generate_fixtures.mjs
 *
 * Requires `pnpm install` (this package devDepends on @elaraai/east).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ArrayType,
  BooleanType,
  DictType,
  East,
  FunctionType,
  IntegerType,
  NullType,
  RecursiveType,
  SortedMap,
  StringType,
  StructType,
  UnitType,
  VariantType,
  compareFor,
  encodeBeast2For,
  encodeBeast2SegmentsFor,
  encodeEastIR, encodeUnit,
  variant,
} from '@elaraai/east';

const here = dirname(fileURLToPath(import.meta.url));
const targets = [
  join(here, 'fixtures'),
  join(here, '..', '..', '..', '..', 'east-py', 'packages', 'east-py-cli', 'tests', 'fixtures'),
];

const emitInt = FunctionType([IntegerType], NullType);

const IntStringDict = DictType(IntegerType, StringType);
const intCmp = compareFor(IntegerType);

/** A collection written in `size`-element segments — the fixture's own
 *  geometry, not the cut rule's, so a small input still spans several
 *  segments for the lazy reads to cross. `chunk` builds one segment's value
 *  from its slice of `items`. */
function segmented(type, size, items, chunk) {
  const batches = [];
  for (let i = 0; i < items.length; i += size) batches.push(chunk(items.slice(i, i + size)));
  return encodeBeast2SegmentsFor(type)(batches);
}

const fixtures = {
  // A program emitting 2500 values through its trailing emit parameter: an
  // IR the `ir` toolbox normalizes, diffs and converts.
  'emit_producer.beast2': encodeEastIR(
    East.function([emitInt], NullType, ($, emit) => {
      $.for(East.Array.range(0n, 2500n), ($, i) => {
        $(emit(i.multiply(2n)));
      });
    }).toIR(),
  ),

  // A zero-parameter program.
  'zero_param.beast2': encodeEastIR(East.function([], IntegerType, (_$) => 1n).toIR()),

  // A helper called 100 times from a loop: `--profile` must list it with
  // its call count and the source location of its definition.
  'profile_calls.beast2': (() => {
    const inc = East.function([IntegerType], IntegerType, (_$, x) => x.add(1n));
    return encodeEastIR(
      East.function([], IntegerType, ($) => {
        const acc = $.let(0n);
        $.for(East.Array.range(0n, 100n), ($, _i) => {
          $.assign(acc, inc(acc));
        });
        return acc;
      }).toIR(),
    );
  })(),

  // ---- Lazy paged-input pins (#516) ----------------------------------

  // A keyed `has`, which the residency tests run over their inputs. The
  // keyed read of a corrupt blob, and the writes to a frozen input, are
  // runner protocol corpus cases (east/test/runner_corpus.spec.ts).
  'paged_has.beast2': encodeEastIR(
    East.function([IntStringDict], BooleanType, (_$, d) => d.has(5n)).toIR(),
  ),

  // ---- What a lazy read came to (#1033) ---------------------------------

  // An operation the pager cannot serve — `toArray` — which decodes a lazily
  // opened input whole, once: the verbose account says what that came to.
  'paged_hydrate.beast2': encodeEastIR(
    East.function([IntStringDict], IntegerType, (_$, d) => d.toArray(($, value, _key) => value).size()).toIR(),
  ),

  // 200 keyed reads alternating between keys 0 and 159000, the first and the
  // last segment of the wide table the tests write: over a pager that keeps
  // one segment, each read decodes its segment again, which the verbose
  // account says.
  'paged_scatter.beast2': encodeEastIR(
    East.function([IntStringDict], IntegerType, ($, d) => {
      const hits = $.let(0n);
      $.for(East.Array.range(0n, 200n), ($, i) => {
        $.if(d.has(i.remainder(2n).multiply(159_000n)), ($) => {
          $.assign(hits, hits.add(1n));
        });
      });
      return hits;
    }).toIR(),
  ),

  // The collapsed shape gate: a nested-container element type opens lazily
  // AND frozen, so the write through a read-out element must raise the
  // uniform copy-first error instead of landing.
  'paged_nested_mutate.beast2': encodeEastIR(
    East.function(
      [DictType(IntegerType, StructType({ xs: ArrayType(IntegerType) }))],
      IntegerType,
      ($, d) => {
        const row = $.let(d.get(1n));
        $(row.xs.pushLast(42n));
        $(d.insert(99n, { xs: [] }));
        return d.get(1n).xs.size();
      },
    ).toIR(),
  ),
  'paged_nested.beast2': segmented(
    DictType(IntegerType, StructType({ xs: ArrayType(IntegerType) })),
    2,
    [[1n, { xs: [1n, 2n] }], [2n, { xs: [] }], [3n, { xs: [3n] }]],
    (chunk) => new SortedMap(chunk, intCmp),
  ),

  // ---- The lifeline (#770) ----------------------------------------------

  // One emission, then a loop that never ends, which only the
  // exit-with-parent watcher stops.
  'emit_spin.beast2': encodeEastIR(
    East.function([emitInt], NullType, ($, emit) => {
      $(emit(1n));
      const turns = $.let(0n);
      $.while(true, ($) => {
        $.assign(turns, turns.add(1n));
      });
    }).toIR(),
  ),

  // The unit that runs it, its one element going to a set output. Its paths
  // are relative, so the unit runs wherever it is copied beside the program.
  // The sink creates the output directory before the program runs, so the
  // directory's appearance is the sign the runner is up.
  'lifeline_unit.beast2': encodeUnit({
    work: variant('run', {
      program: 'emit_spin.beast2',
      inputs: [],
      output: variant('set', 'lifeline_output'),
      decode: variant('lazy', null),
    }),
    platforms: [],
    threads: 1n,
    fetch: false,
    result: 'lifeline_result.beast2',
  }),

  // ---- exec -v (#1004) --------------------------------------------------

  // The keyed `has` run as a unit, over one input beside it, which a test
  // writes as a manifest directory — the form e3 stages a collection input
  // in. Its paths are relative, like the lifeline unit's.
  'paged_has_unit.beast2': encodeUnit({
    work: variant('run', {
      program: 'paged_has.beast2',
      inputs: ['paged_has_table.beast2'],
      output: variant('value', 'paged_has_output.beast2'),
      decode: variant('lazy', null),
    }),
    platforms: [],
    threads: 1n,
    fetch: false,
    result: 'paged_has_result.beast2',
  }),

  // ---- A unit given no platform (#1031) ---------------------------------

  // A program calling east-node-std's `console_log`, by the name it declares
  // it under, and the unit that runs it given no platform package. A runner
  // loads none, so the program fails, naming it: e3 lets a reader run a
  // one-shot on such a unit. Its paths are relative, like the lifeline
  // unit's.
  'platform_call.beast2': (() => {
    const consoleLog = East.platform('console_log', [StringType], NullType);
    return encodeEastIR(
      East.function([], IntegerType, ($) => {
        const message = $.const('called');
        $(consoleLog(message));
        return 1n;
      }).toIR(),
    );
  })(),
  'platform_call_unit.beast2': encodeUnit({
    work: variant('run', {
      program: 'platform_call.beast2',
      inputs: [],
      output: variant('value', 'platform_call_output.beast2'),
      decode: variant('lazy', null),
    }),
    platforms: [],
    threads: 1n,
    fetch: false,
    result: 'platform_call_result.beast2',
  }),

  // ---- Profiling (#1271) -----------------------------------------------

  // A helper called 3 times, each call logging through east-node-std's
  // `console_log`: the platform function is a profile entry of its own,
  // placed by the call that reached it, beside the helper's.
  'profile_platform.beast2': (() => {
    const consoleLog = East.platform('console_log', [StringType], NullType);
    const step = East.function([IntegerType], IntegerType, ($, x) => {
      $(consoleLog('step'));
      return x.add(1n);
    });
    return encodeEastIR(
      East.function([], IntegerType, ($) => {
        const acc = $.let(0n);
        $.for(East.Array.range(0n, 3n), ($, _i) => {
          $.assign(acc, step(acc));
        });
        return acc;
      }).toIR(),
    );
  })(),

  // The helper program run as a unit, for `exec --profile`. Its paths are
  // relative, so the unit runs wherever it is copied beside the program.
  'profile_unit.beast2': encodeUnit({
    work: variant('run', {
      program: 'profile_calls.beast2',
      inputs: [],
      output: variant('value', 'profile_output.beast2'),
      decode: variant('lazy', null),
    }),
    platforms: [],
    threads: 1n,
    fetch: false,
    result: 'profile_result.beast2',
  }),

  // ---- A result nested too deeply to write (#2106) ----------------------

  // A linked list of as many nodes as its input says, three levels each: past
  // some length no format holds one, and the runner must say so.
  'deep_list.beast2': (() => {
    const List = RecursiveType((self) =>
      VariantType({ cons: StructType({ head: IntegerType, tail: self }), nil: NullType }),
    );
    return encodeEastIR(
      East.function([IntegerType], List, ($, n) => {
        const list = $.let(variant('nil', null), List);
        $.for(East.Array.range(0n, n), ($, i) => {
          $.assign(list, variant('cons', { head: i, tail: list }));
        });
        return list;
      }).toIR(),
    );
  })(),

  // ---- A unit's type (#2162) --------------------------------------------

  // The whole of it, as the element type of an empty array: a unit's own file
  // names only what the unit holds, and east-py's tests write units of kinds no
  // fixture is.
  'unit_type.beast2': encodeBeast2For(ArrayType(UnitType))([]),
};

for (const dir of targets) {
  mkdirSync(dir, { recursive: true });
  for (const [name, data] of Object.entries(fixtures)) {
    writeFileSync(join(dir, name), data);
    console.log(`wrote ${join(dir, name)} (${data.length} bytes)`);
  }
}
