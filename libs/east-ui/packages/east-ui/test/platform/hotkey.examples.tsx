/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/east-ui */
import { East, IntegerType, NullType, example } from "@elaraai/east";
import { State, UIComponentType } from "@elaraai/east-ui";
import { Hotkey, Reactive, Text, VStack } from "@elaraai/east-ui";

export const hotkeyBasic = example({
    keywords: ["Hotkey", "Root", "chord", "keyboard", "shortcut", "keydown", "key", "j", "k", "queue", "next", "previous", "Reactive", "State"],
    description: "Two chords step through a queue — j and k each write the State a Text reads",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const atBind = $.let(State.bind([IntegerType], "hotkey_example_at", 1n));
            const at = $.let(atBind.read());
            const next = $.const(East.function([], NullType, ($) => {
                const cur = $.let(atBind.read());
                $(atBind.write(cur.add(1n)));
            }));
            const previous = $.const(East.function([], NullType, ($) => {
                const cur = $.let(atBind.read());
                $(atBind.write(cur.subtract(1n)));
            }));
            return (
                <VStack gap="2" align="flex-start">
                    <Hotkey chord="j" onTrigger={next} />
                    <Hotkey chord="k" onTrigger={previous} />
                    <Text>{East.str`Decision ${East.print(at)}`}</Text>
                    <Text color="fg.muted">Press j for the next decision, k for the one before.</Text>
                </VStack>
            );
        }}</Reactive>
    )),
    inputs: [],
});
