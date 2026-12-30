/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

// What a host that starts runner containers of its own sends each one, the
// objects it lets it read, and what the container answers: nothing of a rack's
// routes, registry or hub, so a host that has no racks ships none of them.
export * from './runner-event.js';
export * from './lease/closure.js';
export type { RackLeaseClosure } from './protocol/task-envelope.js';
