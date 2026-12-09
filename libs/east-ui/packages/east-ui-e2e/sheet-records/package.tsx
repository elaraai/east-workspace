/** @jsxImportSource @elaraai/e3-ui */
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The sheet-records lab's package (east-workspace#1946): deploys the two
 * large indexed Sheet examples (`sheetRecordIndexes` and
 * `sheetRecordNestedIndexes`) over a real e3 server so every segment read,
 * placement and mutation goes across HTTP, and `bench/run.ts` can hold both
 * to their scroll budgets.
 *
 * - `sheet_record_indexes`: 50,000 flat work orders, editable across all cell
 *   kinds (including an action column with a form case).
 * - `sheet_record_nested_indexes`: 12,000 grouped production batches (~48,000
 *   step lines spanning many segments), scoped behind a rail with a group
 *   `sub` and an editable line action column.
 *
 * @packageDocumentation
 */

import type { CallableFunctionExpr } from "@elaraai/east";
import type { UIComponentType } from "@elaraai/east-ui";
import { ui } from "@elaraai/e3-ui";
import {
    indexedBatches,
    indexedWorkOrders,
    sheetRecordIndexes,
    sheetRecordNestedIndexes,
} from "@elaraai/e3-ui/examples/sheet/sheet-records";
import e3 from "@elaraai/e3";

const sheetRecordIndexesTask = ui(
    "sheet_record_indexes",
    [],
    sheetRecordIndexes.fn as CallableFunctionExpr<[], UIComponentType>,
);
const sheetRecordNestedIndexesTask = ui(
    "sheet_record_nested_indexes",
    [],
    sheetRecordNestedIndexes.fn as CallableFunctionExpr<[], UIComponentType>,
);

export default e3.package(
    "sheet_records_lab",
    "1.0.0",
    sheetRecordIndexesTask,
    sheetRecordNestedIndexesTask,
    indexedWorkOrders,
    indexedBatches,
);
