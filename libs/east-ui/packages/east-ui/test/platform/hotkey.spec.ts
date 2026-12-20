/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import { East, NullType } from "@elaraai/east";
import { Hotkey } from "@elaraai/east-ui/internal";
import * as ex from "./hotkey.examples.js";

describeEast("Hotkey", (test) => {
    Assert.examples(test, {
        hotkeyBasic: ex.hotkeyBasic,
    });

    const noop = East.function([], NullType, (_$) => { /* noop */ });

    test("a chord round-trips as written, with its modifiers", $ => {
        const plain = $.let(Hotkey.Root("j", noop));
        $(Assert.equal(plain.unwrap().unwrap("Hotkey").chord, "j"));
        const modified = $.let(Hotkey.Root("mod+shift+f", noop));
        $(Assert.equal(modified.unwrap().unwrap("Hotkey").chord, "mod+shift+f"));
    });
}, { platformFns: TestImpl });
