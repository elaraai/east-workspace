/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Canonical combined model-blob union.
 *
 * @packageDocumentation
 */

import { VariantType } from "@elaraai/east";
import { SklearnModelBlobType } from "./sklearn/sklearn.js";
import { ScipyModelBlobType } from "./scipy/scipy.js";
import { XGBoostModelBlobType } from "./xgboost/xgboost.js";
import { LightGBMModelBlobType } from "./lightgbm/lightgbm.js";
import { GPModelBlobType } from "./gp/gp.js";
import { LlmModelBlobType } from "./llm/llm.js";

/**
 * The canonical union of every serializable model artifact across the package,
 * matching the Python `east_py_datascience.types.ModelBlobType`. Declare it for
 * any field or platform-function signature that carries an arbitrary trained
 * model (the project-owned platform-module pattern).
 *
 * Single-sourced from the per-library blob unions ({@link XGBoostModelBlobType},
 * {@link SklearnModelBlobType}, …) so it cannot drift from them; variant cases
 * are order-normalized, so composition order is free.
 */
export const ModelBlobType = VariantType({
    ...SklearnModelBlobType.cases,
    ...ScipyModelBlobType.cases,
    ...XGBoostModelBlobType.cases,
    ...LightGBMModelBlobType.cases,
    ...GPModelBlobType.cases,
    ...LlmModelBlobType.cases,
});
