/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * No dialogs and no modals (`eslint/no-modals.js`): each way a dialog is
 * reached, and that lint refuses it — by name from any module, drawn or
 * written here; by the element; by what makes an overlay modal; by a
 * package that draws one; by the browser's own — and each thing beside one
 * that lint leaves alone: a popover, a drawer, `modal={false}`,
 * `role="dialog"`, the theme's `modal` layer.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Linter } from "eslint";
import tsparser from "@typescript-eslint/parser";
import { INSTEAD_OF_A_MODAL, NO_MODAL_MODULES, NO_MODAL_SYNTAX } from "../../eslint/no-modals.js";

const linter = new Linter({ configType: "flat" });
const config: Linter.Config[] = [{
    files: ["**/*.tsx"],
    languageOptions: { parser: tsparser as Linter.Parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: {
        "no-restricted-syntax": ["error", ...NO_MODAL_SYNTAX],
        "no-restricted-imports": ["error", { patterns: NO_MODAL_MODULES }],
        "no-alert": "error",
    },
}];

/** The rule behind each report of a snippet, in the order lint gives them; a parse failure reads as its message. */
const said = (code: string): string[] => linter.verify(code, config, "case.tsx").map((m) => m.ruleId ?? m.message);

const SYNTAX = "no-restricted-syntax";
const IMPORTS = "no-restricted-imports";
const ALERT = "no-alert";

const refused: [name: string, code: string, rules: string[]][] = [
    // By name, from any module.
    ["Chakra's Dialog", `import { Dialog } from "@chakra-ui/react";`, [SYNTAX]],
    ["a dialog under another name", `import { Dialog as Sheet } from "@chakra-ui/react";`, [SYNTAX]],
    ["a dialog's hook", `import { useDialog } from "@ark-ui/react";`, [SYNTAX]],
    ["a dialog's part and its props", `import { DialogRoot, type DialogRootProps } from "@chakra-ui/react";`, [SYNTAX, SYNTAX]],
    ["an alert dialog", `import { AlertDialog } from "some-kit";`, [SYNTAX]],
    ["a modal's part", `import { ModalOverlay } from "some-kit";`, [SYNTAX]],
    ["this code's own dialog", `import { ConfirmDialog } from "./confirm.js";`, [SYNTAX]],
    ["a command palette", `import { CommandPalette } from "@elaraai/east-ui";`, [SYNTAX]],
    ["a default import named for one", `import Modal from "some-kit/modal";`, [SYNTAX]],
    // By the package.
    ["a modal library, by default import", `import Modal from "react-modal";`, [IMPORTS, SYNTAX]],
    ["a dialog library, by name", `import { Root } from "@radix-ui/react-dialog";`, [IMPORTS]],
    ["a command palette library, whole", `import * as Cmd from "cmdk";`, [IMPORTS]],
    ["an alert library, for its effect", `import "sweetalert2";`, [IMPORTS]],
    // Drawn.
    ["a dialog drawn", `const x = <Dialog />;`, [SYNTAX]],
    ["a dialog's part drawn", `const x = <Dialog.Root open />;`, [SYNTAX]],
    ["a dialog through a namespace", `const x = <Chakra.Dialog.Root />;`, [SYNTAX]],
    ["a modal drawn", `const x = <SettingsModal />;`, [SYNTAX]],
    // Written here.
    ["a dialog written as a function", `function ConfirmDialog() { return null; }`, [SYNTAX]],
    ["a modal written as a constant", `const PublishModal = () => null;`, [SYNTAX]],
    ["a modal written as a class", `class Modal {}`, [SYNTAX]],
    // By the element.
    ["the dialog element", `const x = <dialog open />;`, [SYNTAX]],
    ["an element drawn as a dialog", `const x = <Box as="dialog" />;`, [SYNTAX]],
    ["chakra's dialog element", `const D = chakra.dialog;`, [SYNTAX]],
    ["chakra's dialog element, called", `const D = chakra("dialog");`, [SYNTAX]],
    ["a dialog element made by hand", `const d = document.createElement("dialog");`, [SYNTAX]],
    ["a dialog opened modal", `ref.current.showModal();`, [SYNTAX]],
    // By what makes an overlay modal.
    ["a modal popover", `const x = <Popover.Root modal />;`, [SYNTAX]],
    ["a modal popover, said outright", `const x = <Popover.Root modal={true} />;`, [SYNTAX]],
    ["a popover that may be modal", `const x = <Popover.Root modal={narrow} />;`, [SYNTAX]],
    ["a modal option", `const api = usePopover({ modal: true });`, [SYNTAX]],
    ["aria-modal", `const x = <div aria-modal="true" />;`, [SYNTAX]],
    ["an alert dialog's role", `const x = <div role="alertdialog" />;`, [SYNTAX]],
    // By the browser's own.
    ["the browser's confirm", `if (confirm("Delete?")) run();`, [ALERT]],
    ["the browser's alert", `window.alert("Saved");`, [ALERT]],
    ["the browser's prompt", `const name = prompt("Name?");`, [ALERT]],
];

const allowed: [name: string, code: string][] = [
    ["a popover, a drawer and a tooltip", `import { Popover, Portal, Drawer, Tooltip } from "@chakra-ui/react";`],
    ["a popover that says it is not modal", `const x = <Popover.Root open modal={false} />;`],
    ["an option that says it is not modal", `const api = usePopover({ modal: false });`],
    ["a popover's ARIA role", `const x = <Box role="dialog" aria-label="Filters" />;`],
    ["the popovers found by their role", `const dialogs = document.querySelectorAll('[role="dialog"]');`],
    ["the theme's modal layer", `const tokens = { zIndex: { modal: { value: 1400 } }, shadows: { modal: { value: "none" } } };`],
    ["the modal layer by name", `const layer: "overlay" | "modal" = "modal";`],
    ["an option read off an object", `const { modal } = options;`],
    ["a word that only starts like one", `import { getInteractionModality } from "some-kit"; const Modality = 1;`],
    ["the confirmation that takes a dialog's place", `function ConfirmPopover() { return null; } const x = <ConfirmPopover />;`],
    ["a name asked for in a popover", `import { NamePopover } from "./name-popover.js"; const x = <NamePopover />;`],
];

test("lint refuses a dialog or a modal, however it is reached", () => {
    for (const [name, code, rules] of refused) assert.deepEqual(said(code), rules, name);
});

test("lint leaves a popover, a drawer and the word alone", () => {
    for (const [name, code] of allowed) assert.deepEqual(said(code), [], name);
});

test("every refusal says what to draw in a dialog's place", () => {
    for (const entry of [...NO_MODAL_SYNTAX, ...NO_MODAL_MODULES]) {
        assert.ok(entry.message.endsWith(INSTEAD_OF_A_MODAL), entry.message);
    }
    assert.match(INSTEAD_OF_A_MODAL, /SliceEditPopover/);
    assert.match(INSTEAD_OF_A_MODAL, /EAST_UI_DESIGN_GATE\.md/);
});
