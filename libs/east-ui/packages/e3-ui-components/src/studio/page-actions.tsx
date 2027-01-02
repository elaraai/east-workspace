/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A page's actions (east-workspace#1895) — what an author does to a page, or a
 * template, from one menu, More: the same on its card in the page library, in
 * the frame that shows the page, and in the builder there.
 *
 * - **Duplicate…** names a copy in a popover hung from More: its name offered
 *   as `<title> copy`, its project and — a page's — its tags. A page's copy is
 *   a new page that starts as a draft of the page as last saved; a template's
 *   is another template. One commit; a name the project holds is refused
 *   there, as New page refuses it.
 * - **Save as template…**, a page's, where its menu offers it: the builder's
 *   own popover ({@link StudioSaveTemplate}), hung from More — the page as last
 *   saved, as a template under a name.
 * - **Delete…** stands last, after a rule, and asks first, in a popover hung
 *   from More — never a dialog: what cannot be undone, the page named, and
 *   what goes with it in plain words, by what the page has. Confirmed, it is
 *   one commit that removes the entry as it was read, so a delete that meets
 *   a newer save is refused in the popover and deletes nothing; then, where
 *   the library was given an alerts record, a second commit removes the
 *   page's alerts.
 *
 * Every write is a patch built from the one entry its surface read by key
 * (`studio-east.ts`): none reads the pages record.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Box, Menu as ChakraMenu } from "@chakra-ui/react";
import { StringType, StructType, equalFor, isValueOf, some, type ValueTypeOf } from "@elaraai/east";
import { Fields } from "@elaraai/east-ui";
import { StudioEntryType, StudioKeyType, type StudioPagesWriteType } from "@elaraai/e3-ui/internal";
import { FieldForm, useFormatters, useKeptHistory, type EditHistory, type SnapGridEntryRef } from "@elaraai/east-ui-components";
import { useSlotStyles } from "@elaraai/east-ui-components/internal";
import { ConfirmPopover, ConfirmSentence, useUnsavedChanges, type LibraryNotice } from "../shared/library-frame.js";
import { NamePopover } from "../shared/name-popover.js";
import { TagsType, type Tags } from "../shared/tags-form.js";
import { writeRefusal } from "../shared/write-words.js";
import { useAlertsRead, type AlertsHandle } from "./alert-context.js";
import type { StudioPageActions } from "./builder.js";
import { useStudioMessages } from "./messages.js";
import { StudioSaveTemplate } from "./save-template.js";
import { studioEast } from "./studio-east.js";

/** A page's key. */
type Key = ValueTypeOf<typeof StudioKeyType>;
/** An entry of the pages record. */
type Entry = ValueTypeOf<typeof StudioEntryType>;
/** The pages record's write: its history and its patch write, and no read of it. */
type PagesWrite = ValueTypeOf<typeof StudioPagesWriteType>;

/** An entry of the pages record, as its surface read it: its key, and the entry. */
export interface PageRow {
    /** Its key. */
    readonly key: Key;
    /** The entry, as it was read. */
    readonly entry: Entry;
}

const keyEqual = equalFor(StudioKeyType);
const textEqual = equalFor(StringType);
const pageEqual = equalFor(StudioEntryType.fields.draft);

function isText(value: unknown): value is string {
    return isValueOf(value, StringType);
}

function isTags(value: unknown): value is Tags {
    return isValueOf(value, TagsType);
}

/** The menu's values: none of them a value of the builder's own menu. */
const DUPLICATE = "page-duplicate";
const TEMPLATE = "page-template";
const DELETE = "page-delete";

/** What a copy's form edits: a page's project and tags, a template's project alone. */
const PageCopyFormType = StructType({ project: StringType, tags: TagsType });
const TemplateCopyFormType = StructType({ project: StringType });
/** No name is taken before the commit: the surface holds no other entry's name, and the commit refuses one the project holds. */
const NONE_TAKEN = new Set<string>();

/** What {@link usePageActions} is given. */
export interface PageActionsOptions {
    /** The entry the actions are of, with its key, as its surface read it. */
    readonly row: PageRow;
    /** The pages record's write. */
    readonly pages: PagesWrite;
    /** The alerts record, bound; `undefined` where the library was given none. */
    readonly alerts: AlertsHandle | undefined;
    /** Whether the menu offers Save as template…: a card's and the page's frame's do; the builder's own toolbar holds it. */
    readonly template: boolean;
    /** Where the builder keeps the page's history: what the delete's question counts the unsaved changes of. */
    readonly historyKey: string;
    /** Told a copy was made, with its key and whether it is a template's: its host opens it in the builder. */
    readonly onDuplicated: (key: Key, template: boolean) => void;
    /** Told the entry was deleted, with what to say of it: its host shows the library, and the notice. */
    readonly onDeleted: (notice: LibraryNotice) => void;
}

/** The builder's history of a page, held while its delete's question is open: what goes with the page once it is deleted. */
type Drafts = MutableRefObject<EditHistory<SnapGridEntryRef> | undefined>;

/** What a delete's question says goes with the entry: read once the question has opened. */
function DeleteWords({ row, alerts, historyKey, drafts }: Pick<PageActionsOptions, "row" | "alerts" | "historyKey"> & { readonly drafts: Drafts }) {
    const m = useStudioMessages();
    const words = useFormatters();
    // The changes that wait unsaved in the builder, which go with the page: the builder's own history of it.
    const history = useKeptHistory<SnapGridEntryRef>(historyKey);
    const unsaved = useUnsavedChanges(history);
    useEffect(() => {
        drafts.current = history;
        return () => { drafts.current = undefined; };
    }, [drafts, history]);
    const held = useAlertsRead(alerts);
    const { key, entry } = row;
    const set = useMemo(() => {
        let n = 0;
        if (held !== undefined) for (const alert of held.values()) if (keyEqual(alert.page, key)) n++;
        return n;
    }, [held, key]);
    if (entry.kind.type === "template") return <ConfirmSentence>{m.deleteTemplateKeeps()}</ConfirmSentence>;
    const live = entry.live.type === "some" ? entry.live.value : undefined;
    const also = m.deleteAlso({
        draft: live !== undefined && !pageEqual(live.page, entry.draft),
        unsaved, unsavedCount: words.number(unsaved), alerts: set, alertsCount: words.number(set),
    });
    return (
        <>
            <ConfirmSentence>{live === undefined ? m.deleteNeverPublished() : m.deleteLive({ version: m.version({ version: words.number(live.version) }) })}</ConfirmSentence>
            {also !== undefined && <ConfirmSentence>{also}</ConfirmSentence>}
            {live !== undefined && <ConfirmSentence>{m.deleteOpens()}</ConfirmSentence>}
        </>
    );
}

/** Props of {@link CopyPopover}. */
interface CopyPopoverProps {
    readonly row: PageRow;
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    /** What it hangs from: More, and what else hangs from it. */
    readonly anchor: ReactNode;
    /** Makes the copy under the key, with the tags — resolving to what refused it, or `undefined` once it is made. */
    readonly onCopy: (key: Key, tags: Tags) => Promise<string | undefined>;
}

/**
 * Duplicate's popover: New page's, opened from the entry — its name offered
 * as `<title> copy`, the entry's project, and a page's tags.
 */
function CopyPopover({ row, open, onOpenChange, anchor, onCopy }: CopyPopoverProps) {
    const m = useStudioMessages();
    const edit = useSlotStyles("sliceEdit");
    const template = row.entry.kind.type === "template";
    // The form as it was last told, read as the commit lands whether or not the popover has drawn again by then. Each
    // opening starts from the entry's own project and tags.
    const [form, setForm] = useState({ project: row.key.project, tags: row.entry.tags });
    const latest = useRef(form);
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) setForm({ project: row.key.project, tags: row.entry.tags });
    }
    useLayoutEffect(() => {
        latest.current = form;
    }, [form]);
    const specs = useMemo(() => (template
        ? Fields.specs(TemplateCopyFormType, { project: Fields.text({ label: m.pageProject() }) })
        : Fields.specs(PageCopyFormType, { project: Fields.text({ label: m.pageProject() }), tags: Fields.tags({ label: m.tags(), help: m.pageTagsHelp() }) })), [template, m]);
    const value = useMemo(() => (template ? { project: form.project } : form), [template, form]);
    const onField = useCallback((path: readonly string[], next: unknown) => {
        if (textEqual(path[0] ?? "", "project")) {
            if (!isText(next)) return;
            latest.current = { ...latest.current, project: next };
            setForm(latest.current);
        } else if (isTags(next)) {
            latest.current = { ...latest.current, tags: next };
            setForm(latest.current);
        }
    }, []);
    const copy = (name: string) => {
        const project = latest.current.project.trim();
        if (textEqual(project, "")) return Promise.resolve(m.pageProjectMissing());
        return onCopy({ project, page: name }, latest.current.tags);
    };
    return (
        <NamePopover
            open={open}
            onOpenChange={onOpenChange}
            anchor={anchor}
            label={<>{m.duplicate()} · <Box as="span" css={edit.clauseField}>{row.entry.title}</Box></>}
            placeholder={template ? m.templateName() : m.pageName()}
            initial={m.copyNameFor({ title: row.entry.title })}
            taken={NONE_TAKEN}
            missing={template ? m.templateNameMissing() : m.pageNameMissing()}
            nameTaken={(name) => m.nameTaken({ name })}
            confirm={m.duplicate()}
            cancel={m.cancel()}
            noAnswer={m.writeNoAnswer()}
            onConfirm={copy}
        >
            <Box as="span" css={edit.hint} data-page-copy-hint="">{m.copyHint({ template })}</Box>
            <Box data-page-copy-form="">
                {/* Live: a project typed is told as it is typed, so the commit — a press that may move no focus — reads it. */}
                <FieldForm specs={specs} value={value} onChange={onField} live />
            </Box>
        </NamePopover>
    );
}

/**
 * A page's actions, for the menu that shows them — see the module docs.
 *
 * @param options - The entry, the records' writes, whether the menu offers Save as template…, and who is told
 * @returns The menu's items, its picks, its popovers hung from the menu's chip, and whether one is open
 */
export function usePageActions({ row, pages, alerts, template, historyKey, onDuplicated, onDeleted }: PageActionsOptions): StudioPageActions {
    const m = useStudioMessages();
    const east = studioEast();
    const [asking, setAsking] = useState<"duplicate" | "template" | "delete" | undefined>(undefined);
    const { key, entry } = row;
    const isTemplate = entry.kind.type === "template";
    const title = entry.title;
    const offersTemplate = template && !isTemplate;

    const items = useMemo(() => (
        <>
            <ChakraMenu.Item value={DUPLICATE}>{m.duplicateItem()}</ChakraMenu.Item>
            {offersTemplate && <ChakraMenu.Item value={TEMPLATE}>{m.saveAsTemplateItem()}</ChakraMenu.Item>}
            <ChakraMenu.Separator />
            <ChakraMenu.Item value={DELETE} data-destructive="">{m.deleteItem()}</ChakraMenu.Item>
        </>
    ), [m, offersTemplate]);
    const onSelect = useCallback((value: string) => {
        if (textEqual(value, DUPLICATE)) setAsking("duplicate");
        else if (textEqual(value, TEMPLATE)) setAsking("template");
        else if (textEqual(value, DELETE)) setAsking("delete");
    }, []);

    // A copy: a page's a new page from its draft, with the tags given; a template's another template. One commit, which
    // refuses a name the project holds.
    const onCopy = useCallback(async (to: Key, tags: Tags): Promise<string | undefined> => {
        const patch = isTemplate ? east.newTemplate(to, to.page, entry.draft) : east.newPage(to, to.page, some(entry.draft), tags);
        const outcome = await pages.commit.patch("", patch);
        if (outcome.type === "conflict") return m.nameTaken({ name: to.page });
        const refused = writeRefusal(outcome, m, (of) => east.nameWriteRefusal(of, to.page));
        if (refused.type === "some") return refused.value;
        onDuplicated(to, isTemplate);
        return undefined;
    }, [isTemplate, east, entry, pages, m, onDuplicated]);

    // Save as template: the page's draft as last saved, under a name — one commit, refused where the project holds it.
    const saveTemplate = useMemo(() => ({
        title,
        enabled: !isTemplate,
        taken: NONE_TAKEN,
        onSave: async (name: string) => {
            const outcome = await pages.commit.patch("", east.newTemplate({ project: key.project, page: name }, name, entry.draft));
            return outcome.type === "conflict" ? some(m.nameTaken({ name })) : writeRefusal(outcome, m, (of) => east.nameWriteRefusal(of, name));
        },
    }), [title, isTemplate, pages, east, key, entry, m]);

    // The delete: the entry removed as it was read — a newer save refuses it, and nothing is deleted — then the changes
    // that waited unsaved in the builder, which go with it, and the page's alerts, where the library was given their record.
    const drafts: Drafts = useRef<EditHistory<SnapGridEntryRef> | undefined>(undefined);
    const onDelete = useCallback(async (): Promise<string | undefined> => {
        // Capture the page's history before the delete commits: reactive unmounting of DeleteWords clears `drafts.current`.
        const history = drafts.current;
        const outcome = await pages.commit.patch("", east.deleteEntry(key, entry));
        if (outcome.type === "conflict") return m.deleteConflict({ title });
        const refused = writeRefusal(outcome, m, (of) => east.nameWriteRefusal(of, title), m.deleteUnknown());
        if (refused.type === "some") return refused.value;
        history?.discard();
        let notice: LibraryNotice = { status: "success", text: m.deleted({ title }) };
        if (alerts !== undefined && !isTemplate) {
            const patch = east.deleteAlertsOf(alerts.read(), key);
            if (patch.type === "patch" && patch.value.size > 0) {
                try {
                    const left = await alerts.commit.patch("", patch);
                    const why = writeRefusal(left, m, (of) => east.nameWriteRefusal(of, title), m.deleteUnknown());
                    if (left.type === "conflict" || why.type === "some") {
                        notice = { status: "error", text: m.alertsKept({ title, why: why.type === "some" ? why.value : m.deleteConflict({ title }) }) };
                    }
                } catch (err) {
                    notice = { status: "error", text: m.alertsKept({ title, why: err instanceof Error ? err.message : String(err) }) };
                }
            }
        }
        onDeleted(notice);
        return undefined;
    }, [pages, east, key, entry, title, m, alerts, isTemplate, onDeleted]);

    const hang = useCallback((chip: ReactNode) => (
        <CopyPopover row={row} open={asking === "duplicate"} onOpenChange={(next) => setAsking(next ? "duplicate" : undefined)} onCopy={onCopy} anchor={
            <StudioSaveTemplate value={saveTemplate} open={asking === "template"} onOpenChange={(next) => setAsking(next ? "template" : undefined)} anchor={
                <ConfirmPopover open={asking === "delete"} onOpenChange={(next) => setAsking(next ? "delete" : undefined)} anchor={chip}
                    head={m.cannotUndo()} title={m.deleteAsk({ title })} cancel={m.cancel()} confirm={m.deleteVerb({ template: isTemplate })} noAnswer={m.writeNoAnswer()} onConfirm={onDelete}>
                    <DeleteWords row={row} alerts={alerts} historyKey={historyKey} drafts={drafts} />
                </ConfirmPopover>
            } />
        } />
    ), [row, asking, onCopy, saveTemplate, m, title, isTemplate, onDelete, alerts, historyKey]);

    return useMemo(() => ({ items, onSelect, hang, open: asking !== undefined }), [items, onSelect, hang, asking]);
}
