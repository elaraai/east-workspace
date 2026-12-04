/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A callback in an extension's payload calls the platform the host renders the
 * page with (#1870). A host compiles its page with platform functions of its
 * own — its navigation, say — and registers them nowhere; an extension's
 * payload is decoded as it renders, so its functions are compiled then. Decoded
 * with the registered implementations alone, a callback calling one threw
 * `Platform function '…' is not available` when it ran. Given to
 * `EastChakraComponent` as its `platform`, the host's implementations serve it.
 */

import { describe, test, expect, afterEach } from "vitest";
import { useState } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { East, FunctionType, NullType, StringType, StructType, type ValueTypeOf } from "@elaraai/east";
import type { PlatformFunction } from "@elaraai/east/internal";
import { EastUI, UIComponentType } from "@elaraai/east-ui/internal";
import { system } from "../theme/index.js";
import { EastChakraComponent } from "../component.js";
import { getRegisteredPlatformImplementations } from "../platform/registry.js";
import { implementUIComponent, type ExtensionRendererProps } from "./registry.js";

afterEach(cleanup);

/** A platform function only the host provides: where the page goes. */
const go = East.platform("host_platform_probe_go", [StringType], NullType);

/** The host's platform: `go`, each place gone to written to `visited`. */
function hostPlatform(visited: string[]): PlatformFunction[] {
    return [go.implement((to: string) => { visited.push(to); })];
}

const ProbeSchema = StructType({ onPress: FunctionType([], NullType) });
const Probe = EastUI.component("HostPlatformProbe", ProbeSchema);

/** Runs the payload's callback on a press, and says what came of it. */
function ProbeRenderer({ value }: ExtensionRendererProps<typeof ProbeSchema>) {
    const [outcome, setOutcome] = useState("");
    const press = () => {
        try {
            value.onPress();
            setOutcome("ran");
        } catch (error) {
            setOutcome(error instanceof Error ? error.message : "failed");
        }
    };
    return (
        <div>
            <button type="button" onClick={press}>Press</button>
            <output data-testid="outcome">{outcome}</output>
        </div>
    );
}

implementUIComponent(Probe, ProbeRenderer);

/** The page, compiled as its host compiles it: with the host's platform over the registered one. */
function page(platform: PlatformFunction[]): ValueTypeOf<typeof UIComponentType> {
    const program = East.function([], UIComponentType, (_$) =>
        Probe.Root(East.value({
            onPress: East.function([], NullType, ($) => { $.return(go("orders")); }),
        }, ProbeSchema)),
    );
    return East.compile(program, [...getRegisteredPlatformImplementations(), ...platform])() as ValueTypeOf<typeof UIComponentType>;
}

function view(value: ValueTypeOf<typeof UIComponentType>, platform?: readonly PlatformFunction[]) {
    return (
        <ChakraProvider value={system}>
            <EastChakraComponent value={value} storageKey="host-platform" {...(platform !== undefined && { platform })} />
        </ChakraProvider>
    );
}

describe("#1870 — an extension's callbacks call the host's platform", () => {
    test("with no platform given, a callback calling the host's function throws as it runs", () => {
        const visited: string[] = [];
        const { getByRole, getByTestId } = render(view(page(hostPlatform(visited))));
        fireEvent.click(getByRole("button", { name: "Press" }));
        expect(getByTestId("outcome").textContent).toBe("Platform function 'host_platform_probe_go' is not available");
        expect(visited).toEqual([]);
    });

    test("given the host's platform, the callback runs and calls it", () => {
        const visited: string[] = [];
        const platform = hostPlatform(visited);
        const { getByRole, getByTestId } = render(view(page(platform), platform));
        fireEvent.click(getByRole("button", { name: "Press" }));
        expect(getByTestId("outcome").textContent).toBe("ran");
        expect(visited).toEqual(["orders"]);
    });

    test("a payload decoded under one host's platform is decoded again under another's", () => {
        const first: string[] = [];
        const second: string[] = [];
        const value = page(hostPlatform(first));
        const { getByRole, rerender } = render(view(value, hostPlatform(first)));
        rerender(view(value, hostPlatform(second)));
        fireEvent.click(getByRole("button", { name: "Press" }));
        expect(first).toEqual([]);
        expect(second).toEqual(["orders"]);
    });
});
