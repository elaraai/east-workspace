/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * One icon set, held by lint (libs/east-ui/app_design_system/README.md ›
 * Icons): Font Awesome 6 Free, solid only. A renderer imports its icons from
 * `@fortawesome/free-solid-svg-icons` and draws them with
 * `@fortawesome/react-fontawesome`; every other Font Awesome style and every
 * other icon set is refused where it is imported.
 *
 * `ONLY_SOLID_ICONS` is a list of `patterns` entries for ESLint's
 * `no-restricted-imports`. Both renderer packages spread it into every block
 * that sets that rule, since a later block replaces an earlier one's options.
 */

/** What to do in another set's place, said with the refusal. */
export const THE_ICON_SET = "Icons are Font Awesome 6 Free, solid only: import from @fortawesome/free-solid-svg-icons. The design system has one icon set (libs/east-ui/app_design_system/README.md › Icons); an icon it lacks is proposed there, never brought in from another set.";

/** `no-restricted-imports` `patterns` entries: Font Awesome's other styles, and the other icon sets. */
export const ONLY_SOLID_ICONS = [
    {
        group: [
            "@fortawesome/free-regular-svg-icons",
            "@fortawesome/free-brands-svg-icons",
            "@fortawesome/pro-*",
            "@fortawesome/sharp-*",
            "@fortawesome/duotone-*",
            "@awesome.me/*",
        ],
        message: `Another Font Awesome style. ${THE_ICON_SET}`,
    },
    {
        group: [
            "react-icons",
            "react-icons/*",
            "lucide",
            "lucide-react",
            "@chakra-ui/icons",
            "heroicons",
            "@heroicons/*",
            "@tabler/icons",
            "@tabler/icons-react",
            "phosphor-react",
            "@phosphor-icons/*",
            "@mui/icons-material",
            "@mui/icons-material/*",
            "feather-icons",
            "react-feather",
            "@radix-ui/react-icons",
            "@iconify/*",
            "bootstrap-icons",
            "@ant-design/icons",
            "ionicons",
            "@primer/octicons-react",
            "@carbon/icons-react",
        ],
        message: `Another icon set. ${THE_ICON_SET}`,
    },
];
