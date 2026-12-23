/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * No dialogs and no modals, of any kind, in a renderer
 * (libs/east-ui/CLAUDE.md › No dialogs): what both renderer packages' lint
 * refuses, as lists their configs spread into ESLint's own rules.
 *
 * A dialog is refused however it is reached:
 *
 * - **by name**, from any module or written here — an import, a component
 *   or a function called `Dialog`, `AlertDialog`, `Modal`, `CommandPalette`
 *   (or `ConfirmDialog`, `useDialog`, `SettingsModal`, …);
 * - **by the element** — `<dialog>`, `as="dialog"`, `chakra.dialog`,
 *   `createElement("dialog")` and `showModal()`;
 * - **by what makes an overlay modal** — a `modal` prop that is not
 *   `false`, a `modal: true` option, `aria-modal`, and `role="alertdialog"`;
 * - **by the package** — a library whose one job is to draw one;
 * - **by the browser's own** — `alert`, `confirm` and `prompt`, which
 *   ESLint's `no-alert` refuses and each config turns on beside these.
 *
 * `role="dialog"` stays: it is the ARIA role of a popover that holds
 * controls, and says nothing of being modal.
 *
 * A config that already lists `no-restricted-syntax` for some files spreads
 * {@link NO_MODAL_SYNTAX} into that list too: a later block replaces a
 * rule's options, it does not add to them.
 */

/** What to draw in a dialog's place, said with every refusal. */
export const INSTEAD_OF_A_MODAL = "East has no dialog, no command palette and no modal. A confirmation before a destructive or irreversible act, and a form that makes or names something, are each a popover anchored to the control that opened it: SliceEditPopover, and in e3-ui-components ConfirmPopover and NamePopover. See docs/conventions/EAST_UI_DESIGN_GATE.md.";

// A name that says dialog, modal or command palette, wherever it sits in the
// name: `Dialog`, `AlertDialog`, `useDialog`, `ConfirmDialog`, `Modal`,
// `ModalOverlay`, `SettingsModal`, `CommandPalette`, `Cmdk`, `KBar`. An
// upper-case letter starts each word, so `dialog` (a role), `modal` (an
// option) and `Modality` are not names of one.
const NAMED = "/Dialog|Modal(?![a-z])|CommandPalette|^(Cmdk|CommandMenu|KBar)/";

/**
 * `no-restricted-syntax` entries: a dialog or a modal by name, by element
 * and by what makes an overlay modal.
 */
export const NO_MODAL_SYNTAX = [
    // By name: imported from any module…
    { selector: `ImportSpecifier[imported.name=${NAMED}]`, message: `No dialog, modal or command palette is imported, from any module. ${INSTEAD_OF_A_MODAL}` },
    { selector: `ImportDefaultSpecifier[local.name=${NAMED}]`, message: `No dialog, modal or command palette is imported, from any module. ${INSTEAD_OF_A_MODAL}` },
    // …drawn…
    { selector: `JSXOpeningElement > JSXIdentifier[name=${NAMED}]`, message: `No dialog, modal or command palette is drawn. ${INSTEAD_OF_A_MODAL}` },
    { selector: `JSXOpeningElement > JSXMemberExpression JSXIdentifier[name=${NAMED}]`, message: `No dialog, modal or command palette is drawn. ${INSTEAD_OF_A_MODAL}` },
    // …or written here.
    { selector: `FunctionDeclaration[id.name=${NAMED}]`, message: `No dialog, modal or command palette is written here. ${INSTEAD_OF_A_MODAL}` },
    { selector: `VariableDeclarator[id.name=${NAMED}]`, message: `No dialog, modal or command palette is written here. ${INSTEAD_OF_A_MODAL}` },
    { selector: `ClassDeclaration[id.name=${NAMED}]`, message: `No dialog, modal or command palette is written here. ${INSTEAD_OF_A_MODAL}` },
    // By the element.
    { selector: "JSXOpeningElement > JSXIdentifier[name='dialog']", message: `No <dialog> element. ${INSTEAD_OF_A_MODAL}` },
    { selector: "JSXAttribute[name.name='as'][value.value='dialog']", message: `No <dialog> element. ${INSTEAD_OF_A_MODAL}` },
    { selector: "MemberExpression[object.name='chakra'][property.name='dialog']", message: `No <dialog> element. ${INSTEAD_OF_A_MODAL}` },
    { selector: "CallExpression[callee.name='chakra'][arguments.0.value='dialog']", message: `No <dialog> element. ${INSTEAD_OF_A_MODAL}` },
    { selector: "CallExpression[callee.property.name='createElement'][arguments.0.value='dialog']", message: `No <dialog> element. ${INSTEAD_OF_A_MODAL}` },
    { selector: "CallExpression[callee.property.name='showModal']", message: `showModal() opens a modal dialog. ${INSTEAD_OF_A_MODAL}` },
    // By what makes an overlay modal: a `modal` prop that is anything but
    // `false`, and a `modal` option that is `true` (the theme's `modal`
    // layer is a token's name, and holds an object).
    { selector: "JSXAttribute[name.name='modal'][value.expression.value!=false]", message: `An overlay is never modal: leave \`modal\` out or write \`modal={false}\`. ${INSTEAD_OF_A_MODAL}` },
    { selector: "Property[key.name='modal'][value.value=true]", message: `An overlay is never modal: leave \`modal\` out or write \`modal: false\`. ${INSTEAD_OF_A_MODAL}` },
    { selector: "JSXAttribute[name.name='aria-modal']", message: `aria-modal marks a modal. ${INSTEAD_OF_A_MODAL}` },
    { selector: "JSXAttribute[name.name='role'][value.value='alertdialog']", message: `role="alertdialog" is a modal confirmation. ${INSTEAD_OF_A_MODAL}` },
];

/**
 * `no-restricted-imports` `patterns` entries: the packages whose one job is
 * to draw a dialog, a modal or a command palette, under any import form.
 */
export const NO_MODAL_MODULES = [{
    group: [
        "react-modal", "react-aria-modal", "react-responsive-modal",
        "@radix-ui/react-dialog", "@radix-ui/react-alert-dialog",
        "@ark-ui/react/dialog", "@zag-js/dialog",
        "@reach/dialog", "@reach/alert-dialog",
        "cmdk", "kbar", "sweetalert", "sweetalert2",
    ],
    message: `This package draws a dialog, a modal or a command palette. ${INSTEAD_OF_A_MODAL}`,
}];
