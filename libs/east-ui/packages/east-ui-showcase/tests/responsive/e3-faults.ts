/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The showcase's e3 fault hook (#1398, `showcase-e3-faults.ts`), from a spec:
 * installed before the page loads, then holds, slows, faults and releases over
 * the page's requests of its e3, by what they ask and the dataset they name. A
 * spec that holds a read reads the page at rest with `settled(page, {
 * holding: true })`, since the builder's main stays busy over it. A spec's own
 * mutation of a record goes through it too, as another session's
 * ({@link mutateE3}).
 */

import { expect, type Page } from "playwright/test";
import { FAULTS_CONTROLS, FAULTS_FLAG, type FaultFailure, type FaultMatch, type FaultRequest, type ShowcaseE3Faults } from "../../showcase-e3-faults";

export type { FaultBatchBody, FaultFailure, FaultMatch, FaultRequest } from "../../showcase-e3-faults";

/** What a builder's reads of a record take: its pages, its key searches, its rows and runs by key, and a narrowing's placement and membership. */
export const RECORD_READS = ["page", "find", "rows", "runs", "place", "within"] as const;

/** The window, as the hook's controls sit on it. */
type Scope = Record<string, ShowcaseE3Faults | undefined>;

/**
 * Asks for the hook: call before the page loads.
 *
 * @param page - The page
 */
export async function installE3Faults(page: Page): Promise<void> {
    await page.addInitScript((flag) => { (window as unknown as Record<string, unknown>)[flag] = true; }, FAULTS_FLAG);
}

/** Waits for e3 to have started and installed the hook. */
async function installed(page: Page): Promise<void> {
    await expect.poll(() => page.evaluate((name) => (window as unknown as Scope)[name] !== undefined, FAULTS_CONTROLS), {
        message: "the showcase's e3 fault hook was not installed: install it before the page loads",
    }).toBe(true);
}

/**
 * Holds each request it matches in flight, from now until released.
 *
 * @returns The hold's id
 */
export async function holdE3(page: Page, match: FaultMatch): Promise<number> {
    await installed(page);
    return page.evaluate(({ name, match }) => (window as unknown as Scope)[name]!.hold(match), { name: FAULTS_CONTROLS, match });
}

/**
 * Slows each request it matches, from now until released: each waits `ms` from
 * when it was made, then goes on to e3, as a slow worker answers.
 *
 * @returns The slowing's id
 */
export async function slowE3(page: Page, match: FaultMatch, ms: number): Promise<number> {
    await installed(page);
    return page.evaluate(({ name, match, ms }) => (window as unknown as Scope)[name]!.slow(match, ms), { name: FAULTS_CONTROLS, match, ms });
}

/**
 * Answers each request it matches as the failure says — e3's 500 unless given
 * another — from now until released.
 *
 * @returns The fault's id
 */
export async function failE3(page: Page, match: FaultMatch, failure?: FaultFailure): Promise<number> {
    await installed(page);
    return page.evaluate(({ name, match, failure }) => (window as unknown as Scope)[name]!.fail(match, failure),
        { name: FAULTS_CONTROLS, match, failure });
}

/** Lets a hold's requests go on to e3 and holds no more, or stops a fault or a slowing. */
export async function releaseE3(page: Page, id: number): Promise<void> {
    await installed(page);
    await page.evaluate(({ name, id }) => (window as unknown as Scope)[name]!.release(id), { name: FAULTS_CONTROLS, id });
}

/** How many requests a hold holds now. */
export async function heldE3(page: Page, id: number): Promise<number> {
    await installed(page);
    return page.evaluate(({ name, id }) => (window as unknown as Scope)[name]!.held(id), { name: FAULTS_CONTROLS, id });
}

/** Each request the page has made of its e3 since the hook was installed, in order. */
export async function e3Requests(page: Page): Promise<readonly FaultRequest[]> {
    await installed(page);
    return page.evaluate((name) => (window as unknown as Scope)[name]!.requests(), FAULTS_CONTROLS);
}

/**
 * Applies a record's mutation in the page's e3 as another session would — the
 * spec's own request, which no hold or fault takes and the log never lists —
 * and holds that e3 committed it.
 *
 * @remarks
 * The page hears of it at its next poll of the workspace's status, as it hears
 * any other session's write: while nothing changes that poll backs off to one
 * every 5 s (e3-ui-components' `DEFAULT_POLL_BACKOFF_MS`), so the page may
 * begin to read it 5 s after this returns. What a spec then waits for takes a
 * timeout past Playwright's own 5 s, which is no longer than the poll: 15 s,
 * or more where the page has much to draw.
 *
 * @param page - The page
 * @param area - The area, by its name (`schematic`): the mutation goes to the workspace the page reads of it
 * @param record - The record's name
 * @param mutation - The mutation's name
 * @param args - Its arguments, each its type's beast2
 */
export async function mutateE3(page: Page, area: string, record: string, mutation: string, args: readonly Uint8Array[]): Promise<void> {
    await installed(page);
    const encoded = args.map((arg) => Buffer.from(arg).toString("base64"));
    const outcome = await page.evaluate(({ name, area, record, mutation, encoded }) => (window as unknown as Scope)[name]!.mutate(area, record, mutation, encoded),
        { name: FAULTS_CONTROLS, area, record, mutation, encoded });
    expect(outcome, `e3 committed the ${mutation} of ${record}`).toBe("committed");
}
