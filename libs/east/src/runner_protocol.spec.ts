/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `unitOutcomeReport`: the lines a host writes to a unit's stderr for how the
 * unit ended. east-c and east-py write the same lines themselves, which the
 * runner corpus holds each to (`test/runner_corpus.spec.ts`), as it does to
 * the status `unitExitCode` gives. `unitSteps`: a unit's work as the steps a
 * runner does. And `encodeUnit`: the bytes of a task's and a call's units, which
 * a runner of an earlier release reads too.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  StructType, UnitOutputType, UnitStepType, UnitType, VariantType, decodeBeast2For, encodeBeast2For, encodeUnit, equalFor, none, some,
  unitExitCode, unitOutcomeReport, unitSteps, variant, type Unit, type UnitDecode, type UnitOutcome, type UnitOutput, type UnitStep, type UnitWork,
} from "./index.js";

const LOCATIONS = [
  { filename: "src/fold.ts", line: 12n, column: 7n },
  { filename: "src/totals.ts", line: 340n, column: 1n },
];

describe("unitSteps", () => {
  const merge: UnitStep = variant("merge", { parts: ["a.beast2"], range: none, output: variant("set", "out") });
  const patch: UnitStep = variant("patch", { jobs: [] });

  it("is the one step a unit of one kind of work is, and each of a unit's steps in order", () => {
    assert.deepEqual(unitSteps(merge), [merge]);
    assert.deepEqual(unitSteps(variant("steps", [merge, patch])), [merge, patch]);
    assert.deepEqual(unitSteps(variant("steps", [])), []);
  });
});

describe("encodeUnit", () => {
  const unitOf = (work: UnitWork): Unit => ({ work, platforms: ["east-node-std"], threads: 1n, fetch: false, result: "result.beast2" });
  const run = (output: UnitOutput, decode: UnitDecode = variant("lazy", null)): Unit =>
    unitOf(variant("run", { program: "program.beast2", inputs: ["input.beast2"], output, decode }));
  const merge = (output: UnitOutput, range: Extract<UnitStep, { type: "merge" }>["value"]["range"] = none): Unit =>
    unitOf(variant("merge", { parts: ["a.beast2", "b.beast2"], range, output }));
  const set: UnitOutput = variant("set", "out");
  const dict: UnitOutput = variant("dict", { dir: "out", merge: some("merge.beast2") });
  const fold: UnitOutput = variant("fold", { path: "out.beast2", zero: "zero.beast2", combine: "combine.beast2" });

  // Every kind of unit a task or a call is, and the bytes of each. A runner of
  // any release after 1.0.147 reads these, so none of them changes: *Frozen
  // wires*, docs/conventions/WIRE_MIGRATION.md. A bump of BEAST2_WRITE_VERSION
  // alone changes the bytes of them all, and they are then taken anew
  const frozen: readonly (readonly [name: string, unit: Unit, base64: string])[] = [
    ["a run that returns a value, its inputs decoded whole", run(variant("value", "out.beast2"), variant("whole", null)),
      "iUVhc3QNCgUArQEKCwcBCgEIBgVhcnJheQAHY2hhbmdlcwAEZGljdAAEZm9sZAADc2V0AAV2YWx1ZQEACAIEbGF6eQAFd2hvbGUECQQHcHJvZ3JhbQEGaW5wdXRzAgZvdXRwdXQDBmRlY29kZQUIBAZpbnRha2UABW1lcmdlAAVwYXRjaAADcnVuBgIECQUEd29yawcJcGxhdGZvcm1zAgd0aHJlYWRzCAVmZXRjaAkGcmVzdWx0AQEAAU46Y+YrKMpPL0rM1UtKTSwuMWJg5MnMKygtgXFZufLhHEYGRl4QQzcvPyVVt7gkhYGJgbcotbg0B6YCAA=="],
    ["a run that emits an array", run(variant("array", "out")),
      "iUVhc3QNCgUAhQEKCwcBCgEIAQVhcnJheQEACAEEbGF6eQQJBAdwcm9ncmFtAQZpbnB1dHMCBm91dHB1dAMGZGVjb2RlBQgEBmludGFrZQAFbWVyZ2UABXBhdGNoAANydW4GAgQJBQR3b3JrBwlwbGF0Zm9ybXMCB3RocmVhZHMIBWZldGNoCQZyZXN1bHQBAQABRzpj5isoyk8vSszVS0pNLC4xYmDkycwrKC2BcRmY80tLGBgYeUFc3bz8lFTd4pIUBiYG3qLU4tIcmDoA"],
    ["a run that emits a set", run(set),
      "iUVhc3QNCgUAnwEKCwcBCgEIBQVhcnJheQAHY2hhbmdlcwAEZGljdAAEZm9sZAADc2V0AQAIAQRsYXp5BAkEB3Byb2dyYW0BBmlucHV0cwIGb3V0cHV0AwZkZWNvZGUFCAQGaW50YWtlAAVtZXJnZQAFcGF0Y2gAA3J1bgYCBAkFBHdvcmsHCXBsYXRmb3JtcwIHdGhyZWFkcwgFZmV0Y2gJBnJlc3VsdAEBAAFHOmPmKyjKTy9KzNVLSk0sLjFiYOTJzCsoLYFxWZjzS0sYGBh5QVzdvPyUVN3ikhQGJgbeotTi0hyYOgA="],
    ["a run that emits a dict", run(dict),
      "iUVhc3QNCgUAsAEMDQcBCgEIAgRub25lAARzb21lAQkCA2RpcgEFbWVyZ2UDCAMFYXJyYXkAB2NoYW5nZXMABGRpY3QEAAgBBGxhenkGCQQHcHJvZ3JhbQEGaW5wdXRzAgZvdXRwdXQFBmRlY29kZQcIBAZpbnRha2UABW1lcmdlAAVwYXRjaAADcnVuCAIECQUEd29yawkJcGxhdGZvcm1zAgd0aHJlYWRzCgVmZXRjaAsGcmVzdWx0AQEAAVVCY+YrKMpPL0rM1UtKTSwuMWJg5MnMKygtgXGZmPNLSxh5clOL0lNhYgyMvCCGbl5+SqpucUkKAxMDb1FqcWkOTBcA"],
    ["a run that folds", run(fold),
      "iUVhc3QNCgUAsQELDAcBCgEJAwRwYXRoAQR6ZXJvAQdjb21iaW5lAQgEBWFycmF5AAdjaGFuZ2VzAARkaWN0AARmb2xkAwAIAQRsYXp5BQkEB3Byb2dyYW0BBmlucHV0cwIGb3V0cHV0BAZkZWNvZGUGCAQGaW50YWtlAAVtZXJnZQAFcGF0Y2gAA3J1bgcCBAkFBHdvcmsICXBsYXRmb3JtcwIHdGhyZWFkcwkFZmV0Y2gKBnJlc3VsdAEBAAFpSmPmKyjKTy9KzNVLSk0sLjFiYOTJzCsoLYFxmbny4RzuqtSifCibLzk/NykzLxWmjoGRF8TQzctPSdUtLklhYGLgLUotLs2BaQYA"],
    ["a merge of sets", merge(set),
      "iUVhc3QNCgUAiAEKCwcBCgEACAEEbm9uZQMIBQVhcnJheQAHY2hhbmdlcwAEZGljdAAEZm9sZAADc2V0AQkDBXBhcnRzAgVyYW5nZQQGb3V0cHV0BQgCBmludGFrZQAFbWVyZ2UGAgQJBQR3b3JrBwlwbGF0Zm9ybXMCB3RocmVhZHMIBWZldGNoCQZyZXN1bHQBAQAAPT0BAAIIYS5iZWFzdDIIYi5iZWFzdDIAAAQDb3V0AAENZWFzdC1ub2RlLXN0ZAACAA1yZXN1bHQuYmVhc3Qy"],
    ["a merge of dicts over a range", merge(dict, some("range.beast2")),
      "iUVhc3QNCgUAkAEKCwcBCgEIAgRub25lAARzb21lAQkCA2RpcgEFbWVyZ2UDCAMFYXJyYXkAB2NoYW5nZXMABGRpY3QECQMFcGFydHMCBXJhbmdlAwZvdXRwdXQFCAIGaW50YWtlAAVtZXJnZQYCBAkFBHdvcmsHCXBsYXRmb3JtcwIHdGhyZWFkcwgFZmV0Y2gJBnJlc3VsdAEBAAFYQWNkYOJI1EtKTSwuMeJIgjIYGHmKEvPSU6FcJub80hJGntzUIrgQAyMviNbNy09J1S0uSWFgYuAtSi0uzSmBKgAA"],
    ["a merge of folds", merge(fold),
      "iUVhc3QNCgUAmgELDAcBCgEACAEEbm9uZQMJAwRwYXRoAQR6ZXJvAQdjb21iaW5lAQgEBWFycmF5AAdjaGFuZ2VzAARkaWN0AARmb2xkBQkDBXBhcnRzAgVyYW5nZQQGb3V0cHV0BggCBmludGFrZQAFbWVyZ2UHAgQJBQR3b3JrCAlwbGF0Zm9ybXMCB3RocmVhZHMJBWZldGNoCgZyZXN1bHQBAQABX0NjZGDiSNRLSk0sLjHiSIIyGBiYufJLS6A87qrUonwomy85PzcpMy8VppCRF0Tr5uWnpOoWl6QwMDHwFqUWl+bA9AIA"],
  ];
  for (const [name, unit, base64] of frozen) {
    it(`writes ${name} as the bytes an earlier runner reads`, () => {
      assert.equal(Buffer.from(encodeUnit(unit)).toString("base64"), base64,
        "an earlier runner refuses the unit, or reads it otherwise (Frozen wires, docs/conventions/WIRE_MIGRATION.md)");
    });
  }

  it("is read by a runner that lacks every name sorting after what the unit holds, which the whole type is not", () => {
    // As if `value`, `whole` and `steps` had each come with a later release
    const { value: _value, ...outputs } = UnitOutputType.cases;
    const Output = VariantType(outputs);
    const { run: { fields: ran }, merge: { fields: merged }, ...others } = UnitStepType.cases;
    const Earlier = StructType({
      ...UnitType.fields,
      work: VariantType({ ...others, run: StructType({ ...ran, output: Output, decode: VariantType({ lazy: ran.decode.cases.lazy }) }), merge: StructType({ ...merged, output: Output }) }),
    });
    const decode = decodeBeast2For(Earlier);
    for (const unit of [run(set), run(dict), run(fold), merge(set), merge(dict)]) {
      assert.ok(equalFor(UnitType)(decode(encodeUnit(unit)), unit));
      assert.throws(() => decode(encodeBeast2For(UnitType)(unit)), /cannot decode a blob of type/);
    }
    assert.throws(() => decode(encodeUnit(run(variant("value", "out.beast2")))), /cannot decode a blob of type/, "nor is a unit that holds one of them");
  });
});

describe("unitExitCode", () => {
  it("is 0 for a unit that ended ok, 1 for one that failed, and 4 for a patch that was refused, by its base or its delta", () => {
    const outcomes: UnitOutcome[] = [
      variant("ok", null),
      variant("failed", { message: "too many words: 2", locations: [] }),
      variant("conflict", { job: 0n, message: "stock below zero", locations: LOCATIONS }),
      variant("refused", { case: "$conflict", message: "row 7 is not as it was" }),
    ];
    assert.deepEqual(outcomes.map(unitExitCode), [0, 1, 4, 4]);
  });
});

describe("unitOutcomeReport", () => {
  it("writes nothing for a unit that ended ok", () => {
    const outcome: UnitOutcome = variant("ok", null);
    assert.equal(unitOutcomeReport(outcome), null);
  });

  it("writes a failure's message after `Error: `, with no line after it when it has no location", () => {
    const outcome: UnitOutcome = variant("failed", { message: "too many words: 2", locations: [] });
    assert.equal(unitOutcomeReport(outcome), "Error: too many words: 2");
  });

  it("writes each location on a line of its own, innermost first", () => {
    const outcome: UnitOutcome = variant("failed", { message: "too many words: 2", locations: LOCATIONS });
    assert.equal(unitOutcomeReport(outcome), [
      "Error: too many words: 2",
      "  at src/fold.ts:12:7",
      "  at src/totals.ts:340:1",
    ].join("\n"));
  });

  it("writes a conflict's message after `Conflict: job <n>: `, naming the job", () => {
    const message = 'Cannot insert key "a" - key already exists with value 1';
    const outcome: UnitOutcome = variant("conflict", { job: 3n, message, locations: [] });
    assert.equal(unitOutcomeReport(outcome), `Conflict: job 3: ${message}`);
  });

  it("writes a conflict's locations as a failure's: a fold's, innermost first", () => {
    const outcome: UnitOutcome = variant("conflict", { job: 0n, message: "stock below zero", locations: LOCATIONS });
    assert.equal(unitOutcomeReport(outcome), [
      "Conflict: job 0: stock below zero",
      "  at src/fold.ts:12:7",
      "  at src/totals.ts:340:1",
    ].join("\n"));
  });

  it("writes a refusal's message after `Refused: <case>: `, naming the delta's case", () => {
    const outcome: UnitOutcome = variant("refused", { case: "$conflict", message: "row 7 is not as it was" });
    assert.equal(unitOutcomeReport(outcome), "Refused: $conflict: row 7 is not as it was");
  });

  it("keeps a message of several lines as it is, its locations after its last", () => {
    const outcome: UnitOutcome = variant("failed", { message: "first line\nsecond line", locations: LOCATIONS.slice(0, 1) });
    assert.equal(unitOutcomeReport(outcome), "Error: first line\nsecond line\n  at src/fold.ts:12:7");
  });

  it("prints a job, a line and a column past 2^53 whole", () => {
    const outcome: UnitOutcome = variant("conflict", {
      job: 9007199254740993n,
      message: "refused",
      locations: [{ filename: "a.ts", line: 9007199254740995n, column: 9007199254740997n }],
    });
    assert.equal(unitOutcomeReport(outcome), "Conflict: job 9007199254740993: refused\n  at a.ts:9007199254740995:9007199254740997");
  });
});
