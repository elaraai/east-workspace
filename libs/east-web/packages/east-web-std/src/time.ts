/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, IntegerType, NullType, DateTimeType, StringType } from "@elaraai/east";
import type { PlatformFunction } from "@elaraai/east/internal";
import { EastError, thrownMessage } from "@elaraai/east/internal";

/**
 * Computes the UTC offset in minutes for an IANA timezone at a given instant.
 *
 * Uses Intl.DateTimeFormat to read the clock of the target timezone, then
 * computes its difference from UTC's. It only depends on the date
 * component formatting, not abbreviations, so it gives east-node-std's answer
 * wherever `Intl` carries the IANA zones, as every current browser does.
 */
function computeUtcOffsetMinutes(datetime: Date, zone: string): number {
    const parts = zoneClock(zone).formatToParts(datetime);
    const get = (type: string) => parseInt(parts.find(p => p.type === type)!.value);
    const seconds = (get("hour") - datetime.getUTCHours()) * 3600
        + (get("minute") - datetime.getUTCMinutes()) * 60
        + (get("second") - datetime.getUTCSeconds());
    // On another day there than in UTC, it is the day before or the day after,
    // whichever is less than a day away
    const otherDay = get("day") !== datetime.getUTCDate();
    const offset = !otherDay ? seconds : seconds < 0 ? seconds + 86400 : seconds - 86400;
    // Before zones were kept to the minute an offset has seconds, which are cut
    return Math.trunc(offset / 60);
}

/** The clock of each zone asked for: making one takes many times what reading it does. */
const zoneClocks = new Map<string, Intl.DateTimeFormat>();

function zoneClock(zone: string): Intl.DateTimeFormat {
    let clock = zoneClocks.get(zone);
    if (clock === undefined) {
        clock = new Intl.DateTimeFormat("en-US", {
            timeZone: zone,
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
        });
        zoneClocks.set(zone, clock);
    }
    return clock;
}

/**
 * Gets the current Unix timestamp in milliseconds.
 *
 * Returns the number of milliseconds elapsed since the Unix epoch
 * (January 1, 1970 00:00:00 UTC). This is useful for timestamping events,
 * measuring durations, and working with date/time data.
 *
 * This is a platform function for the East language, enabling time access
 * in East programs running in a browser.
 *
 * @returns The current time as milliseconds since epoch (January 1, 1970 UTC)
 *
 * @example
 * ```ts
 * const getTimestamp = East.function([], IntegerType, $ => {
 *     return Time.now();
 *     // Returns: 1735689600000n (example)
 * });
 * ```
 */
export const time_now = East.platform("time_now", [], IntegerType);

/**
 * Sleeps for the specified number of milliseconds.
 *
 * Pauses execution asynchronously for the given duration. This is a non-blocking
 * sleep that allows other operations to run during the wait period. Useful for
 * rate limiting, delays, and timing control.
 *
 * This is a platform function for the East language, enabling timed delays
 * in East programs running in a browser.
 *
 * @param ms - The number of milliseconds to sleep (must be non-negative)
 * @returns Null after sleeping completes
 *
 * @throws {EastError} When sleep fails
 *
 * @example
 * ```ts
 * const delayedTask = East.function([], NullType, $ => {
 *     $(Console.log("Starting..."));
 *     $(Time.sleep(1000n));  // Wait 1 second
 *     $(Console.log("Done!"));
 * });
 * ```
 *
 * @remarks
 * A browser may slow the timers of a page in a background tab, so a sleep
 * there can last longer than asked.
 */
export const time_sleep = East.asyncPlatform("time_sleep", [IntegerType], NullType);

/**
 * Gets the UTC offset in minutes for an IANA timezone at a given UTC datetime.
 *
 * Returns the number of minutes that the given timezone is ahead of (positive)
 * or behind (negative) UTC at the specified instant. This accounts for DST
 * transitions — the same timezone can return different offsets depending on
 * the datetime.
 *
 * The timezone must be a valid IANA timezone name (e.g., "Australia/Sydney",
 * "America/New_York", "Europe/London", "Asia/Tokyo"). See the IANA Time Zone
 * Database for the full list of valid names.
 *
 * @param datetime - A UTC datetime to compute the offset for
 * @param zone - An IANA timezone name (e.g., "Australia/Sydney")
 * @returns UTC offset in minutes (e.g., 660 for Sydney in summer, 600 in winter)
 *
 * @throws {EastError} When the timezone name is not a valid IANA timezone
 *
 * @example
 * ```ts
 * const toSydneyTime = East.function([DateTimeType], DateTimeType, ($, dt) => {
 *     const offset = $.let(Time.getTimezoneOffset(dt, "Australia/Sydney"));
 *     $.return(dt.addMinutes(offset));
 * });
 * ```
 */
export const time_get_timezone_offset = East.platform(
    "time_get_timezone_offset",
    [DateTimeType, StringType],
    IntegerType,
);

/** What a sleep a host stopped fails with. */
const STOPPED = "the program was stopped";

/**
 * Waits a number of milliseconds, unless a signal stops the wait first: then
 * its timer is cleared, and it fails.
 */
function sleepFor(ms: number, signal: AbortSignal | undefined): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted === true) {
            reject(new Error(STOPPED));
            return;
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        const stop = (): void => {
            clearTimeout(timer);
            reject(new Error(STOPPED));
        };
        timer = setTimeout(() => {
            signal?.removeEventListener("abort", stop);
            resolve();
        }, ms);
        signal?.addEventListener("abort", stop, { once: true });
    });
}

/**
 * Browser implementation of time platform functions, whose sleeps a host may
 * stop.
 *
 * @param signal - Stops the program's sleeps, for a host that stops a program
 *   without ending its thread: once it aborts, a sleep under way fails at
 *   once, its timer cleared, and a later one fails as it starts. Unset, a
 *   sleep ends once its time has passed
 * @returns The platform functions, to pass to {@link East.compileAsync}
 *
 * @example
 * ```ts
 * const stop = new AbortController();
 * const compiled = await East.compileAsync(delayedTask.toIR(), createTimeImpl(stop.signal));
 * const running = compiled();
 * stop.abort();  // the sleep under way fails at once: "Failed to sleep: the program was stopped"
 * ```
 */
export function createTimeImpl(signal?: AbortSignal): PlatformFunction[] {
    return [
    time_now.implement(() => {
        try {
            return BigInt(Date.now());
        } catch (err) {
            throw new EastError(`Failed to get current time: ${thrownMessage(err)}`, {
                location: [{ filename: "time_now", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),
    time_sleep.implement(async (ms: bigint) => {
        try {
            await sleepFor(Number(ms), signal);
        } catch (err) {
            throw new EastError(`Failed to sleep: ${thrownMessage(err)}`, {
                location: [{ filename: "time_sleep", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),
    time_get_timezone_offset.implement((datetime: Date, zone: string) => {
        try {
            const offset = computeUtcOffsetMinutes(datetime, zone);
            return BigInt(offset);
        } catch (err) {
            if (err instanceof RangeError) {
                throw new EastError(
                    `Invalid IANA timezone: "${zone}". ` +
                    `Use a valid IANA timezone name such as "Australia/Sydney", "America/New_York", or "Europe/London". ` +
                    `See https://en.wikipedia.org/wiki/List_of_tz_database_time_zones for the full list.`,
                    { location: [{ filename: "time_get_timezone_offset", line: 0n, column: 0n }], cause: err },
                );
            }
            if (err instanceof EastError) throw err;
            throw new EastError(`Failed to get timezone offset for "${zone}": ${thrownMessage(err)}`, {
                location: [{ filename: "time_get_timezone_offset", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),
    ];
}

/**
 * Browser implementation of time platform functions.
 *
 * Pass this array to {@link East.compileAsync} to enable time operations.
 */
const TimeImpl: PlatformFunction[] = createTimeImpl();

/**
 * Grouped time platform functions.
 *
 * Provides time, sleep, and timezone operations for East programs.
 *
 * @example
 * ```ts
 * import { East, NullType } from "@elaraai/east";
 * import { Time } from "@elaraai/east-web-std";
 *
 * const timedTask = East.function([], NullType, $ => {
 *     const start = $.let(Time.now());
 *     $(Time.sleep(1000n)); // Sleep for 1 second
 *     const end = $.let(Time.now());
 * });
 *
 * const compiled = await East.compileAsync(timedTask.toIR(), Time.Implementation);
 * await compiled();
 * ```
 */
export const Time = {
    /**
     * Gets the current Unix timestamp in milliseconds.
     *
     * Returns the number of milliseconds elapsed since the Unix epoch
     * (January 1, 1970 00:00:00 UTC). Useful for timestamping and measuring durations.
     *
     * @returns The current time as milliseconds since epoch
     *
     * @example
     * ```ts
     * const getTimestamp = East.function([], IntegerType, $ => {
     *     return Time.now();
     * });
     *
     * const compiled = await East.compileAsync(getTimestamp.toIR(), Time.Implementation);
     * await compiled();  // Returns: 1735689600000n (example timestamp)
     * ```
     */
    now: time_now,

    /**
     * Sleeps for the specified number of milliseconds.
     *
     * Pauses execution asynchronously for the given duration. Non-blocking sleep
     * that allows other operations to run during the wait period.
     *
     * @param ms - The number of milliseconds to sleep (must be non-negative)
     * @returns Null after sleeping completes
     * @throws {EastError} When sleep fails
     *
     * @example
     * ```ts
     * const delayedTask = East.function([], NullType, $ => {
     *     $(Console.log("Starting..."));
     *     $(Time.sleep(1000n));
     *     $(Console.log("Done!"));
     * });
     *
     * const compiled = await East.compileAsync(delayedTask.toIR(), Time.Implementation);
     * await compiled();  // Waits 1 second between log messages
     * ```
     */
    sleep: time_sleep,

    /**
     * Gets the UTC offset in minutes for an IANA timezone at a given UTC datetime.
     *
     * Accounts for DST — the same timezone returns different offsets depending
     * on the datetime. Use the result with `addMinutes` to convert a UTC datetime
     * to local time.
     *
     * @param datetime - A UTC datetime
     * @param zone - An IANA timezone name (e.g., "Australia/Sydney")
     * @returns UTC offset in minutes
     * @throws {EastError} When the timezone name is invalid
     *
     * @example
     * ```ts
     * const toSydneyTime = East.function([DateTimeType], DateTimeType, ($, dt) => {
     *     const offset = $.let(Time.getTimezoneOffset(dt, "Australia/Sydney"));
     *     $.return(dt.addMinutes(offset));
     * });
     * ```
     */
    getTimezoneOffset: time_get_timezone_offset,

    /**
     * Browser implementation of time platform functions.
     *
     * Pass this to {@link East.compileAsync} to enable time operations.
     */
    Implementation: TimeImpl,
} as const;

// Exported beside `Time.Implementation`, as east-node-std exports it
export { TimeImpl };
