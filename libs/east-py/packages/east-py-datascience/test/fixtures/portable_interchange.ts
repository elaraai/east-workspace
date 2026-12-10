/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface PortableInterchangeFixture {
    lightgbm: {
        regressor: {
            data: string;
            n_features: number;
            X: number[][];
            predictions: number[];
        };
        classifier: {
            data: string;
            n_features: number;
            n_classes: number;
            X: number[][];
            classes: number[];
            probabilities: number[][];
        };
        binary_classifier: {
            data: string;
            n_features: number;
            n_classes: number;
            X: number[][];
            classes: number[];
            probabilities: number[][];
        };
    };
    gp: {
        data: string;
        n_features: number;
        kernel_type: string;
        X: number[][];
        mean: number[];
        std: number[];
    };
    gp_extra: Record<
        "matern_3_2" | "rational_quadratic" | "dot_product",
        {
            data: string;
            n_features: number;
            kernel_type: string;
            X: number[][];
            mean: number[];
            std: number[];
        }
    >;
    scipy: {
        interp1d: {
            data: string;
            kind: "linear" | "quadratic" | "cubic";
            x_query: number[];
            y_eval: number[];
        };
        interp1d_linear: {
            data: string;
            kind: "linear" | "quadratic" | "cubic";
            x_query: number[];
            y_eval: number[];
        };
        interp1d_quadratic: {
            data: string;
            kind: "linear" | "quadratic" | "cubic";
            x_query: number[];
            y_eval: number[];
        };
        kde: {
            data: string;
            bandwidth: number;
            data_min: number;
            data_max: number;
            x_query: number[];
            y_eval: number[];
        };
    };
    sklearn: {
        X_sc_test: number[][];
        standard_scaler: { onnx: string; n_features: number; out: number[][] };
        min_max_scaler: { onnx: string; n_features: number; out: number[][] };
        robust_scaler: { onnx: string; n_features: number; out: number[][] };
        label_encoder: {
            data: string;
            n_classes: number;
            input: number[];
            encoded: number[];
            decoded: number[];
        };
        ordinal_encoder: {
            data: string;
            n_features: number;
            input: number[][];
            out: number[][];
        };
        gmm: {
            data: string;
            n_components: number;
            n_features: number;
            X: number[][];
            proba: number[][];
            scores: number[];
            bic: number;
            aic: number;
        };
        gmm_tied: {
            data: string;
            n_components: number;
            n_features: number;
            X: number[][];
            proba: number[][];
            scores: number[];
            bic: number;
            aic: number;
        };
        gmm_diag: {
            data: string;
            n_components: number;
            n_features: number;
            X: number[][];
            proba: number[][];
            scores: number[];
            bic: number;
            aic: number;
        };
        gmm_spherical: {
            data: string;
            n_components: number;
            n_features: number;
            X: number[][];
            proba: number[][];
            scores: number[];
            bic: number;
            aic: number;
        };
        regressor_chain: {
            data: string;
            n_features: number;
            n_targets: number;
            base_estimator_type: string;
            X: number[][];
            predictions: number[][];
        };
        regressor_chain_xgb: {
            data: string;
            n_features: number;
            n_targets: number;
            base_estimator_type: string;
            X: number[][];
            predictions: number[][];
        };
        regressor_chain_lgb: {
            data: string;
            n_features: number;
            n_targets: number;
            base_estimator_type: string;
            X: number[][];
            predictions: number[][];
        };
    };
    pymc: {
        data: string;
        n_features: number;
        n_targets: number;
        include_intercept: boolean;
        X: number[][];
        predictions: number[][];
        summary: Array<{ parameter: string; mean: number; sd: number }>;
        n_divergences: number;
        beta_samples: number[][];
    };
    pymc_extra: {
        hierarchical: {
            data: string;
            n_features: number;
            n_targets: number;
            n_groups: number;
            X: number[][];
            predictions: number[][];
        };
        multi_layer: {
            data: string;
            layer_names: string[];
            parameter_names: string[];
            X: number[][];
            pred_layer1: number[][];
            pred_layer2: number[][];
        };
    };
}

const fixturePath = (): string => {
    for (const candidate of [
        "./portable_interchange.json",
        "../../../test/fixtures/portable_interchange.json",
    ]) {
        const path = fileURLToPath(new URL(candidate, import.meta.url));
        if (existsSync(path)) return path;
    }
    throw new Error("portable_interchange.json: the interchange fixture is missing");
};

export const PORTABLE_FIXTURE = JSON.parse(
    readFileSync(fixturePath(), "utf-8"),
) as PortableInterchangeFixture;

export const decodeBase64 = (b64: string): Uint8Array =>
    new Uint8Array(Buffer.from(b64, "base64"));
