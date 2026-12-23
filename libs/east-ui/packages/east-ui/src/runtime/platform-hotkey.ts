/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** `<Hotkey>` tag — see the export's JSDoc. */

import { type ExprType, type SubtypeExprOrValue, type FunctionType, type NullType, StringType } from "@elaraai/east";
import { Hotkey as HotkeyFactory } from "../platform/hotkey/index.js";
import { UIComponentType } from "../component.js";

/**
 * `<Hotkey>` — a renderless keyboard-chord listener. Mounts a global
 * handler for `chord` (e.g. `"j"`, `"mod+/"`) and fires `onTrigger` when
 * pressed; renders nothing.
 *
 * @example
 * ```tsx
 * // .tsx file with the `@jsxImportSource @elaraai/east-ui` pragma
 * import { East, IntegerType, NullType } from "@elaraai/east";
 * import { Hotkey, Reactive, State, Text, UIComponentType, VStack } from "@elaraai/east-ui";
 *
 * const queue = East.function([], UIComponentType, _$ => (
 *     <Reactive>{$ => {
 *         const atBind = $.let(State.bind([IntegerType], "queue.at", 1n));
 *         const at = $.let(atBind.read());
 *         const next = $.const(East.function([], NullType, ($) => {
 *             const cur = $.let(atBind.read());
 *             $(atBind.write(cur.add(1n)));
 *         }));
 *         const previous = $.const(East.function([], NullType, ($) => {
 *             const cur = $.let(atBind.read());
 *             $(atBind.write(cur.subtract(1n)));
 *         }));
 *         return (
 *             <VStack gap="2" align="flex-start">
 *                 <Hotkey chord="j" onTrigger={next} />
 *                 <Hotkey chord="k" onTrigger={previous} />
 *                 <Text>{East.str`Decision ${East.print(at)}`}</Text>
 *             </VStack>
 *         );
 *     }}</Reactive>
 * ));
 * ```
 *
 * @remarks
 * Desugars to `Hotkey.Root(chord, onTrigger)`.
 */
function HotkeyTag(props: {
    chord: SubtypeExprOrValue<StringType>;
    onTrigger: SubtypeExprOrValue<FunctionType<[], NullType>>;
}): ExprType<UIComponentType> {
    return HotkeyFactory.Root(props.chord, props.onTrigger);
}

export const Hotkey: typeof HotkeyTag & {
    Types: typeof HotkeyFactory.Types;
} = Object.assign(HotkeyTag, {
    Types: HotkeyFactory.Types,
});
