/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The click a drag ends with would land on the element it began on (or an
 * ancestor both ends share) — a chip dropped back where it was would select
 * itself. That one click is swallowed; any other click passes, and the next
 * press, or the end of the task, retires the guard.
 *
 * @packageDocumentation
 */

/**
 * Swallow the click a drag ends with.
 *
 * @param doc - The document the drag ran in
 * @param origin - The element it began on; none, and nothing is swallowed
 */
export function suppressClick(doc: Document, origin: Element | null): void {
    if (origin === null) return;
    const swallow = (event: MouseEvent): void => {
        const target = event.target;
        if (target instanceof Node && (origin.contains(target) || target.contains(origin))) {
            event.stopPropagation();
            event.preventDefault();
        }
        retire();
    };
    const retire = (): void => {
        doc.removeEventListener("click", swallow, { capture: true });
        doc.removeEventListener("pointerdown", retire, { capture: true });
        doc.removeEventListener("mousedown", retire, { capture: true });
    };
    doc.addEventListener("click", swallow, { capture: true });
    doc.addEventListener("pointerdown", retire, { capture: true });
    doc.addEventListener("mousedown", retire, { capture: true });
    setTimeout(retire, 0);
}
