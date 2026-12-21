/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Snapshot entry for pure east-ui components. Discovers every
 * `east-ui/test/**\/*.examples.ts` via `import.meta.glob` and hands
 * rendering to the shared {@link mountSnapshot} harness. No `prepare` step
 * — these examples render from their IR alone (no e3 dataset binding).
 *
 * @packageDocumentation
 */

import '@elaraai/east-ui-components/fonts';
import { mountSnapshot } from '../../../scripts/snapshot-app.tsx';

/** Keep the category path in the key (e.g. `buttons/button`). */
function keyOf(filePath: string): string {
    return filePath.replace(/^.*\/east-ui\/test\//, '').replace(/\.examples\.tsx?$/, '');
}

mountSnapshot({
    modules: import.meta.glob<Record<string, unknown>>('../../east-ui/test/**/*.examples.{ts,tsx}'),
    keyOf,
});
