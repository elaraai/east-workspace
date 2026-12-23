/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The e3 renderer of `<Allocation>` (`Builder Interfaces Spec.md` §6,
 * `Allocation Spec.md`): a board's resource kinds side by side, a panel each on
 * a time axis of its own, joined by links, over the app's own records. Its
 * frame is `panels-frame.tsx`; what each part reads is `panels-board.ts`'s.
 *
 * @packageDocumentation
 */

import { AllocationComponent } from "@elaraai/e3-ui/internal";
import { BannerView, implementUIComponent } from "@elaraai/east-ui-components";
import { configError, kindValue, type AllocationPayload } from "./model.js";
import { PanelsAllocation } from "./panels-frame.js";

export type { AllocationPayload, AllocationValue } from "./model.js";

/** Props of the record-backed Allocation extension. */
export interface EastChakraAllocationProps { value: AllocationPayload; storageKey: string }

/** The e3 renderer owns the frame; callers author only the Allocation tag and its bound data. */
export function EastChakraAllocation(props: EastChakraAllocationProps) {
    const error = props.value.kinds.map((_, i) => configError(kindValue(props.value, i))).find(found => found !== undefined);
    // A board's kinds and panels are its hooks' order: another set of them is another board.
    return error === undefined ? <PanelsAllocation key={props.value.panels.map(panel => panel.slot).join("\u0000")} {...props} />
        : <BannerView status="error" title="Allocation configuration" description={error} />;
}
implementUIComponent(AllocationComponent, EastChakraAllocation);
