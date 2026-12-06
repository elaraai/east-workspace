/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Reusable formal verification and consistency assurance harness for e3:
 * - Layer 1 (`model-check.ts`): exhaustive BFS safety + Tarjan SCC weak-fairness
 *   liveness model checker and core protocol models.
 * - Layer 2 (`sim-cluster.ts`): Deterministic Simulation Testing (DST) with
 *   portable `InProcessUnitRunner`, `FaultInjectingStorage`, ambiguous-write
 *   faults, cloud payload assertions, Multi-Instance API mode, and Step
 *   Functions Amnesia mode.
 * - Layer 3 (`record-oracle.ts`): Multi-segment differential oracle and
 *   adversarial value mixer built over `@elaraai/east/internal`.
 *
 * @packageDocumentation
 */

export * from './model-check.js';
export * from './sim-cluster.js';
export * from './record-oracle.js';
