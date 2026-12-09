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
    "lightgbm_regressor", "min_max_scaler",
    "ordinal_encoder", "regressor_chain", "robust_scaler", "scipy_interp_1d",
    "scipy_kde", "standard_scaler",
    "xgboost_classifier", "xgboost_quantile", "xgboost_regressor",
];

test("ModelBlobType carries exactly the canonical 15 cases", () => {
    assert.deepEqual(Object.keys(ModelBlobType.cases).sort(), EXPECTED_CASES);
});

test("ModelBlobType beast2 type-descriptor is byte-stable (TS reference)", () => {
    // Encoding the type-as-value and hashing it pins the canonical structural identity.
    const bytes = encodeBeast2For(EastTypeType)(toEastTypeValue(ModelBlobType));
    const hash = createHash("sha256").update(Buffer.from(bytes)).digest("hex");

    // The TS (reference-implementation) hash, over the v5 container — the
    // encoder default since elaraai/east-workspace#416. Re-pinned when the
    // `torch_mlp`, `lightning`, `ngboost_regressor`, `shap_kernel_explainer`,
    // and `shap_tree_explainer` cases left the union with their modules
    // (elaraai/east-workspace#1357): a blob stored under the earlier union no
    // longer matches this type. (What has not been re-measured here is east-c
    // encoding a natively *constructed* ModelBlobType: that path depends on
    // east-c interning structurally-equal composite sub-types the way the TS
    // constructors do — elaraai/east-workspace#83.)
    assert.equal(hash, "1ff2f40cd0f2ac55ecb2ca5917d804d9fe9eeb7bec7601c7f5095e7d0517686e");
});
