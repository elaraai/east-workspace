/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/**
 * Combined ModelBlobType — examples wiring + cross-runtime type parity.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EastTypeType, toEastTypeValue, encodeBeast2For } from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import { ModelBlobType } from "@elaraai/east-py-datascience";
import * as ex from "./model_blob.examples.js";

describeEast("Combined ModelBlobType", (test) => {
    Assert.examples(test, { modelBlobUnion: ex.modelBlobUnion });
}, { exportOnly: true });

/** Every case the canonical union must carry, single-sourced from the per-library unions. */
const EXPECTED_CASES = [
    "gaussian_mixture", "gp_regressor", "label_encoder", "lightgbm_classifier",
    "lightgbm_regressor", "llm_lora", "min_max_scaler",
    "ordinal_encoder", "regressor_chain", "robust_scaler", "scipy_interp_1d",
    "scipy_kde", "standard_scaler",
    "xgboost_classifier", "xgboost_quantile", "xgboost_regressor",
];

test("ModelBlobType carries exactly the canonical 16 cases", () => {
    assert.deepEqual(Object.keys(ModelBlobType.cases).sort(), EXPECTED_CASES);
});

test("ModelBlobType beast2 type-descriptor is byte-stable (TS reference)", () => {
    // Encoding the type-as-value and hashing it pins the canonical structural identity.
    const bytes = encodeBeast2For(EastTypeType)(toEastTypeValue(ModelBlobType));
    const hash = createHash("sha256").update(Buffer.from(bytes)).digest("hex");

    // Re-pinned when `llm_lora` joined the canonical union alongside the
    // cross-runner `Llm.*` platform family.
    assert.equal(hash, "788301748a555963a301949b29c8a940b0dc8538df2ec50ad24f40125577d5c0");
});
