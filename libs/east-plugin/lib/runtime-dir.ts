import { lstatSync, mkdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

// The directory the plugin keeps its per-user files in: the diagnostics
// daemon's socket and the hooks' markers. It is the user's alone — made mode
// 0700, and refused when it is there but is another user's or may be written
// by others — so no other user on the machine can read a name in it, or put a
// file or a socket where the plugin will look for its own. On Windows it is in
// the user's local application data, which is the user's own there.

/** The longest socket path used: a Unix socket's path takes about 100 bytes (104 on macOS, 108 on Linux, its terminating NUL included). */
export const MAX_SOCKET_PATH = 100;

/** Where the per-user directory is, and whose it is: each defaults to this process's. */
export interface RuntimeDirOptions {
  /** The environment, for `XDG_RUNTIME_DIR`, and on Windows `LOCALAPPDATA`. */
  env?: NodeJS.ProcessEnv;
  /** The user's home directory (`os.homedir()`). */
  home?: string;
  /** The temporary directory (`os.tmpdir()`). */
  tmp?: string;
  /** The user's numeric id (`process.getuid()`). */
  uid?: number;
  /** The platform (`process.platform`). */
  platform?: NodeJS.Platform;
}

function userId(options: RuntimeDirOptions): number {
  const uid = options.uid ?? process.getuid?.();
  if (uid === undefined) throw new Error("this platform has no numeric user id");
  return uid;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * A directory only its user may use: made, mode 0700, when it is not there,
 * and refused when it is there but is not a directory (a symbolic link is
 * not), is not the user's, or may be written by its group or by anyone.
 *
 * @param dir - The directory
 * @param uid - The user's numeric id
 * @returns The directory
 * @throws Error naming the directory and why it is refused
 */
export function privateDir(dir: string, uid: number): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory()) throw new Error(`${dir} is not a directory`);
  if (stat.uid !== uid) throw new Error(`${dir} is user ${stat.uid}'s, not user ${uid}'s`);
  if ((stat.mode & 0o022) !== 0) throw new Error(`${dir} may be written by others (mode ${(stat.mode & 0o777).toString(8)})`);
  return dir;
}

/**
 * The plugin's per-user directory: `$XDG_RUNTIME_DIR/east-plugin` when that
 * variable names a directory that is there, else `~/.cache/east-plugin`, each
 * a {@link privateDir}. On Windows it is `east-plugin` in the user's local
 * application data (`%LOCALAPPDATA%`, else `AppData\Local` of the home
 * directory), which is the user's own there, made when it is not there.
 *
 * @param options - Where it is and whose it is, when not this process's
 * @returns The directory
 * @throws Error when the directory is refused or cannot be made
 */
export function runtimeDir(options: RuntimeDirOptions = {}): string {
  const env = options.env ?? process.env;
  if ((options.platform ?? process.platform) === "win32") {
    const local = env["LOCALAPPDATA"];
    const dir = join(local !== undefined && isAbsolute(local) ? local : join(options.home ?? homedir(), "AppData", "Local"), "east-plugin");
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  const xdg = env["XDG_RUNTIME_DIR"];
  const base = xdg !== undefined && isAbsolute(xdg) && isDirectory(xdg) ? xdg : join(options.home ?? homedir(), ".cache");
  return privateDir(join(base, "east-plugin"), userId(options));
}

/**
 * A file of the plugin's per-user directory, such as a hook's marker; null
 * when the directory is refused or cannot be made, and the hook then keeps no
 * marker, as when one cannot be written.
 *
 * @param name - The file's name
 * @param options - Where the directory is and whose it is, when not this process's
 * @returns The file's path, or null
 */
export function runtimeFile(name: string, options: RuntimeDirOptions = {}): string | null {
  try {
    return join(runtimeDir(options), name);
  } catch {
    return null;
  }
}

/**
 * The path of the Unix socket `name`: in the plugin's per-user directory, or,
 * when that path would be longer than a socket's may be, in
 * `east-plugin-<uid>` of the temporary directory, a {@link privateDir} too.
 * Null when the directory is refused or cannot be made.
 *
 * @param name - The socket's name
 * @param options - Where the directory is and whose it is, when not this process's
 * @returns The socket's path, or null
 */
export function runtimeSocket(name: string, options: RuntimeDirOptions = {}): string | null {
  try {
    const path = join(runtimeDir(options), name);
    if ((options.platform ?? process.platform) === "win32" || Buffer.byteLength(path) <= MAX_SOCKET_PATH) return path;
    const uid = userId(options);
    return join(privateDir(join(options.tmp ?? tmpdir(), `east-plugin-${uid}`), uid), name);
  } catch {
    return null;
  }
}
