/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Drafts (#879): schema-directed lifting of a domain value into its draft, the
 * unconditional completeness check that turns a draft back into a domain
 * value, and how a draft presents against the value it began from.
 *
 * @packageDocumentation
 */
import { OptionType, StringType, encodeBeast2For, equalFor, none, some, unchangedFor, variant, type EastType, type EastTypeValue, type VariantType, type ValueTypeOf } from "@elaraai/east";
import { EditingBatchReadinessType, EditingIssueType, EditingReadinessType, type EditingDraftFieldType } from "@elaraai/east-ui/internal";
import { DRAFT_ISSUE_TEXT } from "./messages.js";
import { conflictSteps, type ConflictPoint, type ConflictStep } from "./merge.js";

type Issue = ValueTypeOf<typeof EditingIssueType>;
/** One field of a draft, whatever its type: missing, a value, or the text typed that could not be read. */
type DraftField = ValueTypeOf<ReturnType<typeof EditingDraftFieldType>>;
/** A batch's readiness — every draft's issues together. */
export type BatchReadiness = ValueTypeOf<typeof EditingBatchReadinessType>;

/** What an issue refuses its entry for: something still missing, or something refused. */
export type IssueKind = "incomplete" | "invalid";

/**
 * The kind each issue was raised with. A batch's readiness holds every
 * entry's issues under ONE kind — the wire's, which patch events carry — so
 * an entry whose own issue is only incomplete would read as invalid beside
 * another's invalid one. The kind rides beside the issue, renderer-side, from
 * where it is raised to where an entry is marked for it.
 */
const issueKinds = new WeakMap<Issue, IssueKind>();

/**
 * Raise an issue of a kind — every issue a draft check or an author's check
 * raises is raised through here, so its entry is marked for its own refusal.
 *
 * @param kind - What it refuses its entry for
 * @param issue - The issue
 * @returns The issue
 */
export function raiseIssue(kind: IssueKind, issue: Issue): Issue {
    issueKinds.set(issue, kind);
    return issue;
}

/**
 * What an issue refuses its entry for — the kind it was raised with, else its
 * batch's.
 *
 * @param issue - One of `readiness`'s issues
 * @param readiness - The batch it came in
 * @returns Its kind
 */
export function kindOfIssue(issue: Issue, readiness: Exclude<BatchReadiness, { type: "ready" }>): IssueKind {
    return issueKinds.get(issue) ?? readiness.type;
}

/**
 * Lift a domain value into its draft: every field wrapped as a value; group
 * child arrays and entry variants keep their structure.
 *
 * @param type - The draft schema
 * @param value - The domain value
 * @returns The draft
 * @throws {Error} When the schema is not a draft schema
 */
export function liftDraft(type: EastType, value: unknown): unknown {
    if (type.type === "Variant" && "missing" in type.cases && "value" in type.cases && "invalid" in type.cases) return variant("value", value);
    if (type.type === "Struct") {
        const record = value as Record<string, unknown>;
        return Object.fromEntries(Object.entries(type.fields).map(([key, child]) => [key, liftDraft(child, record[key])]));
    }
    if (type.type === "Array") return (value as unknown[]).map(v => liftDraft(type.value, v));
    if (type.type === "Variant") {
        const entry = value as ValueTypeOf<VariantType>;
        return variant(entry.type, liftDraft(type.cases[entry.type]!, entry.value));
    }
    throw new Error("Invalid draft schema");
}

/**
 * Check every field, including hidden and read-only fields. Missing Option
 * fields become none; invalid Option fields remain invalid. No other defaults
 * are invented. A value is returned only when the complete entry is ready.
 *
 * @param type - The draft schema
 * @param draft - The draft
 * @param entry - The entry's id, for its issues
 * @returns The domain value when the draft is ready; the value as far as it holds one — a field still missing, or one
 *   that could not be read, `undefined` — which a check of each field reads; and its readiness
 * @throws {Error} When the schema is not a draft schema
 */
export function normalizeDraft(type: EastType, draft: unknown, entry: string): { domain: unknown; held: unknown; readiness: BatchReadiness } {
    const missing: Issue[] = [];
    const invalid: Issue[] = [];
    const visit = (type: EastType, value: unknown, field?: string, row?: number): unknown => {
        if (type.type === "Variant" && "missing" in type.cases && "value" in type.cases && "invalid" in type.cases) {
            const state = value as DraftField;
            if (state.type === "value") return state.value;
            const domain = type.cases.value!;
            if (state.type === "missing" && domain.type === "Variant" && domain.cases.none?.type === "Null" && domain.cases.some !== undefined && Object.keys(domain.cases).length === 2) return none;
            (state.type === "invalid" ? invalid : missing).push(raiseIssue(state.type === "invalid" ? "invalid" : "incomplete", {
                entry, row: row === undefined ? none : some(BigInt(row)), field: field === undefined ? none : some(field),
                // The canonical English the patch events carry; a surface shows it in its words.
                message: state.type === "invalid" ? DRAFT_ISSUE_TEXT.invalid(state.value) : DRAFT_ISSUE_TEXT.required,
            }));
            return undefined;
        }
        if (type.type === "Struct") return Object.fromEntries(Object.entries(type.fields).map(([key, child]) => [key, visit(child, (value as Record<string, unknown>)[key], key, row)]));
        if (type.type === "Array") return (value as unknown[]).map((v, index) => visit(type.value, v, undefined, index));
        if (type.type === "Variant") {
            const arm = value as ValueTypeOf<VariantType>;
            return variant(arm.type, visit(type.cases[arm.type]!, arm.value, field, row));
        }
        throw new Error("Invalid draft schema");
    };
    const domain = visit(type, draft);
    const readiness: BatchReadiness = invalid.length ? variant("invalid", [...invalid, ...missing]) : missing.length ? variant("incomplete", missing) : variant("ready", null);
    return { domain: readiness.type === "ready" ? domain : undefined, held: domain, readiness };
}

/** One entry's readiness, as an author's check answers it. */
type Readiness = ValueTypeOf<typeof EditingReadinessType>;

/** What an author's check that refused without a word says — canonical English, carried to the host. */
const AUTHOR_TEXT = {
    incomplete: "This entry is not ready yet",
    invalid: "This entry is invalid",
    failed: (message: string) => `Readiness check failed: ${message}`,
} as const;

/**
 * The author's readiness check over drafted WHOLE entries — the session's
 * `ready` for a collection whose drafts are whole entries
 * (`Editing.Types.DraftField(E)`: the Plan, the SnapGrid). Every entry a draft
 * changed is encoded and checked in one call; an entry a draft left as the
 * source holds it is the source's to check. Each refusal becomes issues
 * raised with its own kind, and a check that throws refuses every entry it
 * was asked about.
 *
 * @param check - The wire's check — one readiness per `{ id, entry }`, in order
 * @param originals - The entries as the source holds them (the session's `originals`)
 * @param entryType - The entry's type
 * @returns The session's `ready`
 */
export function wholeEntryReadiness(
    check: (batch: { id: string; entry: Uint8Array }[]) => readonly Readiness[],
    originals: () => ReadonlyMap<string, { draft: unknown }> | undefined,
    entryType: EastTypeValue,
): (entries: ReadonlyMap<string, { draft: unknown }>) => BatchReadiness {
    const encode = encodeBeast2For(entryType);
    const same = unchangedFor(entryType);
    const valueOf = (entry: { draft: unknown } | undefined): { value: unknown } | undefined => {
        const draft = entry?.draft as { type: string; value: unknown } | undefined;
        return draft?.type === "value" ? { value: draft.value } : undefined;
    };
    return (entries) => {
        const was = originals();
        const batch: { id: string; entry: Uint8Array }[] = [];
        for (const [id, entry] of entries) {
            const now = valueOf(entry);
            if (now === undefined) continue;
            const before = valueOf(was?.get(id));
            if (before !== undefined && same(before.value, now.value)) continue;
            batch.push({ id, entry: encode(now.value) });
        }
        if (batch.length === 0) return variant("ready", null);
        let results: readonly Readiness[];
        try { results = check(batch); }
        catch (err) {
            const failed: Readiness = variant("invalid", [{ field: "", message: AUTHOR_TEXT.failed(err instanceof Error ? err.message : String(err)) }]);
            results = batch.map(() => failed);
        }
        const issues: Issue[] = [];
        let invalid = false;
        results.forEach((result, i) => {
            if (result.type === "ready") return;
            invalid ||= result.type === "invalid";
            const entry = batch[i]!.id;
            if (result.value.length === 0) issues.push(raiseIssue(result.type, { entry, row: none, field: none, message: AUTHOR_TEXT[result.type] }));
            for (const issue of result.value) {
                issues.push(raiseIssue(result.type, { entry, row: none, field: issue.field === "" ? none : some(issue.field), message: issue.message }));
            }
        });
        return issues.length > 0 ? variant(invalid ? "invalid" : "incomplete", issues) : variant("ready", null);
    };
}

/**
 * A builder's readiness with its numbers' bounds held (#1585): each entry a draft changed from the one it began from
 * has its fields its bounds don't hold refused as a field still missing is — the builder's issues of them, over the
 * value the draft holds as far as it holds one — beside the builder's own checks, so its Save waits. An entry drafted
 * back to what it began from holds no Save, nor does one no draft changed: the builder flags those where it draws them.
 *
 * @param type - The draft schema
 * @param breaches - An entry's issues of its bounds, given its id and the value its draft holds
 * @param originals - The entries as the source holds them (the session's `originals`)
 * @param ready - The builder's own checks; none by default
 * @returns The session's `ready`
 */
export function boundedReadiness<E extends { readonly draft: unknown }>(
    type: EastType,
    breaches: (id: string, held: unknown) => readonly Issue[],
    originals: () => ReadonlyMap<string, { readonly draft: unknown }> | undefined,
    ready?: ((entries: ReadonlyMap<string, E>) => BatchReadiness) | undefined,
): (entries: ReadonlyMap<string, E>) => BatchReadiness {
    const same = unchangedFor(OptionType(type));
    const optionOf = (draft: unknown) => (draft === undefined ? none : some(draft));
    return (entries) => {
        const own = ready?.(entries);
        const issues: Issue[] = [];
        let invalid = false;
        if (own !== undefined && own.type !== "ready") {
            invalid = own.type === "invalid";
            for (const issue of own.value) issues.push(issue);
        }
        const was = originals();
        for (const [id, entry] of entries) {
            if (entry.draft === undefined || same(optionOf(was?.get(id)?.draft), some(entry.draft))) continue;
            for (const issue of breaches(id, normalizeDraft(type, entry.draft, id).held)) {
                invalid ||= issueKinds.get(issue) === "invalid";
                issues.push(issue);
            }
        }
        return issues.length > 0 ? variant(invalid ? "invalid" : "incomplete", issues) : variant("ready", null);
    };
}

/** How a draft shows: whether it differs, and what stands in its way. */
export interface DraftPresentation {
    /** It differs from the value it began from. */
    pending: boolean;
    /** A field could not be read, or a check refused it. */
    invalid: boolean;
    /** A field is still missing. */
    incomplete: boolean;
    /** Each field's issue, in the surface's words. */
    issues: ReadonlyMap<string, string>;
    /** It was never applied, so discarding it drops it. */
    discardable: boolean;
    /** Where it holds a conflict not yet chosen — the parts that wear the warn ring ({@link conflictMarks}); none for none. */
    conflicts?: ConflictMarks | undefined;
}

const nameEqual = equalFor(StringType);

/** Where an entry, or one child row of it, holds a conflict not yet chosen: the parts that wear the warn ring. */
export interface ConflictMarks {
    /** Each field a conflict is in. */
    readonly fields: ReadonlySet<string>;
    /**
     * Where in each field its conflicts are: each one's steps past the field — a `Dict`'s key as East prints it, a
     * struct's field, an item, a case — none for one at the field whole. What a part shown on its own, a column
     * made from a field's members, is marked by.
     */
    readonly within: ReadonlyMap<string, readonly (readonly ConflictStep[])[]>;
    /** Whether the entry — or the child row — is one itself: both added it, or one side removed it. */
    readonly whole: boolean;
}

/**
 * Where an entry's conflicts are, field by field — or, given a child row
 * (its group's children field and its index), that row's: what the warn
 * ring marks on a canvas, a field's part for each conflict in it and the
 * whole for one at the entry itself. The draft's own wrappers are no step of
 * the entry's, and a choice of a variant on the way down (a group or a row
 * of a sheet with loose rows) is passed over.
 *
 * @param points - The entry's conflicts still to choose
 * @param type - The entry's draft type
 * @param child - A child row: its group's children field and its index there
 * @returns Its marks; `undefined` where none falls on it
 */
export function conflictMarks(points: readonly ConflictPoint[] | undefined, type: EastType, child?: { readonly field: string; readonly index: number }): ConflictMarks | undefined {
    if (points === undefined || points.length === 0) return undefined;
    const fields = new Set<string>();
    const within = new Map<string, (readonly ConflictStep[])[]>();
    let whole = false;
    for (const point of points) {
        const steps = conflictSteps(type, point.at);
        const lead = steps.findIndex((step) => step.kind !== "case");
        let at = lead < 0 ? [] : steps.slice(lead);
        if (child !== undefined) {
            const [field, item] = at;
            if (field?.kind !== "field" || !nameEqual(field.name, child.field) || item?.kind !== "item" || Number(item.index) !== child.index) continue;
            at = at.slice(2);
        }
        const head = at.findIndex((step) => step.kind !== "case");
        const first = head < 0 ? undefined : at[head]!;
        if (first === undefined) whole = true;
        else if (first.kind === "field") {
            fields.add(first.name);
            within.set(first.name, [...(within.get(first.name) ?? []), at.slice(head + 1)]);
        }
    }
    return fields.size === 0 && !whole ? undefined : { fields, within, whole };
}

/** A draft with nothing to show. */
export const CLEAN_DRAFT: DraftPresentation = { pending: false, invalid: false, incomplete: false, issues: new Map(), discardable: false };

/** One draft to present — an entry's, or one child row of it. */
export interface DraftToPresent {
    /** The draft's schema. */
    type: EastType;
    /** The draft. */
    current: unknown;
    /** The acknowledged value it began from — `undefined` for one never applied. */
    before: unknown;
    /** The entry's id. */
    entry: string;
    /** The child row's index in its group, when the draft is a child row's (`-1` for one the group no longer holds). */
    row?: number | undefined;
    /** The batch's readiness, for the author's issues. */
    readiness?: BatchReadiness | undefined;
    /** Whether the session can take a gesture now. */
    writable: boolean;
    /** An issue's text in the surface's words. */
    text: (message: string) => string;
}

/**
 * Present a draft against the value it began from: its schema check's field
 * issues, then the batch's issues addressed to it (an entry's own, or its
 * child row's), each in the surface's words.
 *
 * @param d - The draft to present
 * @returns The presentation
 */
export function presentDraft(d: DraftToPresent): DraftPresentation {
    const checked = normalizeDraft(d.type, d.current, d.entry).readiness;
    const issues = new Map<string, string>();
    if (checked.type !== "ready") for (const issue of checked.value) {
        if (issue.field.type === "some" && issue.row.type === "none") issues.set(issue.field.value, d.text(issue.message));
    }
    const readiness = d.readiness;
    const related = readiness !== undefined && readiness.type !== "ready"
        ? readiness.value.filter(issue => issue.entry === d.entry && (d.row === undefined || issue.row.type === "some" && issue.row.value === BigInt(d.row))) : [];
    for (const issue of related) {
        if (issue.field.type === "some" && (d.row !== undefined || issue.row.type === "none") && !issues.has(issue.field.value)) issues.set(issue.field.value, d.text(issue.message));
    }
    // Each draft is marked for its OWN issues' kind, never the batch's: a row
    // whose check found it incomplete stays incomplete beside an invalid one.
    const invalid = checked.type === "invalid" || (readiness !== undefined && readiness.type !== "ready"
        && related.some(issue => kindOfIssue(issue, readiness) === "invalid"));
    return {
        pending: !unchangedFor(OptionType(d.type))(d.before === undefined ? none : some(d.before), some(d.current)),
        invalid, incomplete: !invalid && (checked.type === "incomplete" || related.length > 0), issues,
        discardable: d.before === undefined && d.writable,
    };
}
