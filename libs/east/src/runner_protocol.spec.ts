/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `unitOutcomeReport`: the lines a host writes to a unit's stderr for how the
 * unit ended. east-c and east-py write the same lines themselves, which the
 * runner corpus holds each to (`test/runner_corpus.spec.ts`), as it does to
 * the status `unitExitCode` gives. And `unitSteps`: a unit's work as the steps a
 * runner does.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { none, unitExitCode, unitOutcomeReport, unitSteps, variant, type UnitOutcome, type UnitStep } from "./index.js";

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
