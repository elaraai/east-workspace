/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { BlobType, IntegerType, StringType, StructType, decodeBeast2For, encodeBeast2For, equalFor, printFor } from '@elaraai/east';
import { atomicWriteFile } from '@elaraai/e3-core';
import { E3_RACK_VERSION } from './version.js';

// Hub state is outside a repository and has its own explicit format. Its
// envelope remains readable before decoding the inner value, so a future
// release can refuse or migrate a form without guessing from corrupt bytes.
const Envelope = StructType({ release: StringType, format: IntegerType, value: BlobType });
const encode = encodeBeast2For(Envelope);
const decode = decodeBeast2For(Envelope);

export { MutationQueue } from './mutation-queue.js';

/**
 * Reads a hub state payload and the release that wrote it, refusing an
 * unknown format: what a step that carries a value an earlier release stored
 * into this release's form reads, and what a refusal of one names. @internal
 */
export async function readStateEnvelope(file: string): Promise<{ release: string; value: Uint8Array } | null> {
  let bytes: Uint8Array;
  try { bytes = await readFile(file); } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  const envelope = decode(bytes);
  if (!equalFor(IntegerType)(envelope.format, 1n)) throw new Error(`${file} uses rack state format ${printFor(IntegerType)(envelope.format)}, written by e3 ${envelope.release}; update e3`);
  return { release: envelope.release, value: envelope.value };
}

/** Reads a hub state payload, refusing an unknown format. @internal */
export async function readStateFile(file: string): Promise<Uint8Array | null> {
  return (await readStateEnvelope(file))?.value ?? null;
}

/**
 * Atomically replaces a hub state value inside its private home: staged
 * beside it and renamed over it. On POSIX the staged file is made at 0600 and
 * renamed only once it is, so the value (a TLS private key, a repository's
 * object key) is never in a file anyone else could read, whatever the umask
 * or a crash. Its bytes are synced before the rename (`fsync`): on Linux a
 * power cut then leaves the file as it was or whole, never cut short or
 * empty; on macOS a plain `fsync` does not flush the drive's own cache, so a
 * power cut may still lose the bytes. Its directory is not synced, so the
 * rename itself may be lost and the file be as it was before. On Windows the
 * write is not synced at all.
 * `beforeRename` is told the staged file as it is about to be renamed
 * (tests). @internal
 */
export async function writeStateFile(file: string, value: Uint8Array, beforeRename?: (staging: string) => Promise<void>): Promise<void> {
  const bytes = encode({ release: E3_RACK_VERSION, format: 1n, value });
  if (process.platform === 'win32') { await atomicWriteFile(file, bytes); return; }
  await mkdir(dirname(file), { recursive: true });
  const staging = `${file}.${randomBytes(4).toString('hex')}.partial`;
  try {
    const handle = await open(staging, 'wx', 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.chmod(0o600);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await beforeRename?.(staging);
    await rename(staging, file);
  } catch (err) {
    await rm(staging, { force: true }).catch(() => { /* never made, or renamed already */ });
    throw err;
  }
}
