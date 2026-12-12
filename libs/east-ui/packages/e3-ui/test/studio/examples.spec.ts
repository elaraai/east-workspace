/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import * as alerts from "./alerts.examples.js";
import * as component from "./component.examples.js";
import * as page from "./page.examples.js";
import * as studio from "./studio.examples.js";

describeEast("Studio examples (#991–#1000, #1669, #1671, #1672, #1674, #1873, #1874, #1879, #1890, #1959, #1960)", (test) => {
    Assert.examples(test, {
        studioAlertsPage: alerts.studioAlertsPage,
        studioAlertsBuilder: alerts.studioAlertsBuilder,
        studioComponent: component.studioComponent,
        studioPage: page.studioPage,
        studioBuilder: studio.studioBuilder,
        studioBuilderMobile: studio.studioBuilderMobile,
        studioLibrary: studio.studioLibrary,
        studioLibraryInPlace: studio.studioLibraryInPlace,
        studioLibraryReaders: studio.studioLibraryReaders,
        studioOpsConsole: studio.studioOpsConsole,
        studioConflicts: studio.studioConflicts,
        studioContent: studio.studioContent,
        studioVisuals: studio.studioVisuals,
        studioChartOptions: studio.studioChartOptions,
        studioClicks: studio.studioClicks,
        studioOrderStatusPage: studio.studioOrderStatusPage,
        studioDeck: studio.studioDeck,
        studioDeckBuilder: studio.studioDeckBuilder,
        studioComboSeries: studio.studioComboSeries,
        studioComboNoValues: studio.studioComboNoValues,
        studioSupportDesk: studio.studioSupportDesk,
        studioChartAxes: studio.studioChartAxes,
        studioNumberAxis: studio.studioNumberAxis,
        studioComponentHeights: studio.studioComponentHeights,
    });
}, { platformFns: TestImpl });
