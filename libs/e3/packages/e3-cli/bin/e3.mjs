#!/usr/bin/env node
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 *
 * Static bin shim — exists in fresh checkout so pnpm install can create
 * the bin symlink BEFORE the package is built. Spawns the built CLI in
 * a child node process with `--stack-size=8192` because e3's IR walker
 * recurses deep on large datasets; the prior cli.js shebang carried the
 * same flag, but a shebang on this wrapper file is ignored when npm
 * invokes it as `node bin/e3.mjs`.
 *
 * Uses async `spawn` and forwards termination signals to the child so
 * graceful cleanup handlers (such as `e3 dataflow run` and `e3 watch`
 * releasing workspace locks) run before exit instead of being blocked
 * inside `spawnSync`.
 */
import { spawn } from 'node:child_process';
import { constants as osConstants } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, '..', 'dist/src/cli.js');
const child = spawn(
  process.execPath,
  ['--stack-size=8192', '--enable-source-maps', target, ...process.argv.slice(2)],
  { stdio: 'inherit' },
);

const isWindows = process.platform === 'win32';
const hasTty = Boolean(process.stdin.isTTY || process.stdout.isTTY || process.stderr.isTTY);
const signals = isWindows ? ['SIGINT'] : ['SIGINT', 'SIGTERM', 'SIGHUP'];
const handlers = new Map();
for (const sig of signals) {
  const handler = () => {
    // On Windows, CTRL_C_EVENT is already delivered by the console to cli.js;
    // calling child.kill('SIGINT') invokes TerminateProcess() and skips cleanup.
    // On POSIX with a controlling TTY, the kernel delivers SIGINT/SIGHUP to the
    // whole foreground process group, so forwarding again would double-deliver
    // (breaking e3 watch's "second Ctrl-C stops now" and e3 call's cleanup).
    if (isWindows) return;
    if ((sig === 'SIGINT' || sig === 'SIGHUP') && hasTty) return;
    if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
      try {
        child.kill(sig);
      } catch {
        // Child may already have exited between check and kill
      }
    }
  };
  handlers.set(sig, handler);
  process.on(sig, handler);
}

function detach() {
  for (const [sig, handler] of handlers) {
    process.off(sig, handler);
  }
}

child.on('error', (err) => {
  detach();
  process.stderr.write(`e3: failed to launch CLI: ${err.message}\n`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  detach();
  if (signal !== null) {
    try {
      process.kill(process.pid, signal);
    } catch {
      // Ignore if signal cannot be re-raised on this platform
    }
    // If the signal is ignored in this process (e.g. SIGPIPE), process.kill
    // returns without terminating — never fall through and exit with code 0.
    const signo = osConstants.signals[signal];
    process.exit(signo !== undefined ? 128 + signo : 1);
  }
  process.exit(code ?? 1);
});
