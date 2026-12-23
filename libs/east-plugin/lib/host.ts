import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The agents a plugin of East's runs in. */
export type Host = 'claude' | 'codex' | 'antigravity';

// Bundled entry points all live in .build/<component>; shared dist entries use the same depth.
export const isCodex = existsSync(fileURLToPath(new URL('../../.codex-plugin/plugin.json', import.meta.url)));

/**
 * A text written in Claude Code's names, in a host's own: how each names a
 * plugin's tools and skills, and the host itself.
 *
 * @param text - The text, as written for Claude Code
 * @param host - The host that reads it (default: the one this plugin is assembled for)
 * @returns The text in the host's names
 */
export function hostText(text: string, host: Host = isCodex ? 'codex' : 'claude'): string {
  switch (host) {
    case 'claude':
      return text;
    case 'codex':
      return text.replaceAll('mcp__plugin_east_east__', '')
        .replaceAll('/east:', '$east-codex-plugin:').replaceAll('Claude Code', 'Codex');
    case 'antigravity':
      // Antigravity runs the plugin Claude Code installs: its tools go by their
      // own names on the plugin's MCP server, and its skills by theirs.
      return text.replaceAll('mcp__plugin_east_east__', '')
        .replaceAll('/east:', '').replaceAll('Claude Code', 'Antigravity');
  }
}
