import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_SOCKET_PATH, privateDir, runtimeDir, runtimeFile, runtimeSocket } from "../lib/runtime-dir.js";
import { daemonSocket, getDiagnosticsText } from "../lib/diagnostics-client.js";

// The plugin's per-user directory (lib/runtime-dir.ts): where it is, that it
// is the user's alone, and that the diagnose hook and the daemon find each
// other at the socket in it.

const uid = process.getuid?.() ?? -1;
const posix = process.platform !== "win32";

/** A new temporary directory, removed once the test ends. */
function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "east-runtime-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const modeOf = (path: string): number => statSync(path).mode & 0o777;

test("the directory is $XDG_RUNTIME_DIR/east-plugin when that directory is there, made mode 0700", { skip: !posix && "POSIX only" }, (t) => {
  const base = scratch(t);
  const xdg = join(base, "run");
  mkdirSync(xdg, { mode: 0o700 });
  const dir = runtimeDir({ env: { XDG_RUNTIME_DIR: xdg }, home: join(base, "home") });
  assert.equal(dir, join(xdg, "east-plugin"));
  assert.equal(modeOf(dir), 0o700);
  assert.ok(!existsSync(join(base, "home")), "the home directory is not touched");
});

test("else it is ~/.cache/east-plugin: XDG_RUNTIME_DIR unset, relative, or naming no directory", { skip: !posix && "POSIX only" }, (t) => {
  const base = scratch(t);
  const home = join(base, "home");
  for (const env of [{}, { XDG_RUNTIME_DIR: "" }, { XDG_RUNTIME_DIR: "run" }, { XDG_RUNTIME_DIR: join(base, "missing") }]) {
    const dir = runtimeDir({ env, home });
    assert.equal(dir, join(home, ".cache", "east-plugin"), JSON.stringify(env));
    assert.equal(modeOf(dir), 0o700);
  }
});

test("a directory that is there is used only when it is the user's and no one else may write in it", { skip: !posix && "POSIX only" }, (t) => {
  const dir = join(scratch(t), "east-plugin");
  mkdirSync(dir);
  chmodSync(dir, 0o755);
  assert.equal(privateDir(dir, uid), dir, "others may read it, not write in it");

  for (const mode of [0o775, 0o757, 0o777]) {
    chmodSync(dir, mode);
    assert.throws(() => privateDir(dir, uid), /may be written by others/, mode.toString(8));
  }
  chmodSync(dir, 0o700);
  assert.throws(() => privateDir(dir, uid + 1), new RegExp(`is user ${uid}'s, not user ${uid + 1}'s`));
});

test("a symbolic link or a file in the directory's place is refused", { skip: !posix && "POSIX only" }, (t) => {
  const base = scratch(t);
  const target = join(base, "target");
  mkdirSync(target, { mode: 0o700 });
  const link = join(base, "link");
  symlinkSync(target, link);
  assert.throws(() => privateDir(link, uid), /is not a directory/);
  const file = join(base, "file");
  writeFileSync(file, "");
  assert.throws(() => privateDir(file, uid));
});

test("a refused directory gives no file and no socket", { skip: !posix && "POSIX only" }, (t) => {
  const home = scratch(t);
  const dir = join(home, ".cache", "east-plugin");
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o777);
  assert.equal(runtimeFile("marker", { env: {}, home }), null);
  assert.equal(runtimeSocket("east-diag.sock", { env: {}, home }), null);
});

test("a socket is in the directory, or in east-plugin-<uid> of the temporary directory when that path would be too long", { skip: !posix && "POSIX only" }, (t) => {
  const base = scratch(t);
  const short = join(base, "home");
  assert.equal(runtimeSocket("east-diag.sock", { env: {}, home: short, tmp: base }), join(short, ".cache", "east-plugin", "east-diag.sock"));

  const long = join(base, "h".repeat(MAX_SOCKET_PATH));
  const fallback = join(base, `east-plugin-${uid}`);
  assert.equal(runtimeSocket("east-diag.sock", { env: {}, home: long, tmp: base }), join(fallback, "east-diag.sock"));
  assert.equal(modeOf(fallback), 0o700);
  assert.ok(existsSync(join(long, ".cache", "east-plugin")), "markers still go in the per-user directory");

  chmodSync(fallback, 0o777);
  assert.equal(runtimeSocket("east-diag.sock", { env: {}, home: long, tmp: base }), null, "the fallback is refused as the directory is");
});

test("on Windows it is east-plugin in the user's local application data, made when it is not there", (t) => {
  const base = scratch(t);
  const local = join(base, "Local");
  const dir = runtimeDir({ platform: "win32", env: { LOCALAPPDATA: local }, home: join(base, "home") });
  assert.equal(dir, join(local, "east-plugin"));
  assert.ok(statSync(dir).isDirectory());
  assert.ok(!existsSync(join(base, "home")), "the home directory is not touched");
  assert.equal(runtimeFile("marker", { platform: "win32", env: { LOCALAPPDATA: local } }), join(dir, "marker"));
  assert.equal(runtimeSocket("east-diag.sock", { platform: "win32", env: { LOCALAPPDATA: local } }), join(dir, "east-diag.sock"));

  // LOCALAPPDATA unset, or not an absolute path: AppData\Local of the home directory
  const home = join(base, "home");
  for (const env of [{}, { LOCALAPPDATA: "Local" }]) {
    assert.equal(runtimeDir({ platform: "win32", env, home }), join(home, "AppData", "Local", "east-plugin"), JSON.stringify(env));
  }
});

// The daemon the diagnose hook spawns: dist/daemon/server.js, beside dist/lib.
const DAEMON = resolve(dirname(fileURLToPath(import.meta.url)), "..", "daemon", "server.js");

function startDaemon(socket: string): ChildProcess {
  return spawn(process.execPath, [DAEMON], { stdio: "ignore", env: { ...process.env, EAST_DIAG_SOCKET: socket } });
}

/** Resolves once something listens at the socket. */
async function listening(socket: string, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const up = await new Promise<boolean>((done) => {
      const conn = createConnection(socket);
      conn.on("connect", () => { conn.destroy(); done(true); });
      conn.on("error", () => { conn.destroy(); done(false); });
    });
    if (up) return;
    if (Date.now() > deadline) throw new Error(`nothing listens at ${socket}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

function exited(child: ChildProcess): Promise<number | null> {
  return new Promise((done) => {
    if (child.exitCode !== null) done(child.exitCode);
    else child.on("exit", (code) => done(code));
  });
}

test("the diagnose hook and the daemon find each other at the socket in the per-user directory, over a stale one there", { skip: !posix && "POSIX only", timeout: 60000 }, async (t) => {
  const socket = daemonSocket();
  assert.ok(socket !== null);
  assert.ok([runtimeDir(), join(tmpdir(), `east-plugin-${uid}`)].includes(dirname(socket)), socket);

  // A gone daemon's socket, left behind: the daemon removes it, being its own.
  rmSync(socket, { force: true });
  const gone = spawnSync(process.execPath, ["-e", "require('node:net').createServer().listen(process.argv[1], () => process.exit(0))", socket]);
  assert.equal(gone.status, 0, gone.stderr.toString());
  assert.ok(existsSync(socket), "the socket of a process that has gone is still there");
  const daemon = startDaemon(socket);
  t.after(() => {
    daemon.kill();
    rmSync(socket, { force: true });
  });
  await listening(socket);

  // A file with no project above it, which the daemon answers as clean.
  const dir = scratch(t);
  const file = join(dir, "clean.ts");
  writeFileSync(file, "export const x = 1;\n");
  assert.equal(await getDiagnosticsText(dir, file, 20000), "");
  assert.equal(daemon.exitCode, null, "the hook reached the daemon it was given, which still runs");
});

test("the daemon removes no file at a socket path outside the per-user directory", { skip: !posix && "POSIX only", timeout: 60000 }, async (t) => {
  const elsewhere = join(scratch(t), "east-diag-elsewhere.sock");
  writeFileSync(elsewhere, "not a socket");
  const daemon = startDaemon(elsewhere);
  t.after(() => daemon.kill());
  assert.equal(await exited(daemon), 1, "it cannot listen where the file is, and exits");
  assert.equal(readFileSync(elsewhere, "utf8"), "not a socket");
});
