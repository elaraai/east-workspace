/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * What a group's assignment may hold (#1342): its skills, then the duties —
 * those the slice's `activities` source shows, and the assignment's own always;
 * and the configuration the Roster draws.
 */
import { describe, expect, test } from "vitest";
import { NullType, SortedMap, SortedSet, StringType, compareFor, defaultValue, none, some, toEastTypeValue, type option } from "@elaraai/east";
import { RosterAssignmentTypeFor, RosterWeekTypeFor } from "@elaraai/e3-ui/internal";
import { Ruled, ruled } from "../shared/functions.test-utils.js";
import { activityChoices, configError, duties, groupSkills, rosterDomain, type Assignment, type RosterValue, type Week } from "./model.js";

const activities: RosterValue["activities"] = [
    { key: "general", label: "General duties", code: "GD", group: none },
    { key: "pick", label: "Order picking", code: "OP", group: some("picking") },
    { key: "putaway", label: "Put-away", code: "PA", group: some("inbound") },
    { key: "unload", label: "Unloading", code: "UL", group: some("inbound") },
];
const shown = (...keys: string[]): option<Set<string>> => some(new SortedSet(keys, compareFor(StringType)));
/** What the activity helpers read of the renderer's value: every activity, and which the slice shows. */
const value = (visibleActivities: option<Set<string>>): Pick<RosterValue, "activities" | "visibleActivities"> => ({ activities, visibleActivities });
const keys = (rows: readonly { key: string }[]) => rows.map(row => row.key);

describe("a group's activities", () => {
    test("its skills are the activities of that group, in their order; the duties are the activities of none", () => {
        expect(keys(groupSkills(value(none), "inbound"))).toEqual(["putaway", "unload"]);
        expect(keys(duties(value(none)))).toEqual(["general"]);
    });

    test("an assignment's choices: the group's skills, then the duties, those the source shows, and its own always", () => {
        expect(keys(activityChoices(value(none), "inbound"))).toEqual(["putaway", "unload", "general"]);
        expect(keys(activityChoices(value(shown("unload", "pick")), "inbound"))).toEqual(["unload"]);
        expect(keys(activityChoices(value(shown("unload")), "inbound", ["putaway"]))).toEqual(["putaway", "unload"]);
        expect(keys(activityChoices(value(shown()), "picking", ["general"]))).toEqual(["general"]);
    });

    test("an edit keeps both its own activity and the stored one, so a stored activity the rail hides can be picked again", () => {
        // Stored Put-away, hidden by the rail; the edit has picked Unloading.
        expect(keys(activityChoices(value(shown("unload")), "inbound", ["unload", "putaway"]))).toEqual(["putaway", "unload"]);
    });
});

test("another function in a duty's row is a change of the duty and of its week, and the same one made again is none (#2165)", () => {
    const { sameAssignment, sameWeek } = rosterDomain(toEastTypeValue(Ruled));
    const duty = (n: bigint): Assignment => ({ ...defaultValue<RosterAssignmentTypeFor<NullType>>(RosterAssignmentTypeFor(NullType)), row: ruled(n) });
    const week = (n: bigint): Week => ({ ...defaultValue<RosterWeekTypeFor<NullType>>(RosterWeekTypeFor(NullType)), assignments: new SortedMap([["d1", duty(n)]], compareFor(StringType)) });
    expect([sameAssignment(duty(1n), duty(1n)), sameAssignment(duty(1n), duty(2n))]).toEqual([true, false]);
    expect([sameWeek(week(1n), week(1n)), sameWeek(week(1n), week(2n))]).toEqual([true, false]);
});

describe("the configuration the Roster draws", () => {
    const shifts: RosterValue["shifts"] = [{ key: "early", label: "Early", code: "E", start: { hour: 6n, minute: 0n }, hours: 8, color: none }];
    /** The lists the check reads, its groups those given, and whether a duty may be in no group yet (#1548). */
    const config = (groups: RosterValue["groups"], noGroup: boolean) => ({
        groups, shifts, people: [], activities: [], positions: [], agencies: [], duty: { roles: { noGroup } },
    });

    test("a group keyed by the empty key is refused only where a duty may be in no group, whose band that key names", () => {
        const unkeyed = [{ key: "", label: "Yard" }, { key: "inbound", label: "Inbound" }];
        expect(configError(config(unkeyed, true))).toBe("Roster groups need keys where a duty may be in no group.");
        expect(configError(config(unkeyed, false))).toBeUndefined();
        expect(configError(config([{ key: "inbound", label: "Inbound" }], true))).toBeUndefined();
    });
});
