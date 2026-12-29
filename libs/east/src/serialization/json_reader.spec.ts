/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  ArrayType,
  BlobType,
  BooleanType,
  DateTimeType,
  DictType,
  FloatType,
  IntegerType,
  MatrixType,
  NullType,
  OptionType,
  RecursiveType,
  SetType,
  StringType,
  StructType,
  VariantType,
  VectorType,
} from "../types.js";
import { none, some, variant } from "../containers/variant.js";
import { SortedMap } from "../containers/sortedmap.js";
import { SortedSet } from "../containers/sortedset.js";
import { matrix } from "../containers/matrix.js";
import { isFrozenValue } from "../frozen.js";
import { encodeJSONFor } from "./json.js";
import {
  AsyncJsonReader,
  JsonReadError,
  JsonReader,
  decodeJsonElementsFor,
  decodeJsonValueFor,
} from "./json_reader.js";

const enc = new TextEncoder();

function* oneByteChunks(bytes: Uint8Array): Generator<Uint8Array> {
  for (let i = 0; i < bytes.length; i++) {
    yield bytes.subarray(i, i + 1);
  }
}

async function* asyncOneByteChunks(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < bytes.length; i++) {
    await Promise.resolve();
    yield bytes.subarray(i, i + 1);
  }
}

async function collectAsync<T>(gen: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) out.push(item);
  return out;
}

describe("JsonReader / AsyncJsonReader / decodeJsonElementsFor / decodeJsonValueFor", () => {
  test("JsonReader reads root array and path-navigated array across 1-byte chunks", () => {
    const RowType = StructType({ id: IntegerType, label: StringType });
    const bytes = enc.encode(
      '{"meta":{"big":[1,2,3,"skip\\u0020me"],"ok":true},"items":[{"id":"1","label":"😀"},{"id":"2","label":"two"}],"tail":null}',
    );
    const reader = JsonReader.open(oneByteChunks(bytes), "/items");
    const rows: unknown[] = [];
    try {
      while (reader.more()) {
        rows.push(reader.next(RowType));
      }
    } finally {
      reader.close();
    }
    assert.deepEqual(rows, [
      { id: 1n, label: "😀" },
      { id: 2n, label: "two" },
    ]);
  });

  test("AsyncJsonReader reads Array, Set, Dict<String, V>, and Dict<Integer, V> across 1-byte chunks", async () => {
    const arrBytes = enc.encode('["10", "20", "30"]');
    assert.deepEqual(
      await collectAsync(decodeJsonElementsFor(ArrayType(IntegerType))(asyncOneByteChunks(arrBytes))),
      [10n, 20n, 30n],
    );

    const setBytes = enc.encode('["a", "b", "c"]');
    assert.deepEqual(
      await collectAsync(decodeJsonElementsFor(SetType(StringType))(asyncOneByteChunks(setBytes))),
      ["a", "b", "c"],
    );

    const strDictBytes = enc.encode('[{"key":"x","value":"1"},{"key":"y","value":"2"}]');
    assert.deepEqual(
      await collectAsync(decodeJsonElementsFor(DictType(StringType, IntegerType))(asyncOneByteChunks(strDictBytes))),
      [["x", 1n], ["y", 2n]],
    );

    const intDictBytes = enc.encode('[{"key":"1","value":"one"},{"key":"2","value":"two"}]');
    assert.deepEqual(
      await collectAsync(decodeJsonElementsFor(DictType(IntegerType, StringType))(asyncOneByteChunks(intDictBytes))),
      [[1n, "one"], [2n, "two"]],
    );
  });

  test("decodeJsonElementsFor rejects object input for Array/Set/Dict and rejects non-collection types", async () => {
    assert.throws(
      () => decodeJsonElementsFor(StructType({ a: IntegerType }) as any),
      /Array, Set or Dict/,
    );

    await assert.rejects(
      async () => collectAsync(decodeJsonElementsFor(DictType(StringType, IntegerType))([enc.encode('{}')])),
      (err: unknown) => err instanceof JsonReadError && /expected an array/.test(err.message),
    );

    await assert.rejects(
      async () => collectAsync(decodeJsonElementsFor(ArrayType(IntegerType))([enc.encode('{}')])),
      (err: unknown) => err instanceof JsonReadError && /expected an array/.test(err.message),
    );
  });

  test("decodeJsonElementsFor and decodeJsonValueFor reject trailing tokens", async () => {
    await assert.rejects(
      async () => collectAsync(decodeJsonElementsFor(ArrayType(IntegerType))([enc.encode('["1", "2"] 3')])),
      (err: unknown) => err instanceof JsonReadError && /expected end of document/.test(err.message),
    );

    await assert.rejects(
      async () => collectAsync(
        decodeJsonElementsFor(DictType(StringType, IntegerType))([enc.encode('[{"key":"a","value":"1"}] true')]),
      ),
      (err: unknown) => err instanceof JsonReadError && /expected end of document/.test(err.message),
    );

    await assert.rejects(
      async () => decodeJsonValueFor(IntegerType)([enc.encode('"42" extra')]),
      (err: unknown) => err instanceof JsonReadError && /expected end of document/.test(err.message),
    );
  });

  test("what follows a whole document is named with the byte it starts at, however the bytes arrive", async () => {
    const doc = enc.encode(' "é"\n  true ');
    const message = "expected end of document, got a boolean at byte 8";
    await assert.rejects(async () => decodeJsonValueFor(StringType)([doc]), { name: "JsonReadError", message });
    await assert.rejects(async () => decodeJsonValueFor(StringType)(asyncOneByteChunks(doc)), { name: "JsonReadError", message });
  });

  test("what follows a container that is the whole document is refused in whatever order it is asked for, however the bytes arrive", async () => {
    const EntryType = StructType({ key: StringType, value: IntegerType });
    const followed: [typeof IntegerType | typeof EntryType, string, string][] = [
      [IntegerType, '["1"]\n["2"]', "expected end of document, got an array at byte 6"],
      [IntegerType, '["1"] and so on', 'expected end of document, got "a" at byte 6'],
      [IntegerType, '["1"]]', 'expected end of document, got "]" at byte 5'],
      [EntryType, '{"a":"1"}{"b":"2"}', "expected end of document, got an object at byte 9"],
      [EntryType, '{"a":"1"} }', 'expected end of document, got "}" at byte 10'],
    ];
    for (const [type, doc, message] of followed) {
      const refusal = { name: "JsonReadError", message };
      // Every order in which `more` and `next` can be asked four times.
      for (let order = 0; order < 16; order++) {
        const plain = JsonReader.open(oneByteChunks(enc.encode(doc)));
        const waiting = await AsyncJsonReader.open(asyncOneByteChunks(enc.encode(doc)));
        plain.next(type);
        await waiting.next(type);
        for (let call = 0; call < 4; call++) {
          if ((order >> call) & 1) {
            assert.throws(() => plain.next(type), refusal);
            await assert.rejects(async () => waiting.next(type), refusal);
          } else {
            assert.throws(() => plain.more(), refusal);
            await assert.rejects(async () => waiting.more(), refusal);
          }
        }
        plain.close();
        await waiting.close();
      }
    }
  });

  test("a container is done where only white space follows it, or where it is not the whole document", async () => {
    for (const [doc, pointer, message] of [
      ['["1"] \n\t\r ', "", "the reader is exhausted"],
      ['{"data":["1"],"meta":2} and so on', "/data", "/data: the reader is exhausted"],
    ] as const) {
      const exhausted = { name: "JsonReadError", message };
      const plain = JsonReader.open(oneByteChunks(enc.encode(doc)), pointer);
      const waiting = await AsyncJsonReader.open(asyncOneByteChunks(enc.encode(doc)), pointer);
      assert.equal(plain.next(IntegerType), 1n);
      assert.equal(await waiting.next(IntegerType), 1n);
      assert.throws(() => plain.next(IntegerType), exhausted);
      await assert.rejects(async () => waiting.next(IntegerType), exhausted);
      for (let call = 0; call < 2; call++) {
        assert.equal(plain.more(), false);
        assert.equal(await waiting.more(), false);
      }
      plain.close();
      await waiting.close();
    }
  });

  test("a look for the end of the document that white space past the limit cuts short is taken up again", async () => {
    const doc = enc.encode(`["1"]${" ".repeat(100)}["2"]`);
    const limit = { name: "JsonReadError", message: "value exceeds maximum size of 60 bytes" };
    const refusal = { name: "JsonReadError", message: "expected end of document, got an array at byte 105" };
    const plain = JsonReader.open(oneByteChunks(doc), "", { maxSkipBytes: 60 });
    const waiting = await AsyncJsonReader.open(asyncOneByteChunks(doc), "", { maxSkipBytes: 60 });
    assert.equal(plain.next(IntegerType), 1n);
    assert.equal(await waiting.next(IntegerType), 1n);
    assert.throws(() => plain.more(), limit);
    await assert.rejects(async () => waiting.more(), limit);
    // Neither says that the document has ended: the rest of it is looked at.
    assert.throws(() => plain.more(), refusal);
    await assert.rejects(async () => waiting.next(IntegerType), refusal);
    plain.close();
    await waiting.close();
  });

  test("a limit met at the closing bracket itself leaves the end of the document to be looked for", async () => {
    // Three spaces are all the limit allows, so the bracket after them is over it.
    const limit = { name: "JsonReadError", message: "value exceeds maximum size of 3 bytes" };
    const refusal = { name: "JsonReadError", message: "expected end of document, got an array at byte 8" };
    for (const [doc, followed] of [['["1"   ]', false], ['["1"   ]["2"]', true]] as const) {
      const plain = JsonReader.open(oneByteChunks(enc.encode(doc)), "", { maxElementBytes: 3 });
      const waiting = await AsyncJsonReader.open(asyncOneByteChunks(enc.encode(doc)), "", { maxElementBytes: 3 });
      assert.equal(plain.next(IntegerType), 1n);
      assert.equal(await waiting.next(IntegerType), 1n);
      assert.throws(() => plain.more(), limit);
      await assert.rejects(async () => waiting.more(), limit);
      for (let call = 0; call < 2; call++) {
        if (followed) {
          assert.throws(() => plain.more(), refusal);
          await assert.rejects(async () => waiting.more(), refusal);
        } else {
          assert.equal(plain.more(), false);
          assert.equal(await waiting.more(), false);
        }
      }
      plain.close();
      await waiting.close();
    }
  });

  test("a look for the end of the document that a failed read cuts short is taken up again", async () => {
    // A source whose second read fails once and can be made again.
    const reads = (...texts: string[]): () => IteratorResult<Uint8Array, undefined> => {
      let read = 0;
      let failed = false;
      return () => {
        if (read === 1 && !failed) {
          failed = true;
          throw new Error("the read failed");
        }
        const text = texts[read++];
        return text === undefined ? { value: undefined, done: true } : { value: enc.encode(text), done: false };
      };
    };
    const refusal = { name: "JsonReadError", message: "expected end of document, got an array at byte 6" };

    const plain = JsonReader.open({ [Symbol.iterator]: () => ({ next: reads('["1"]', " ", '["2"]') }) });
    assert.equal(plain.next(IntegerType), 1n);
    assert.throws(() => plain.more(), /the read failed/);
    assert.throws(() => plain.more(), refusal);
    plain.close();

    const next = reads('["1"]', " ", '["2"]');
    const waiting = await AsyncJsonReader.open({ [Symbol.asyncIterator]: () => ({ next: async () => next() }) });
    assert.equal(await waiting.next(IntegerType), 1n);
    await assert.rejects(async () => waiting.more(), /the read failed/);
    await assert.rejects(async () => waiting.next(IntegerType), refusal);
    await waiting.close();

    const ended = JsonReader.open({ [Symbol.iterator]: () => ({ next: reads('["1"]', " ") }) });
    assert.equal(ended.next(IntegerType), 1n);
    assert.throws(() => ended.more(), /the read failed/);
    assert.equal(ended.more(), false);
    ended.close();
  });

  test("the last more of a whole document waits for its source to end", async () => {
    let end = (): void => {};
    const open = new Promise<void>((resolve) => { end = resolve; });
    async function* source(): AsyncGenerator<Uint8Array> {
      yield enc.encode('["1"]');
      await open;
    }
    const reader = await AsyncJsonReader.open(source());
    assert.equal(await reader.next(IntegerType), 1n);
    let answered = false;
    const more = reader.more().then((answer) => {
      answered = true;
      return answer;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(answered, false);
    end();
    assert.equal(await more, false);
    await reader.close();
  });

  test("a reader in front of a value reads several in turn, a document a line", async () => {
    const lines = enc.encode('"1"\n"2"\n"3"\n');
    const plain = JsonReader.openValue(oneByteChunks(lines));
    const waiting = await AsyncJsonReader.openValue(asyncOneByteChunks(lines));
    for (const value of [1n, 2n, 3n]) {
      assert.equal(plain.readValue(IntegerType), value);
      assert.equal(await waiting.readValue(IntegerType), value);
    }
    plain.expectEnd();
    await waiting.expectEnd();
    plain.close();
    await waiting.close();
  });

  test("rejects split invalid UTF-8 sequence 0xC2 'a' 0x80 (value, object key, and skipped string)", async () => {
    // ["\xc2a\x80"]
    const badVal = new Uint8Array([0x5b, 0x22, 0xc2, 0x61, 0x80, 0x22, 0x5d]);
    await assert.rejects(
      async () => collectAsync(decodeJsonElementsFor(ArrayType(StringType))(asyncOneByteChunks(badVal))),
      (err: unknown) => err instanceof JsonReadError && /UTF-8/.test(err.message),
    );

    // {"\xc2a\x80":1} read as Struct (invalid UTF-8 in object key)
    const badKey = new Uint8Array([0x7b, 0x22, 0xc2, 0x61, 0x80, 0x22, 0x3a, 0x31, 0x7d]);
    await assert.rejects(
      async () => decodeJsonValueFor(StructType({ a: IntegerType }))(asyncOneByteChunks(badKey)),
      (err: unknown) => err instanceof JsonReadError && /UTF-8/.test(err.message),
    );

    // {"skip":"\xc2a\x80","items":["1"]}
    const badSkip = new Uint8Array([
      ...enc.encode('{"skip":"'),
      0xc2, 0x61, 0x80,
      ...enc.encode('","items":["1"]}'),
    ]);
    assert.throws(
      () => JsonReader.open(oneByteChunks(badSkip), "/items"),
      (err: unknown) => err instanceof JsonReadError && /UTF-8/.test(err.message),
    );
  });

  test("preserves U+FEFF inside JSON strings (raw UTF-8 BOM bytes and \\uFEFF escape)", async () => {
    const rawBomInStr = new Uint8Array([
      0x5b, 0x22, 0xef, 0xbb, 0xbf, 0x68, 0x69, 0x22, 0x2c,
      ...enc.encode('"\\uFEFFyo"]'),
    ]);
    const items = await collectAsync(
      decodeJsonElementsFor(ArrayType(StringType))(asyncOneByteChunks(rawBomInStr)),
    );
    assert.deepEqual(items, ["\uFEFFhi", "\uFEFFyo"]);
  });

  test("Recursive types decode deeply nested trees without inflating depth for Recursive wrappers", async () => {
    const TreeType = RecursiveType((self) =>
      StructType({
        v: IntegerType,
        next: OptionType(self),
      }),
    );

    // 1500 levels of Struct (1500 <= MAX_DEPTH 2048), which would exceed 2048 if Recursive
    // or flat Option wrappers incremented depth — also verifies heap-stack safety without stack overflow.
    let json = '{"v":"0","next":null}';
    for (let i = 1; i <= 1500; i++) {
      json = `{"v":"${i}","next":${json}}`;
    }
    const decoded = await decodeJsonValueFor(TreeType)([enc.encode(json)]);
    let cur: any = decoded;
    for (let i = 1500; i >= 1; i--) {
      assert.equal(cur.v, BigInt(i));
      assert.equal(cur.next.type, "some");
      cur = cur.next.value;
    }
    assert.equal(cur.v, 0n);
    assert.equal(cur.next.type, "none");

    // 2060-level nested tree exceeds MAX_DEPTH (2048).
    let deepJson = '{"v":"0","next":null}';
    for (let i = 1; i <= 2060; i++) {
      deepJson = `{"v":"${i}","next":${deepJson}}`;
    }
    await assert.rejects(
      async () => decodeJsonValueFor(TreeType)([enc.encode(deepJson)]),
      (err: unknown) => err instanceof JsonReadError && /document nests deeper than 2048/.test(err.message),
    );
  });

  test("frozen: true deeply freezes every decoded value without freezing global none", async () => {
    const FullType = StructType({
      n: NullType,
      b: BooleanType,
      i: IntegerType,
      f: FloatType,
      s: StringType,
      d: DateTimeType,
      blob: BlobType,
      optSome: OptionType(IntegerType),
      optNone: OptionType(IntegerType),
      arr: ArrayType(IntegerType),
      set: SetType(StringType),
      dict: DictType(StringType, IntegerType),
      vec: VectorType(FloatType),
      mat: MatrixType(FloatType),
      v: VariantType({ ok: StructType({ x: IntegerType }) }),
    });

    const sample = {
      n: null,
      b: true,
      i: 7n,
      f: 2.5,
      s: "hi",
      d: new Date("2025-05-01T12:00:00.000Z"),
      blob: new Uint8Array([1, 2, 3]),
      optSome: some(9n),
      optNone: none,
      arr: [1n, 2n],
      set: new SortedSet(["a", "b"]),
      dict: new SortedMap([["k", 3n]]),
      vec: new Float64Array([1.5, 2.5]),
      mat: matrix(new Float64Array([3.5, 4.5]), 1, 2),
      v: variant("ok", { x: 11n }),
    };

    const payload = encodeJSONFor(FullType)(sample as any);
    const val = await decodeJsonValueFor(FullType, { frozen: true })(asyncOneByteChunks(payload));

    assert.ok(Object.isFrozen(val));
    assert.ok(Object.isFrozen(val.d));
    assert.ok(isFrozenValue(val.blob));
    assert.ok(Object.isFrozen(val.optSome));
    assert.ok(Object.isFrozen(val.optNone));
    assert.equal(Object.isFrozen(none), false);
    assert.ok(Object.isFrozen(val.arr));
    assert.ok(isFrozenValue(val.set));
    assert.ok(val.set instanceof SortedSet);
    assert.ok(isFrozenValue(val.dict));
    assert.ok(val.dict instanceof SortedMap);
    assert.ok(isFrozenValue(val.vec));
    assert.ok(Object.isFrozen(val.mat));
    assert.ok(isFrozenValue(val.mat.data));
    assert.ok(Object.isFrozen(val.v));
    assert.ok(Object.isFrozen(val.v.value));
    assert.deepEqual(val.optSome, some(9n));
    assert.deepEqual(val.v, variant("ok", { x: 11n }));
  });

  test("enforces maxElementBytes and maxSkipBytes incrementally without draining stream", async () => {
    let pulled = 0;
    async function* hugeStringStream(): AsyncGenerator<Uint8Array> {
      yield enc.encode('["');
      for (let i = 0; i < 1000; i++) {
        pulled++;
        yield enc.encode("aaaaaaaaaa"); // 10 bytes per chunk
      }
      yield enc.encode('"]');
    }

    await assert.rejects(
      async () => collectAsync(decodeJsonElementsFor(ArrayType(StringType), { maxElementBytes: 50 })(hugeStringStream())),
      (err: unknown) => err instanceof JsonReadError && /maxElementBytes|maximum/.test(err.message),
    );
    assert.ok(pulled < 20, `expected early stop, pulled ${pulled} chunks`);

    let skipPulled = 0;
    async function* hugePrefixStream(): AsyncGenerator<Uint8Array> {
      yield enc.encode('{"skip":"');
      for (let i = 0; i < 1000; i++) {
        skipPulled++;
        yield enc.encode("bbbbbbbbbb");
      }
      yield enc.encode('","items":["1"]}');
    }

    await assert.rejects(
      async () => AsyncJsonReader.open(hugePrefixStream(), "/items", { maxSkipBytes: 50 }),
      (err: unknown) => err instanceof JsonReadError && /maxSkipBytes|maximum/.test(err.message),
    );
    assert.ok(skipPulled < 20, `expected early stop on skip, pulled ${skipPulled} chunks`);
  });

  test("AbortSignalLike aborts pre-aborted and mid-stream, and early break closes iterator", async () => {
    const preAborted = { aborted: true, reason: new Error("pre-aborted") };
    await assert.rejects(
      async () => decodeJsonValueFor(IntegerType, { signal: preAborted })([enc.encode('"1"')]),
      /pre-aborted/,
    );

    const sig = { aborted: false, reason: new Error("cancelled-mid") };
    let closed = false;
    async function* tracked(): AsyncGenerator<Uint8Array> {
      try {
        yield enc.encode('["1",');
        yield enc.encode('"2",');
        sig.aborted = true;
        yield enc.encode('"3"]');
      } finally {
        closed = true;
      }
    }

    const got: bigint[] = [];
    await assert.rejects(async () => {
      for await (const x of decodeJsonElementsFor(ArrayType(IntegerType), { signal: sig })(tracked())) {
        got.push(x);
      }
    }, /cancelled-mid/);
    assert.deepEqual(got, [1n, 2n]);
    assert.equal(closed, true);

    let breakClosed = false;
    async function* breakStream(): AsyncGenerator<Uint8Array> {
      try {
        yield enc.encode('["1", "2", "3", "4"]');
      } finally {
        breakClosed = true;
      }
    }
    for await (const x of decodeJsonElementsFor(ArrayType(IntegerType))(breakStream())) {
      assert.equal(x, 1n);
      break;
    }
    assert.equal(breakClosed, true);
  });

  test("close errors during unwinding never mask the primary JsonReadError", async () => {
    const iterable: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]() {
        let sent = false;
        return {
          async next() {
            if (!sent) {
              sent = true;
              return { value: enc.encode('["1", "bad"]'), done: false };
            }
            return { value: undefined as any, done: true };
          },
          async return() {
            throw new Error("secondary close failure");
          },
        };
      },
    };

    await assert.rejects(
      async () => collectAsync(decodeJsonElementsFor(ArrayType(IntegerType))(iterable)),
      (err: unknown) => err instanceof JsonReadError,
    );
  });

  test("closed JsonReader and AsyncJsonReader stop yielding buffered elements", async () => {
    const syncReader = JsonReader.openText('["1", "2", "3"]');
    assert.equal(syncReader.more(), true);
    assert.equal(syncReader.next(IntegerType), 1n);
    syncReader.close();
    assert.equal(syncReader.more(), false);
    assert.throws(() => syncReader.next(IntegerType), JsonReadError);
    assert.throws(() => syncReader.readValue(IntegerType), JsonReadError);
    assert.throws(() => syncReader.expectEnd(), JsonReadError);

    const asyncReader = await AsyncJsonReader.open([enc.encode('["1", "2", "3"]')]);
    assert.equal(await asyncReader.more(), true);
    assert.equal(await asyncReader.next(IntegerType), 1n);
    await asyncReader.close();
    assert.equal(await asyncReader.more(), false);
    await assert.rejects(async () => asyncReader.next(IntegerType), JsonReadError);
    await assert.rejects(async () => asyncReader.readValue(IntegerType), JsonReadError);
    await assert.rejects(async () => asyncReader.expectEnd(), JsonReadError);
  });

  test("sync JsonReader.open preserves primary JsonReadError when iterator.return() throws", () => {
    const badClose: Iterable<Uint8Array> = {
      [Symbol.iterator]() {
        let sent = false;
        return {
          next() {
            if (!sent) {
              sent = true;
              return { value: enc.encode("123"), done: false };
            }
            return { value: undefined as any, done: true };
          },
          return() {
            throw new Error("secondary sync close failure");
          },
        };
      },
    };
    assert.throws(
      () => JsonReader.open(badClose, ""),
      (err: unknown) => err instanceof JsonReadError && /expected an array or object/.test(err.message),
    );
  });

  test("AbortSignalLike aborts mid-chunk without draining remaining elements from one chunk", async () => {
    const sig = { aborted: false, reason: new Error("mid-chunk-stop") };
    const singleChunk = enc.encode('["1","2","3","4","5"]');
    const got: bigint[] = [];
    await assert.rejects(async () => {
      for await (const x of decodeJsonElementsFor(ArrayType(IntegerType), { signal: sig })([singleChunk])) {
        got.push(x);
        sig.aborted = true;
      }
    }, /mid-chunk-stop/);
    assert.deepEqual(got, [1n]);
  });

  test("unfrozen flat Option null returns fresh variant distinct from global none singleton", async () => {
    const T = StructType({ opt: OptionType(IntegerType) });
    const decoded = await decodeJsonValueFor(T)([enc.encode('{"opt":null}')]);
    assert.deepEqual(decoded.opt, none);
    assert.notEqual(decoded.opt, none);
  });

  test("Dict and Matrix MAX_DEPTH matches east-c without counting DictEntry/MatrixRow wrappers", async () => {
    // Use a small RecursiveType so toEastTypeValue stays O(1) stack depth on every OS
    // (macOS arm64 has a smaller V8 call stack than Linux), while the JSON document hits
    // exact MAX_DEPTH (2048): 2046 Structs + 1 Matrix + 0 MatrixRow + 1 Float = 2048.
    const MatTree = RecursiveType((self) =>
      StructType({
        mat: OptionType(MatrixType(FloatType)),
        next: OptionType(self),
      }),
    );
    let matJson = '{"mat":[[1.5]],"next":null}';
    for (let i = 1; i < 2046; i++) {
      matJson = `{"mat":null,"next":${matJson}}`;
    }
    const matVal = await decodeJsonValueFor(MatTree)([enc.encode(matJson)]);
    assert.ok(typeof matVal === "object" && matVal !== null);

    // One more level (2047 Structs + 1 Matrix + 1 Float = 2049) must exceed MAX_DEPTH.
    const tooDeepMat = `{"mat":null,"next":${matJson}}`;
    await assert.rejects(
      async () => decodeJsonValueFor(MatTree)([enc.encode(tooDeepMat)]),
      (err: unknown) => err instanceof JsonReadError && /document nests deeper than 2048/.test(err.message),
    );

    // Recursive Dict: each Dict level adds 1 depth (DictEntry does not add an extra level).
    // 1500 nested Dicts => 1501 Dicts + leaf null <= 2048; would fail at ~1024 if DictEntry counted.
    const RecDict = RecursiveType((self) => DictType(StringType, OptionType(self)));
    let dictJson = '[{"key":"k","value":null}]';
    for (let i = 0; i < 1500; i++) {
      dictJson = `[{"key":"k","value":${dictJson}}]`;
    }
    const dictVal = await decodeJsonValueFor(RecDict)([enc.encode(dictJson)]);
    assert.ok(dictVal instanceof SortedMap);
  });

  test("long pointer and missing member names clip at 200 code points like east-c", () => {
    const longName = "a".repeat(250);
    assert.throws(
      () => JsonReader.openText("{}", longName),
      (err: unknown) => err instanceof JsonReadError
        && err.message.includes(`"${"a".repeat(200)}…"`),
    );
    assert.throws(
      () => JsonReader.openText("{}", `/${longName}`),
      (err: unknown) => err instanceof JsonReadError
        && err.message === `no member "${"a".repeat(200)}…"`,
    );
    assert.throws(
      () => JsonReader.openText("[]", `/${longName}`),
      (err: unknown) => err instanceof JsonReadError
        && err.message === `expected an array index, got "${"a".repeat(200)}…"`,
    );
  });
});
