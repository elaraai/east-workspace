/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The plan-nested lab's parts: the East functions its rows' indexes read a hall's lines and presses by, for the rail,
 * and those the Plan names its rows by and starts them folded or open by.
 *
 * @packageDocumentation
 */

import { BooleanType, East, SetType, StringType, StructType } from "@elaraai/east";
import { NestHall, NestHallKey, NestLine, NestLineKey, NestPress, NestStep } from "./types.ts";

/** The rail's Line: a line's name. */
export const LineKeyType = StructType({ line: StringType });

/** A hall's lines, by name, for the rail. */
export const hallLines = East.function([NestHallKey, NestHall], SetType(LineKeyType), ($, _key, hall) => {
    const keys = $.let(new Set([]), SetType(LineKeyType));
    $.for(hall.lines, ($2, line) => {
        $2.match(line.name, { some: ($3, name) => { $3(keys.tryInsert({ line: name })); } });
    });
    return keys;
});

/** The rail's Press: a press's code. */
export const PressKeyType = StructType({ code: StringType });

/** A hall's presses, by code, for the rail. */
export const hallPresses = East.function([NestHallKey, NestHall], SetType(PressKeyType), ($, _key, hall) => {
    const keys = $.let(new Set([]), SetType(PressKeyType));
    $.for(hall.lines, ($2, line) => {
        $2.for(line.rows, ($3, _press, code) => { $3(keys.tryInsert({ code })); });
    });
    return keys;
});

/** A hall's name: its own, else its number, else as no hall; the finishing room and the shared store as those. */
export const hallName = East.function([NestHallKey, NestHall], StringType, ($, key, hall) => {
    const name = $.let(hall.name);
    return key.match({
        finishing: () => "Finishing",
        hall: (_$2, id) => name.match({
            some: (_$3, n) => n,
            none: () => id.match({ some: (_$4, i) => i, none: () => "No hall" }),
        }),
        shared: () => "Shared store",
    });
});

/** Every hall starts folded but the shared store, which holds one row. */
export const hallFolded = East.function([NestHallKey, NestHall], BooleanType, (_$, key, _hall) => key.hasTag("shared").not());

/** A line's name: its own, else its number, else as loose presses; a kind of machine by its kind. */
export const lineName = East.function([NestLineKey, NestLine], StringType, ($, key, line) => {
    const name = $.let(line.name);
    return key.match({
        line: (_$2, id) => name.match({
            some: (_$3, n) => n,
            none: () => id.match({ some: (_$4, i) => i, none: () => "Loose presses" }),
        }),
        kind: (_$2, kind) => kind,
    });
});

/** Every line starts folded but a line holding no press. */
export const lineFolded = East.function([NestLineKey, NestLine], BooleanType, (_$, key, line) =>
    key.hasTag("line").and(() => line.presses.equal(0n)).not());

/** A press's name: its code and what it holds in thousands of sheets, or its code alone. */
export const pressName = East.function([StringType, NestPress], StringType, (_$, code, press) =>
    press.capacity.match({
        some: (_$2, holds) => East.str`${code} · ${East.Float.printFixed(holds.divide(1000.0), 1n)}k`,
        none: () => code,
    }));

/** A step row's name: a kind of work by its name, an intake or an output by its stock. */
export const stepName = East.function([NestStep], StringType, (_$, step) =>
    step.match({
        intake: (_$2, stock) => East.str`Intake · ${stock.match({ some: (_$3, s) => s, none: () => "any stock" })}`,
        output: (_$2, stock) => East.str`Output · ${stock.match({ some: (_$3, s) => s, none: () => "any stock" })}`,
        work: (_$2, work) => work,
    }));
