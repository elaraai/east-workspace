/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Overlay components for displaying content above the main UI.
 *
 * @remarks
 * Overlay components include tooltips, menus, popovers and drawers. There is
 * no dialog and no command palette: a confirmation and a form each live in a
 * popover anchored to the control that opened it.
 * These components display content that floats above the main content layer.
 *
 * @packageDocumentation
 */

export { Tooltip } from "./tooltip/index.js";
export { Menu } from "./menu/index.js";
export { Drawer, drawer_open } from "./drawer/index.js";
export { Popover } from "./popover/index.js";
export { HoverCard } from "./hover-card/index.js";
export { ActionBar } from "./action-bar/index.js";
export { ToggleTip } from "./toggle-tip/index.js";
