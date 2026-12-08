/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Record's inspector taken to the frame's whole body: the example
 * (`recordVehicleRegister`), a wide vehicle register — plain columns, six
 * column groups of different sizes, one unlabelled, and a variant no column
 * shows whose case's fields draw in a block under its choice — for the eye to
 * check the grid the expanded inspector lays them out on. Here it is built
 * and run; the layout is looked at in the showcase.
 */

import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import * as ex from "./record-inspector-whole.examples.js";

describeEast("Record — an inspector taken to the frame's whole body (a hand test, 8 Dec 2026)", test => {
    Assert.examples(test, { recordVehicleRegister: ex.recordVehicleRegister });
}, { platformFns: TestImpl });
