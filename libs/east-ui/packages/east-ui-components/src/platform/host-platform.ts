/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The platform a host renders a page with (#1870).
 *
 * @remarks
 * A host may compile a page with platform functions of its own — its
 * navigation, say — which it registers nowhere. A function in a core
 * component's props was compiled with the page, and calls them. A function in
 * an extension's payload is compiled as the payload is decoded, here: decoded
 * with the registered implementations alone ({@link
 * getRegisteredPlatformImplementations}), it threw `Platform function '…' is
 * not available` when it ran. The host hands its platform to
 * `EastChakraComponent` (its `platform`), which provides it beneath
 * ({@link HostPlatform}), and the extension dispatcher decodes each payload
 * with {@link platformWith}: the host's implementations over the registered
 * ones, the registered ones where the host gives none of the name.
 *
 * @packageDocumentation
 */

import { createContext, useContext } from "react";
import type { PlatformFunction } from "@elaraai/east/internal";

import { getRegisteredPlatformImplementations } from "./registry.js";

/** The platform the host renders the page beneath with: `undefined` where it gives none. */
export const HostPlatform = createContext<readonly PlatformFunction[] | undefined>(undefined);

/**
 * The platform the host renders the page here with ({@link HostPlatform}).
 *
 * @returns The host's platform functions; `undefined` where it gives none
 */
export function useHostPlatform(): readonly PlatformFunction[] | undefined {
    return useContext(HostPlatform);
}

/** Each host platform's list with the registered implementations, and the registrations it was made from. */
const withRegistered = new WeakMap<readonly PlatformFunction[], {
    readonly registered: readonly PlatformFunction[];
    readonly platform: PlatformFunction[];
}>();

/**
 * The platform to decode or compile a page's function with: the host's
 * implementations, then each registered implementation of a name the host does
 * not implement.
 *
 * @remarks
 * One list for a host's platform while the registrations stand — the registry
 * replaces its array whenever a module registers or unregisters, so its
 * identity is the version — so East's bodies compiled against a list are kept
 * across decodes, and a list is never served for another host's platform.
 *
 * @param host - The host's platform; `undefined` where it gives none
 * @returns The registered implementations alone where the host gives none
 */
export function platformWith(host: readonly PlatformFunction[] | undefined): PlatformFunction[] {
    const registered = getRegisteredPlatformImplementations();
    if (host === undefined) return registered;
    const held = withRegistered.get(host);
    if (held !== undefined && held.registered === registered) return held.platform;
    const named = new Set(host.map(f => f.name));
    const platform = [...host, ...registered.filter(f => !named.has(f.name))];
    withRegistered.set(host, { registered, platform });
    return platform;
}
