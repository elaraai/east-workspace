/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { I18nProvider } from "@react-aria/i18n";
import { formatters, system } from "@elaraai/east-ui-components";
import { act, settle } from "../../e3-web-mount.test-utils.js";
import { TimeNavigator, timeNavigatorSizer, type TimeNavigatorProps } from "./navigation.js";

afterEach(cleanup);
const JAN31 = Date.UTC(2028, 0, 31);
const NOW = new Date(Date.UTC(2028, 2, 16, 14, 30));
function mount(props: Partial<TimeNavigatorProps> = {}, locale = "en-US") {
    const onChange = vi.fn<(date: number) => void>();
    const view = render(<ChakraProvider value={system}><I18nProvider locale={locale}>
        <TimeNavigator scope="test" date={JAN31} period="day" sunday={false} now={NOW} onChange={onChange} {...props} />
    </I18nProvider></ChakraProvider>);
    return { ...view, onChange };
}
async function press(node: Element) { await act(async () => { fireEvent.click(node); }); await settle(); }
const popup = () => within(document.body).getByRole("dialog");
async function open(container: HTMLElement) { await press(within(container).getByRole("button", { name: "Choose date" })); await within(document.body).findByRole("dialog"); }
async function closed() { await waitFor(() => expect(within(document.body).queryByRole("dialog")).toBeNull()); }

describe("Shared time navigation", () => {
    test.each([
        ["hour", JAN31 + 3_600_000], ["day", Date.UTC(2028, 1, 1)], ["week", Date.UTC(2028, 1, 7)],
        ["month", Date.UTC(2028, 1, 29)], ["quarter", Date.UTC(2028, 3, 30)], ["year", Date.UTC(2029, 0, 31)],
    ] as const)("arrows step a %s; month ends clamp through the shared calendar arithmetic", async (period, expected) => {
        const { container, onChange } = mount({ period });
        await press(within(container).getByRole("button", { name: `Next ${period}` }));
        expect(onChange.mock.calls).toEqual([[expected]]);
    });
    test.each([
        ["day", 7, "7 days", Date.UTC(2028, 1, 7), Date.UTC(2028, 0, 24)],
        ["week", 4, "4 weeks", Date.UTC(2028, 1, 28), Date.UTC(2028, 0, 3)],
        ["month", 3, "3 months", Date.UTC(2028, 3, 30), Date.UTC(2027, 9, 31)],
    ] as const)("an arrow steps its stride of %ss, and is named for what it steps (#1740)", async (period, stride, named, next, previous) => {
        const { container, onChange } = mount({ period, stride });
        expect([...container.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))).toEqual([`Previous ${named}`, "Choose date", `Next ${named}`]);
        await press(within(container).getByRole("button", { name: `Next ${named}` }));
        await press(within(container).getByRole("button", { name: `Previous ${named}` }));
        expect(onChange.mock.calls).toEqual([[next], [previous]]);
    });
    test("the dates popover has only one pair of navigation arrows — the calendar header's, never a second pair in the footer (#1819)", async () => {
        const arrowsIn = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLButtonElement>("button")]
            .map(b => b.getAttribute("aria-label"))
            .filter((name): name is string => name !== null && /^(Previous|Next) /.test(name));
        const { container } = mount({ period: "day", stride: 7, rangeEditor: <div>Shared range controls</div> });
        await open(container);
        // Day panel: only Previous month / Next month beside the heading, no footer stride arrows.
        expect(arrowsIn(popup())).toEqual(["Previous month", "Next month"]);
        // Month panel: only Previous year / Next year beside the year heading.
        await press(within(popup()).getByRole("button", { name: "Choose month" }));
        expect(arrowsIn(popup())).toEqual(["Previous year", "Next year"]);
        // Range panel: no duplicate arrows at all.
        await press(within(popup()).getByRole("radio", { name: "Range" }));
        expect(arrowsIn(popup())).toEqual([]);
    });
    test("the short label stands between the arrows: a row short of room gives up its words before its arrows (#1740)", () => {
        const { container } = mount({ period: "week", shortLabel: true, end: Date.UTC(2028, 2, 26, 23), rangeLabel: "The range" });
        expect([...container.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))).toEqual(["Previous week", "Choose date", "Next week"]);
        expect(container.querySelector("[data-time-label]")!.textContent).toBe("Jan – Mar 2028");
        expect(container.querySelector("[data-time-trigger]")!.getAttribute("title")).toBe("The range");
    });
    test("the popup opens again on the panel chosen last — Days, Weeks or Range — while its period is chosen by them (#1740)", async () => {
        const panel = () => popup().querySelector("[data-time-picker]")!.getAttribute("data-time-panel");
        const reopen = async (container: HTMLElement) => { await userEvent.setup().keyboard('{Escape}'); await closed(); await open(container); };
        const days = mount({ rangeEditor: <div>Shared range controls</div> });
        await open(days.container);
        expect(panel()).toBe("day");
        await press(within(popup()).getByRole("radio", { name: "Weeks" }));
        await reopen(days.container);
        expect(panel()).toBe("week");
        // A week chosen closes the popup; it opens on its weeks again.
        await press(popup().querySelector(`[data-time-week="${Date.UTC(2028, 0, 24)}"]`)!);
        await closed();
        await open(days.container);
        expect(panel()).toBe("week");
        await press(within(popup()).getByRole("radio", { name: "Range" }));
        await reopen(days.container);
        expect(panel()).toBe("range");
        expect(within(popup()).getByText("Shared range controls")).toBeTruthy();
        await userEvent.setup().keyboard('{Escape}'); await closed();
        days.unmount();
        // A month's navigator opens on its months whatever was chosen: its grid is its period's.
        const months = mount({ period: "month", rangeEditor: <div>Shared range controls</div> });
        await open(months.container);
        expect(panel()).toBe("month");
        await press(within(popup()).getByRole("radio", { name: "Range" }));
        expect(panel()).toBe("range");
        await reopen(months.container);
        expect(panel()).toBe("month");
    });
    test("date trigger sits between the arrows, and popup Today chooses UTC today and closes", async () => {
        const { container, onChange } = mount();
        expect([...container.querySelectorAll('button')].map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual(["Previous day", "Choose date", "Next day"]);
        await open(container);
        expect(onChange).not.toHaveBeenCalled();
        await press(within(popup()).getByRole("button", { name: "Today" }));
        expect(onChange.mock.calls).toEqual([[Date.UTC(2028, 2, 16)]]);
        await closed();
    });
    test.each([false, true])("week selection preserves the anchor's weekday with Sunday=%s, across the year", async sunday => {
        const { container, onChange } = mount({ date: Date.UTC(2027, 11, 29), period: "week", sunday });
        await open(container);
        await press(within(popup()).getByRole("button", { name: "Next month" }));
        const target = Date.UTC(2028, 0, sunday ? 2 : 3);
        await press(popup().querySelector(`[data-time-week="${target}"]`)!);
        expect(onChange.mock.calls).toEqual([[Date.UTC(2028, 0, 5)]]);
    });
    test("month/year browsing is read-only until a day is chosen; Escape cancels", async () => {
        const { container, onChange } = mount();
        await open(container);
        await press(within(popup()).getByRole("button", { name: "Choose month" }));
        await press(within(popup()).getByRole("button", { name: "Choose year" }));
        await press(within(popup()).getByRole("button", { name: "2029" }));
        await press(within(popup()).getByRole("button", { name: "February 2029" }));
        expect(onChange).not.toHaveBeenCalled();
        await userEvent.setup().keyboard('{Escape}'); await closed();
        expect(onChange).not.toHaveBeenCalled();
        await open(container);
        await press(within(popup()).getByRole("button", { name: "Next month" }));
        await press(popup().querySelector(`[data-time-day="${Date.UTC(2028, 1, 29)}"]`)!);
        expect(onChange.mock.calls).toEqual([[Date.UTC(2028, 1, 29)]]);
    });
    test("month selection preserves and clamps the anchor day, and uses the app's locale", async () => {
        const { container, onChange } = mount({ period: "month" }, "de-DE");
        expect(container.textContent).toContain("Januar 2028");
        await open(container);
        await press(within(popup()).getByRole("button", { name: "Februar 2028" }));
        expect(onChange.mock.calls).toEqual([[Date.UTC(2028, 1, 29)]]);
    });
    test("hour navigation and picking a day retain sub-day precision; the shared range editor stays reachable", async () => {
        const time = 13 * 3_600_000 + 45 * 60_000 + 12_345;
        const { container, onChange } = mount({ date: JAN31 + time, period: "hour", rangeEditor: <div>Shared range controls</div> });
        await press(within(container).getByRole("button", { name: "Next hour" }));
        expect(onChange.mock.lastCall).toEqual([JAN31 + time + 3_600_000]);
        await open(container);
        await press(within(popup()).getByRole("radio", { name: "Range" }));
        expect(within(popup()).getByText("Shared range controls")).toBeTruthy();
        await press(within(popup()).getByRole("radio", { name: "Days" }));
        await press(popup().querySelector(`[data-time-day="${Date.UTC(2028, 1, 1)}"]`)!);
        expect(onChange.mock.lastCall).toEqual([Date.UTC(2028, 1, 1) + time]);
    });
    test("A2 — the day panel marks each day of its open month (dayMarker), reading only that month's weeks", async () => {
        const onWeeks = vi.fn<(dates: readonly Date[]) => void>();
        const marked = new Set([Date.UTC(2028, 0, 31), Date.UTC(2028, 0, 12)]);
        const { container } = mount({ onWeeks, dayMarker: day => <span data-mark={marked.has(day.getTime()) ? "draft" : "none"} /> });
        await open(container);
        const days = popup().querySelectorAll("[data-time-day]");
        expect(popup().querySelectorAll("[data-time-daymark]")).toHaveLength(days.length);
        expect(popup().querySelector(`[data-time-day="${Date.UTC(2028, 0, 31)}"] [data-mark]`)!.getAttribute("data-mark")).toBe("draft");
        expect(popup().querySelector(`[data-time-day="${Date.UTC(2028, 0, 30)}"] [data-mark]`)!.getAttribute("data-mark")).toBe("none");
        // The weeks it reads are the open month's alone, and move with it.
        const weeks = onWeeks.mock.lastCall![0];
        expect(weeks.length).toBeLessThanOrEqual(6);
        expect(weeks.every(week => week.getTime() >= Date.UTC(2027, 11, 27) && week.getTime() < Date.UTC(2028, 1, 1))).toBe(true);
        await press(within(popup()).getByRole("button", { name: "Next month" }));
        expect(onWeeks.mock.lastCall![0].every(week => week.getTime() >= Date.UTC(2028, 0, 31) && week.getTime() < Date.UTC(2028, 2, 1))).toBe(true);
        // A day still reads its number, its mark out of its flow.
        expect(popup().querySelector(`[data-time-day="${Date.UTC(2028, 1, 3)}"]`)!.textContent).toBe("3");
    });
    test.each([
        ["day", Date.UTC(2028, 1, 27, 23), "Jan 31 – Feb 27", "Jan 31"],
        ["week", Date.UTC(2028, 2, 26, 23), "Jan – Mar 2028", "W5 · Jan 2028"],
        ["month", Date.UTC(2029, 0, 30), "Jan 2028 – Jan 2029", "Jan 2028"],
        ["quarter", Date.UTC(2028, 5, 30), "Jan – Jun 2028", "Jan 2028"],
        ["year", Date.UTC(2037, 11, 31), "2028 – 2037", "2028"],
    ] as const)("a window of several periods: the short label names its first %s to its last, as the range label names the range (#1680's review)", (period, end, spans, one) => {
        const label = (props: Partial<TimeNavigatorProps>) => {
            const { container, unmount } = mount({ period, compact: true, rangeLabel: "The range", ...props });
            const text = [container.querySelector("[data-time-label]")!.textContent, container.querySelector("[data-time-trigger]")!.getAttribute("title")];
            unmount();
            return text;
        };
        expect(label({ end })).toEqual([spans, "The range"]);
        // A window of one period — or a host that names none — names that period.
        expect(label({ end: JAN31 + 3_600_000 })).toEqual([one, "The range"]);
        expect(label({})).toEqual([one, "The range"]);
    });
    test("the compact week label carries its month and year — same month, across months and across a year — worded through the app's formatters (#1820)", () => {
        const label = (date: number, end: number, locale = "en-US") => {
            const { container, unmount } = mount({ period: "week", shortLabel: true, date, end }, locale);
            const text = container.querySelector("[data-time-label]")!.textContent;
            unmount();
            return text;
        };
        // Four weeks in November 2026: Mon Nov 2 through Sun Nov 29.
        expect(label(Date.UTC(2026, 10, 2), Date.UTC(2026, 10, 29, 23, 59))).toBe("Nov 2026");
        // Crossing a year: Mon Dec 28, 2026 through Sun Jan 24, 2027.
        expect(label(Date.UTC(2026, 11, 28), Date.UTC(2027, 0, 24, 23, 59))).toBe("Dec 2026 – Jan 2027");
        // Uses the app's locale for month names.
        expect(label(Date.UTC(2026, 11, 28), Date.UTC(2027, 0, 24, 23, 59), "de-DE")).toContain("Dez.");
    });
    test("compact navigation keeps step arrows and Today in the popover, and only requests the currently browsed weeks", async () => {
        const onWeeks = vi.fn<(dates: readonly Date[]) => void>();
        const { container, onChange, unmount } = mount({ compact: true, initialPanel: "week", onWeeks });
        expect(onWeeks).not.toHaveBeenCalled();
        // Toolbar hides its own step arrows when compact; the popover footer keeps them reachable.
        expect(within(container).queryByRole("button", { name: "Next day" })).toBeNull();
        await open(container);
        expect(onWeeks.mock.lastCall![0].length).toBeLessThanOrEqual(6);
        const before = onWeeks.mock.lastCall![0][0]!.getTime();
        await press(within(popup()).getByRole("button", { name: "Next month" }));
        expect(onWeeks.mock.lastCall![0][0]!.getTime()).toBeGreaterThan(before);
        expect(onChange).not.toHaveBeenCalled();
        await press(within(popup()).getByRole("button", { name: "Next day" }));
        expect(onChange.mock.calls).toEqual([[Date.UTC(2028, 1, 1)]]);
        await closed();
        await open(container);
        await press(within(popup()).getByRole("button", { name: "Today" }));
        expect(onChange.mock.calls).toEqual([[Date.UTC(2028, 1, 1)], [Date.UTC(2028, 2, 16)]]);
        expect(onWeeks.mock.lastCall![0]).toEqual([]); await closed();
        await open(container); unmount(); expect(onWeeks.mock.lastCall![0]).toEqual([]);
    });
    test("#1844 — a navigator offering its days alone opens on them and draws no Choose by strip; Range is still offered beside them", async () => {
        const panel = () => popup().querySelector("[data-time-picker]")!.getAttribute("data-time-panel");
        const days = mount({ panels: ["day"] });
        await open(days.container);
        expect(panel()).toBe("day");
        expect(within(popup()).queryAllByRole("radio")).toEqual([]);
        await userEvent.setup().keyboard('{Escape}'); await closed();
        days.unmount();
        // Beside a range editor: Days and Range, never Weeks.
        const ranged = mount({ panels: ["day"], rangeEditor: <div>Shared range controls</div> });
        await open(ranged.container);
        expect(within(popup()).getByRole("radio", { name: "Days" })).toBeTruthy();
        expect(within(popup()).getByRole("radio", { name: "Range" })).toBeTruthy();
        expect(within(popup()).queryByRole("radio", { name: "Weeks" })).toBeNull();
        await userEvent.setup().keyboard('{Escape}'); await closed();
        ranged.unmount();
        // A weekly navigator offering days alone opens on its days: the panel it opens on is one it offers.
        const weekly = mount({ period: "week", panels: ["day"] });
        await open(weekly.container);
        expect(panel()).toBe("day");
    });
    test("#1844 — marksAway marks the trigger only while its day is not today, and namesDate names it with that day in every form", () => {
        const facts = (props: Partial<TimeNavigatorProps>) => {
            const { container, unmount } = mount(props);
            const trigger = container.querySelector("[data-time-trigger]")!;
            const seen = { away: trigger.hasAttribute("data-away"), name: trigger.getAttribute("aria-label") };
            unmount();
            return seen;
        };
        // On today, whatever its time of day: unmarked, and named with it.
        expect(facts({ date: Date.UTC(2028, 2, 16, 3), marksAway: true, namesDate: true })).toEqual({ away: false, name: "Choose date, Thu, Mar 16, 2028" });
        // Away from it, before or after.
        expect(facts({ marksAway: true, namesDate: true })).toEqual({ away: true, name: "Choose date, Mon, Jan 31, 2028" });
        expect(facts({ date: Date.UTC(2028, 2, 17), marksAway: true })).toEqual({ away: true, name: "Choose date" });
        // Its short label and its icon alone keep both.
        expect(facts({ marksAway: true, namesDate: true, shortLabel: true })).toEqual({ away: true, name: "Choose date, Mon, Jan 31, 2028" });
        expect(facts({ marksAway: true, namesDate: true, compact: true, compactIcon: true })).toEqual({ away: true, name: "Choose date, Mon, Jan 31, 2028" });
        // Left out, neither: the trigger every other host has.
        expect(facts({})).toEqual({ away: false, name: "Choose date" });
    });
    test("#1844 — pending draws its dot after the date and before the caret, or beside the icon alone, its words after the trigger's name", () => {
        const parts = (trigger: Element) => [...trigger.children].map(child => child.hasAttribute("data-time-label") ? "label"
            : child.hasAttribute("data-time-pending") ? "dot" : child.hasAttribute("data-time-icon") ? "icon" : child.tagName.toLowerCase());
        const words = "Unsaved changes at days not shown";
        const full = mount({ namesDate: true, pending: words });
        const trigger = full.container.querySelector("[data-time-trigger]")!;
        expect(parts(trigger)).toEqual(["label", "dot", "svg"]);
        expect(trigger.getAttribute("aria-label")).toBe(`Choose date, Mon, Jan 31, 2028, ${words}`);
        expect(trigger.querySelector("[data-time-pending]")!.getAttribute("aria-hidden")).toBe("true");
        full.unmount();
        const icon = mount({ compact: true, compactIcon: true, pending: words });
        const iconTrigger = icon.container.querySelector("[data-time-trigger]")!;
        expect(parts(iconTrigger)).toEqual(["icon", "dot"]);
        expect(iconTrigger.getAttribute("aria-label")).toBe(`Choose date, ${words}`);
        icon.unmount();
        // None: no dot, and the name as it was.
        const none = mount({ shortLabel: true });
        expect(parts(none.container.querySelector("[data-time-trigger]")!)).toEqual(["label", "svg"]);
    });
    test("#1844 — compactIcon draws the compact trigger as the icon alone, its arrows in the popover's foot; left out, the short label as before", async () => {
        const icon = mount({ compact: true, compactIcon: true });
        expect(icon.container.querySelector("[data-time-icon]")).not.toBeNull();
        expect(icon.container.querySelector("[data-time-label]")).toBeNull();
        expect(within(icon.container).queryByRole("button", { name: "Next day" })).toBeNull();
        await open(icon.container);
        await press(within(popup()).getByRole("button", { name: "Next day" }));
        expect(icon.onChange.mock.calls).toEqual([[Date.UTC(2028, 1, 1)]]);
        await closed();
        icon.unmount();
        const label = mount({ compact: true });
        expect(label.container.querySelector("[data-time-icon]")).toBeNull();
        expect(label.container.querySelector("[data-time-label]")!.textContent).toBe("Jan 31");
    });
    test("reserves a constant locale-accurate sizer width across single/two-digit days and month boundaries without polluting label text", () => {
        const sizerAndText = (props: Partial<TimeNavigatorProps>, locale = "en-US") => {
            const { container, unmount } = mount(props, locale);
            const el = container.querySelector("[data-time-label]")!;
            const out = { text: el.textContent, sizer: el.getAttribute("data-time-sizer") };
            unmount();
            return out;
        };
        // Stepping a fortnight across same-month, single-digit, and cross-month dates keeps an identical sizer while textContent stays exact.
        const sameMonth = sizerAndText({ date: Date.UTC(2024, 8, 17), end: Date.UTC(2024, 8, 30), rangeLabel: "Sep 17 – 30, 2024" });
        const singleDigit = sizerAndText({ date: Date.UTC(2024, 9, 1), end: Date.UTC(2024, 9, 14), rangeLabel: "Oct 1 – 14, 2024" });
        const crossMonth = sizerAndText({ date: Date.UTC(2024, 8, 24), end: Date.UTC(2024, 9, 14), rangeLabel: "Sep 24 – Oct 14, 2024" });
        expect(sameMonth.text).toBe("Sep 17 – 30, 2024");
        expect(singleDigit.text).toBe("Oct 1 – 14, 2024");
        expect(crossMonth.text).toBe("Sep 24 – Oct 14, 2024");
        expect(sameMonth.sizer).toBeTruthy();
        expect(sameMonth.sizer).toBe(singleDigit.sizer);
        expect(singleDigit.sizer).toBe(crossMonth.sizer);
        expect(sameMonth.sizer!.length).toBeGreaterThanOrEqual(crossMonth.text!.length);

        // Month view reserves longest month name (e.g. September) even when showing May.
        const may = sizerAndText({ date: Date.UTC(2028, 4, 1), period: "month" });
        const sep = sizerAndText({ date: Date.UTC(2028, 8, 1), period: "month" });
        expect(may.text).toBe("May 2028");
        expect(may.sizer).toBe(sep.sizer);
        expect(may.sizer!.length).toBeGreaterThanOrEqual(sep.text!.length);

        // Short-label mode (tight toolbar fallback before dropping step arrows) and compact mode omit the sizer
        // so narrow toolbars never inflate past their arrow-preserving fold breakpoint.
        const shortSame = sizerAndText({ period: "week", shortLabel: true, date: Date.UTC(2026, 10, 2), end: Date.UTC(2026, 10, 29, 23, 59) });
        const shortCross = sizerAndText({ period: "week", shortLabel: true, date: Date.UTC(2026, 9, 19), end: Date.UTC(2026, 10, 15, 23, 59) });
        expect(shortSame.text).toBe("Nov 2026");
        expect(shortCross.text).toBe("Oct – Nov 2026");
        expect(shortSame.sizer).toBeNull();
        expect(shortCross.sizer).toBeNull();

        const compact = sizerAndText({ date: Date.UTC(2024, 8, 17), end: Date.UTC(2024, 8, 30), rangeLabel: "Sep 17 – 30, 2024", compact: true });
        expect(compact.sizer).toBeNull();

        // Non-English locale picks that locale's widest month/range sample, and hour ranges size from two widest-month datetimes.
        const de = sizerAndText({ date: Date.UTC(2028, 4, 1), period: "month" }, "de-DE");
        expect(de.text).toBe("Mai 2028");
        expect(de.sizer).toBe("September 2028");
        const deFmt = formatters("de-DE");
        const deStart = new Date(Date.UTC(2026, 8, 28, 0, 0));
        const deEnd = new Date(Date.UTC(2026, 8, 28, 23, 59));
        const deHourRange = sizerAndText({
            date: deStart.getTime(), end: deEnd.getTime(), period: "hour",
            rangeLabel: `${deFmt.dateTime(deStart)} – ${deFmt.dateTime(deEnd)}`,
        }, "de-DE");
        expect(deHourRange.sizer!.length).toBeGreaterThanOrEqual(deHourRange.text!.length);

        // All standalone periods (hour, day, week, year) and custom `rangeSizer` reserve stable non-empty sizers.
        for (const period of ["hour", "day", "week", "year"] as const) {
            const sample = sizerAndText({ date: Date.UTC(2028, 4, 1, 9, 0), period });
            expect(sample.sizer, `period=${period}`).toBeTruthy();
            expect(sample.sizer!.length, `period=${period}`).toBeGreaterThanOrEqual(sample.text!.length);
        }
        const custom = sizerAndText({
            date: Date.UTC(2028, 2, 12), period: "week",
            rangeLabel: "Mar 12 – 18, 2028 · W11",
            rangeSizer: "Sep 28 – Oct 28, 2028 · W53",
        });
        expect(custom.sizer).toBe("Sep 28 – Oct 28, 2028 · W53");
        expect(timeNavigatorSizer({
            format: formatters("en-US"), period: "day", compact: false, shortLabel: false, hasRangeLabel: false,
        })).toBeTruthy();
    });
});
