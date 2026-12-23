import { writeSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { LISTED, type LintFinding, type LintReport } from "../lib/project-lint.js";

// lint-file.js <eslint config> <file>: the file's findings by the config, but
// for the rules that read types, as a `LintReport` in JSON on descriptor 3 (a
// config may print). Run by lib/project-lint.ts; not a hook itself.

/** What is used of eslint's flat config. */
interface ConfigBlock {
  plugins?: Record<string, { rules?: Record<string, { meta?: { docs?: { requiresTypeChecking?: unknown } } } | undefined> }>;
  rules?: Record<string, unknown>;
  languageOptions?: { parserOptions?: Record<string, unknown>; [key: string]: unknown };
  linterOptions?: Record<string, unknown>;
  [key: string]: unknown;
}

interface LintResult {
  messages: { line?: number; column?: number; ruleId: string | null; severity: number; message: string }[];
}

/** What is used of eslint itself: the package the config's own folder resolves. */
interface Eslint {
  ESLint: new (options: Record<string, unknown>) => { lintFiles(files: string[]): Promise<LintResult[]> };
}

/** Every rule its plugin says reads types. */
function rulesReadingTypes(config: readonly ConfigBlock[]): Set<string> {
  const found = new Set<string>();
  for (const block of config) {
    for (const [plugin, { rules }] of Object.entries(block.plugins ?? {})) {
      for (const [rule, module] of Object.entries(rules ?? {})) {
        // `true` alone, or the name of a set it is in: typescript-eslint gives either.
        const needs = module?.meta?.docs?.requiresTypeChecking;
        if (needs !== undefined && needs !== false) found.add(`${plugin}/${rule}`);
      }
    }
  }
  return found;
}

/**
 * A config without some rules, whose parser is given no project to build. A
 * comment that turns off a rule left out is then unused, and is not reported.
 */
function untyped(config: readonly ConfigBlock[], left: ReadonlySet<string>): ConfigBlock[] {
  return [
    ...config.map((block) => ({
      ...block,
      ...(block.languageOptions?.parserOptions !== undefined && {
        languageOptions: { ...block.languageOptions, parserOptions: { ...block.languageOptions.parserOptions, project: null, projectService: false, programs: null } },
      }),
      ...(block.rules !== undefined && { rules: Object.fromEntries(Object.entries(block.rules).filter(([name]) => !left.has(name))) }),
    })),
    { linterOptions: { reportUnusedDisableDirectives: "off" } },
  ];
}

/** The rule a run stopped at, as eslint names it on the error: one that reads types and does not say so finds none. */
function stoppedAt(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const named = (error as { ruleId?: unknown }).ruleId;
  return typeof named === "string" ? named : /Error while loading rule '([^']+)'/.exec(error.message)?.[1];
}

async function main(): Promise<void> {
  const [configPath, filePath] = process.argv.slice(2);
  if (configPath === undefined || filePath === undefined) throw new Error("usage: lint-file.js <eslint config> <file>");
  const eslintPath = createRequire(configPath).resolve("eslint");
  const [{ ESLint }, written] = await Promise.all([
    import(pathToFileURL(eslintPath).href) as Promise<Eslint>,
    import(pathToFileURL(configPath).href) as Promise<{ default: ConfigBlock | ConfigBlock[] }>,
  ]);
  const config = [written.default].flat(Infinity) as ConfigBlock[];
  const left = rulesReadingTypes(config);
  let results: LintResult[] | undefined;
  while (results === undefined) {
    const eslint = new ESLint({
      cwd: dirname(configPath),
      overrideConfigFile: true,
      overrideConfig: untyped(config, left),
      // A file the config ignores is not the project's to lint: no findings.
      warnIgnored: false,
      errorOnUnmatchedPattern: false,
    });
    try {
      results = await eslint.lintFiles([filePath]);
    } catch (error) {
      const rule = stoppedAt(error);
      if (rule === undefined || left.has(rule)) throw error;
      left.add(rule);
    }
  }
  const findings: LintFinding[] = results.flatMap((result) => result.messages).map((message) => ({
    line: message.line ?? 1,
    column: message.column ?? 1,
    rule: message.ruleId,
    severity: message.severity === 2 ? "error" : "warning",
    message: message.message,
  }));
  const report: LintReport = { total: findings.length, listed: findings.slice(0, LISTED) };
  writeSync(3, JSON.stringify(report));
}

main().catch((error: unknown) => {
  process.stderr.write(`East lint: ${String(error)}\n`);
  process.exitCode = 1;
});
