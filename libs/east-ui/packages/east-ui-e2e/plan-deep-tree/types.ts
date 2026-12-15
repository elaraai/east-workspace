/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The plan-deep-tree lab's 2-record schema:
 * - `deep_nodes`: flat parent-keyed tree nodes keyed by a composite-ready
 *   `VariantType({ structure, telemetry, own })` primary key (`Assets` /
 *   `Utilities` / `Fleet` -> `Group` -> `Set` -> `Resource` -> `Telemetry` /
 *   `Work` -> `Channel` / `Work type`), with scalar float daily series
 *   (`occupancy`, `dailyMin`, `dailyMean`, `dailyMax`) and per-category daily
 *   workload compositions (`composition`, scaled against `capacity`) indexed by
 *   `index.nestedSeries({ tile: "day", summary: ["week", "month"] })`.
 * - `deep_events`: ~600,000 scheduled work events over 5 years, landing on
 *   `resource` + `work_type`, indexed by `flatSeries`, `summary`, `interval`,
 *   and hierarchical `totals`.
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    BooleanType,
    DateTimeType,
    DictType,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    SetType,
    StringType,
    StructType,
    VariantType,
} from "@elaraai/east";
import { EventStateType } from "@elaraai/east-ui";

/** Composite-ready primary key partitioning structure, telemetry channels, and user-owned nodes. */
export const DeepNodeKey = VariantType({
    structure: StringType,
    telemetry: StringType,
    own: StringType,
});

/** Structural kind of one node in the flat parent-keyed deep tree. */
export const DeepNodeKind = VariantType({
    root: NullType,
    group: NullType,
    set: NullType,
    resource: NullType,
    branch: NullType,
    channel: NullType,
    work_type: NullType,
});

/** One flat node entry of the `deep_nodes` record. */
export const DeepNode = StructType({
    id: StringType,
    parent: OptionType(StringType),
    order: StringType,
    level: IntegerType,
    path: ArrayType(StringType),
    rowPath: ArrayType(StringType),
    kind: DeepNodeKind,
    label: StringType,
    hasChildren: BooleanType,
    childCount: OptionType(IntegerType),
    root: StringType,
    group: OptionType(StringType),
    set: OptionType(StringType),
    resource: OptionType(StringType),
    branches: SetType(StringType),
    worktypes: SetType(StringType),
    occupancy: DictType(DateTimeType, FloatType),
    capacity: FloatType,
    composition: DictType(DateTimeType, DictType(StringType, FloatType)),
    dailyMin: DictType(DateTimeType, FloatType),
    dailyMean: DictType(DateTimeType, FloatType),
    dailyMax: DictType(DateTimeType, FloatType),
});

/** The `deep_nodes` record value type. */
export const DeepNodes = DictType(DeepNodeKey, DeepNode);

/** Lifecycle state of a work event for Slice rail filtering. */
export const DeepEventState = VariantType({
    done: NullType,
    draft: NullType,
    planned: NullType,
    running: NullType,
});

/** Lifecycle category of a work event for rail filtering. */
export const DeepEventCategory = VariantType({
    preventive: NullType,
    corrective: NullType,
    inspection: NullType,
    upgrade: NullType,
});

/** One scheduled work event entry of the `deep_events` record. */
export const DeepEvent = StructType({
    title: StringType,
    start: OptionType(DateTimeType),
    end: OptionType(DateTimeType),
    state: DeepEventState,
    lifecycle: EventStateType,
    category: DeepEventCategory,
    root: StringType,
    group: StringType,
    set: StringType,
    resource: OptionType(StringType),
    worktype: OptionType(StringType),
    crew: StringType,
    notes: StringType,
});

/** The `deep_events` record value type (keyed by Event ID, e.g. `EV-00000001`). */
export const DeepEvents = DictType(StringType, DeepEvent);

/** Top-level roots in the generic asset hierarchy. */
export const DEEP_ROOTS = ["assets", "utilities", "fleet"] as const;

/** Branch facets beneath every resource. */
export const DEEP_BRANCHES = ["telemetry", "work"] as const;

/** Standard telemetry channel names per resource (~5 per resource). */
export const DEEP_CHANNELS = [
    { key: "temp", label: "Temperature", base: 22, spread: 4 },
    { key: "press", label: "Pressure", base: 105, spread: 12 },
    { key: "flow", label: "Flow rate", base: 48, spread: 8 },
    { key: "level", label: "Level", base: 65, spread: 10 },
    { key: "power", label: "Power draw", base: 34, spread: 6 },
] as const;

/** Standard work types per resource (~8 per resource). */
export const DEEP_WORK_TYPES = [
    "inspect",
    "service",
    "calibrate",
    "clean",
    "test",
    "overhaul",
    "audit",
    "replace",
] as const;

/** Crew labels carried on events for inspector context. */
export const DEEP_CREWS = ["North crew", "South crew", "Central crew", "Field unit A", "Field unit B"] as const;

/** Event categories for rail filtering. */
export const DEEP_CATEGORIES = ["preventive", "corrective", "inspection", "upgrade"] as const;

/** Five-year horizon (`2022-01-01` .. `2027-01-01`) and default `now`. */
export const DEEP_FROM = new Date("2022-01-01T00:00:00Z");
export const DEEP_NOW = new Date("2026-07-15T09:00:00Z");
export const DEEP_DEFAULT_YEARS = 5;
