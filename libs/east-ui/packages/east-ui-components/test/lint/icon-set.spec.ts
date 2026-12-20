/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * One icon set (`eslint/icon-set.js`): lint refuses Font Awesome's other
 * styles and every other icon set where it is imported, and leaves Font
 * Awesome's solid icons and what draws them alone.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Linter } from "eslint";
import tsparser from "@typescript-eslint/parser";
import { ONLY_SOLID_ICONS, THE_ICON_SET } from "../../eslint/icon-set.js";

const linter = new Linter({ configType: "flat" });
const config: Linter.Config[] = [{
    files: ["**/*.tsx"],
    languageOptions: { parser: tsparser as Linter.Parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { "no-restricted-imports": ["error", { patterns: ONLY_SOLID_ICONS }] },
}];

/** What lint says of a snippet: each report's message, in order. */
const said = (code: string): string[] => linter.verify(code, config, "case.tsx").map((m) => m.message);

const refused: [name: string, code: string][] = [
    ["Font Awesome's regular style", `import { faBell } from "@fortawesome/free-regular-svg-icons";`],
    ["Font Awesome's brands", `import { faGithub } from "@fortawesome/free-brands-svg-icons";`],
    ["Font Awesome Pro", `import { faBell } from "@fortawesome/pro-solid-svg-icons";`],
    ["Font Awesome's sharp style", `import { faBell } from "@fortawesome/sharp-solid-svg-icons";`],
    ["a kit of Font Awesome's", `import { faBell } from "@awesome.me/kit-abc/icons/classic/solid";`],
    ["react-icons, a set of it", `import { FaBell } from "react-icons/fa";`],
    ["react-icons, whole", `import * as icons from "react-icons";`],
    ["Lucide", `import { Bell } from "lucide-react";`],
    ["Chakra's icons", `import { BellIcon } from "@chakra-ui/icons";`],
    ["Heroicons", `import { BellIcon } from "@heroicons/react/24/solid";`],
    ["Tabler's", `import { IconBell } from "@tabler/icons-react";`],
    ["Phosphor's", `import { Bell } from "@phosphor-icons/react";`],
    ["Material's", `import Notifications from "@mui/icons-material/Notifications";`],
    ["Radix's", `import { BellIcon } from "@radix-ui/react-icons";`],
    ["Iconify", `import { Icon } from "@iconify/react";`],
];

const allowed: [name: string, code: string][] = [
    ["Font Awesome's solid icons", `import { faBell, faCaretDown } from "@fortawesome/free-solid-svg-icons";`],
    ["what draws them", `import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";`],
    ["an icon's name, as a type", `import type { IconName } from "@fortawesome/fontawesome-svg-core";`],
    ["Chakra itself", `import { Box, Icon } from "@chakra-ui/react";`],
    ["a file of this code's own named for icons", `import { glyphOf } from "./icons.js";`],
];

test("lint refuses an icon from any set but Font Awesome's solid one", () => {
    for (const [name, code] of refused) {
        const messages = said(code);
        assert.equal(messages.length, 1, name);
        assert.ok(messages[0]!.endsWith(THE_ICON_SET), `${name}: ${messages[0]}`);
    }
});

test("lint leaves Font Awesome's solid icons and what draws them alone", () => {
    for (const [name, code] of allowed) assert.deepEqual(said(code), [], name);
});

test("the refusal names the set to import from and where the design system says so", () => {
    assert.match(THE_ICON_SET, /@fortawesome\/free-solid-svg-icons/);
    assert.match(THE_ICON_SET, /app_design_system\/README\.md/);
});
