import { readdir, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";

/** Which language(s) an East project is authored in. A project may be both. */
export type EastLanguage = "typescript" | "python";

const PACKAGE_SKILL_MAP: Record<string, string> = {
  "@elaraai/east": "east",
  "@elaraai/east-node-std": "east-node-std",
  "@elaraai/east-node-io": "east-node-io",
  "@elaraai/east-py-datascience": "east-py-datascience",
  "@elaraai/east-llm": "east-llm",
  "@elaraai/east-ui": "east-ui",
  "@elaraai/e3": "e3",
  "@elaraai/e3-ui": "e3-ui",
};

// The python distributions, matched against pyproject.toml / uv.lock text.
// Ordered longest-first and anchored with a non-name lookahead so
// `elaraai-east-py-std` never also counts as `elaraai-east-py`.
const PYTHON_SKILL_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  [/elaraai-east-py-datascience(?![\w-])/, "east-py-datascience"],
  [/elaraai-east-py-llm(?![\w-])/, "east-llm"],
  [/elaraai-east-py-std(?![\w-])/, "east-py-std"],
  [/elaraai-east-py-io(?![\w-])/, "east-py-io"],
  [/elaraai-east-py(?![\w-])/, "east-py"],
];

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
}

/** The nearest `package.json` at or above `startDir`, with the directory it is in. */
async function findPackage(startDir: string): Promise<{ dir: string; pkg: PackageJson } | null> {
  let dir = startDir;
  while (true) {
    try {
      const content = await readFile(join(dir, "package.json"), "utf-8");
      return { dir, pkg: JSON.parse(content) as PackageJson };
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  }
}

export async function findPackageJson(startDir: string): Promise<PackageJson | null> {
  return (await findPackage(startDir))?.pkg ?? null;
}

/**
 * The package globs a workspace's root lists: `pnpm-workspace.yaml`'s
 * `packages`, or `package.json`'s `workspaces`.
 */
async function workspaceGlobs(dir: string, pkg: PackageJson): Promise<string[]> {
  let yaml: string;
  try {
    yaml = await readFile(join(dir, "pnpm-workspace.yaml"), "utf-8");
  } catch {
    return Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages ?? [];
  }
  // The `packages:` list alone, down to the next key: the file's one part read
  // here, so no YAML parser is bundled for it.
  const globs: string[] = [];
  let listed = false;
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\S/.test(line) && !line.startsWith("#") && !line.startsWith("-")) listed = /^packages\s*:/.test(line);
    const item = /^\s*-\s*(["']?)([^"'#]+)\1/.exec(line);
    if (listed && item !== null) globs.push(item[2]!.trim());
  }
  return globs;
}

/**
 * The package directories of the workspace whose root `dir` is, by its globs:
 * a `*` is any one folder. An exclusion and a `**` name no folder here, which
 * costs a member and never adds one.
 */
async function workspaceMembers(dir: string, pkg: PackageJson): Promise<string[]> {
  const members = new Set<string>();
  for (const glob of await workspaceGlobs(dir, pkg)) {
    if (glob.startsWith("!") || glob.includes("**")) continue;
    let dirs = [dir];
    for (const part of glob.split("/").filter((p) => p !== "" && p !== ".")) {
      if (part !== "*") {
        dirs = dirs.map((d) => join(d, part));
        continue;
      }
      const inside = await Promise.all(dirs.map(async (d) => {
        try {
          return (await readdir(d, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => join(d, entry.name));
        } catch {
          return [];
        }
      }));
      dirs = inside.flat();
    }
    for (const member of dirs) members.add(member);
  }
  return [...members];
}

/**
 * The `pyproject.toml` that governs `startDir`, as text: the nearest one at
 * or above it that depends on an east-py distribution, else the nearest one
 * at all. A uv workspace member has its own pyproject — that is what makes it
 * a member — and it usually says nothing about East, so stopping at the first
 * file found would call every member a non-East project while the root
 * declares otherwise; the walk continues past a pyproject that does not
 * mention east-py (the same rule `east.diagnostics.config` applies).
 *
 * `uv.lock` is deliberately NOT read. This runs on a hot path — every session
 * start, every subagent start, every gated write, and every reviewed file — and
 * a lockfile is large (~1 MB in this repo), so reading one per call to
 * substring-match it was real work repeated constantly. It was also wrong:
 * a lockfile lists TRANSITIVE resolutions, so a TypeScript-only project that
 * merely resolved an East distribution somewhere in its graph was reported as
 * a python East project and handed the python cheat-sheet. A project that
 * authors East in python declares it in a `pyproject.toml` of its own.
 */
export async function findPyProject(startDir: string): Promise<string | null> {
  let dir = startDir;
  let nearest: string | null = null;
  while (true) {
    try {
      const text = await readFile(join(dir, "pyproject.toml"), "utf-8");
      if (PYTHON_SKILL_MAP.some(([pattern]) => pattern.test(text))) return text;
      nearest ??= text;
    } catch {
      /* no pyproject here: keep walking */
    }
    const parent = dirname(dir);
    if (parent === dir) return nearest;
    dir = parent;
  }
}

export function detectEastSkills(pkg: PackageJson | null): string[] {
  if (!pkg) return [];
  const allDeps: Record<string, string> = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
  };
  const skills: string[] = [];
  for (const [packageName, skillName] of Object.entries(PACKAGE_SKILL_MAP)) {
    if (packageName in allDeps) {
      skills.push(skillName);
    }
  }
  return skills;
}

/** The east-py skills a pyproject.toml text depends on. */
export function detectPythonSkills(pyproject: string | null): string[] {
  if (pyproject === null) return [];
  const skills: string[] = [];
  for (const [pattern, skill] of PYTHON_SKILL_MAP) {
    if (pattern.test(pyproject)) skills.push(skill);
  }
  return skills;
}

export interface EastProjectInfo {
  isEast: boolean;
  skills: string[];
  /** The language(s) detected — drives which rule cheat-sheet an agent is given. */
  languages: EastLanguage[];
  pkg: PackageJson | null;
}

/** What a list of names says, each once, in the order `known` has them. */
function inOrder(found: ReadonlySet<string>, known: readonly string[]): string[] {
  return known.filter((name) => found.has(name));
}

/**
 * What kind of East project `cwd` sits in.
 *
 * Both ecosystems count. A project whose East dependency is declared only in
 * `pyproject.toml` — no package.json anywhere — is an East project, and used
 * to report `isEast: false`, so the session and subagent hooks injected
 * nothing at all for it: no skill list, no rule cheat-sheet. (The diagnose and
 * pre-write hooks never consulted this, gating on an `import east` instead,
 * which is why diagnostics worked there while orientation did not.)
 *
 * A workspace's root counts by its packages. It is where an agent is started
 * on a monorepo, and it rarely depends on East itself: East's own repository
 * and e3 cloud's both said nothing there, and read as no East project at all.
 * The packages are read only where the root says nothing itself.
 */
export async function getEastProjectInfo(cwd: string): Promise<EastProjectInfo> {
  const nearest = await findPackage(cwd);
  const pkg = nearest?.pkg ?? null;
  let tsSkills = detectEastSkills(pkg);
  let pySkills = detectPythonSkills(await findPyProject(cwd));
  if (tsSkills.length === 0 && pySkills.length === 0 && nearest !== null) {
    const members = await Promise.all((await workspaceMembers(nearest.dir, nearest.pkg)).map(async (dir) => {
      try {
        const member = JSON.parse(await readFile(join(dir, "package.json"), "utf-8")) as PackageJson;
        return { ts: detectEastSkills(member), py: detectPythonSkills(await findPyProject(dir)) };
      } catch {
        return { ts: [], py: [] }; // a folder the globs reach that is no package
      }
    }));
    tsSkills = inOrder(new Set(members.flatMap((m) => m.ts)), Object.values(PACKAGE_SKILL_MAP));
    pySkills = inOrder(new Set(members.flatMap((m) => m.py)), PYTHON_SKILL_MAP.map(([, skill]) => skill));
  }
  const languages: EastLanguage[] = [];
  if (tsSkills.length > 0) languages.push("typescript");
  if (pySkills.length > 0) languages.push("python");
  const skills = [...tsSkills, ...pySkills.filter((s) => !tsSkills.includes(s))];
  return { isEast: skills.length > 0, skills, languages, pkg };
}

/**
 * Whether a directory is in a repository that works with East: its own package
 * does, or one above it, or the workspace a package above is the root of. A
 * package of East's own that depends on nothing of East's is still one.
 *
 * @param dir - The directory
 * @returns Whether an East project holds it
 */
export async function inEastRepository(dir: string): Promise<boolean> {
  for (let at: string | null = dir; at !== null;) {
    if ((await getEastProjectInfo(at)).isEast) return true;
    const above: string | undefined = (await findPackage(at))?.dir;
    at = above === undefined || dirname(above) === above ? null : dirname(above);
  }
  return false;
}
