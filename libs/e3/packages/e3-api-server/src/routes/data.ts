/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { Hono } from 'hono';
import { mkdir, open, writeFile, readFile, unlink } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { variant } from '@elaraai/east';
import { BEAST2_CONTENT_TYPE, transferPartCount, transferPartRange } from '@elaraai/e3-types';
import {
  ObjectNotFoundError,
  packageStagingPath,
  transferStagingDir,
  transferStagingPath,
  type StorageBackend,
  type TransferBackend,
} from '@elaraai/e3-core';

/**
 * Reject requests that carry an Authorization header.
 *
 * Data endpoints are authenticated by the unguessable transfer UUID in the
 * URL path (capability URL pattern). In cloud deployments these URLs are S3
 * presigned URLs that reject extra auth headers, so the local server enforces
 * the same contract.
 */
function rejectAuthHeader(c: { req: { header(name: string): string | undefined } }): Response | null {
  if (c.req.header('authorization')) {
    return new Response('Authorization header must not be sent to data endpoints', { status: 400 });
  }
  return null;
}

/**
 * Create generic upload/download data endpoints.
 *
 * Returns two Hono apps:
 * - `uploads`: PUT /:id — upload a package zip;
 *   PUT /:id/parts/:part — one part of a dataset upload
 * - `downloads`: GET /:id — download data (dataset BEAST2 or package zip)
 *
 * These are unauthenticated — the UUID in the URL is the sole capability.
 * In cloud deployments, these map directly to S3 presigned URLs.
 */
export function createDataEndpoints(
  transferBackend: TransferBackend,
  storage: StorageBackend,
  getRepoPath: (repo: string) => string,
) {
  const uploads = new Hono();
  const downloads = new Hono();

  // PUT /api/uploads/:id — Upload a package zip, staged for the trigger
  // endpoint to process
  uploads.put('/:id', async (c) => {
    const rejected = rejectAuthHeader(c);
    if (rejected) return rejected;

    const id = c.req.param('id')!;
    const pkgRecord = await transferBackend.packageImport.get(id);
    if (pkgRecord) {
      const body = new Uint8Array(await c.req.arrayBuffer());
      if (BigInt(body.byteLength) !== pkgRecord.size) {
        await transferBackend.packageImport.delete(id);
        return new Response(
          `size mismatch: expected ${pkgRecord.size}, got ${body.byteLength}`,
          { status: 400 }
        );
      }

      const repoPath = getRepoPath(pkgRecord.repo);
      await mkdir(transferStagingDir(repoPath), { recursive: true });
      await writeFile(packageStagingPath(repoPath, id), body);
      await transferBackend.packageImport.updateStatus(id, variant('uploaded', null));

      return new Response(null, { status: 200 });
    }

    return new Response('Not found', { status: 404 });
  });

  // PUT /api/uploads/:id/parts/:part — One part of a dataset upload. The staged
  // file sits in the repository, far larger than this process's heap if need
  // be, because the commit turns it into an object by link or rename, which
  // only works on the repository's device.
  uploads.put('/:id/parts/:part', async (c) => {
    const rejected = rejectAuthHeader(c);
    if (rejected) return rejected;

    const id = c.req.param('id')!;
    const dsRecord = await transferBackend.datasetUpload.get(id);
    const objRecord = dsRecord ? null : await transferBackend.objectUpload.get(id);
    const record = dsRecord ?? objRecord;
    const partBytes = dsRecord
      ? await transferBackend.datasetUpload.getPartBytes(id)
      : objRecord
        ? await transferBackend.objectUpload.getPartBytes(id)
        : null;
    if (!record || partBytes === null) {
      return new Response('Not found', { status: 404 });
    }
    // A part sent once the commit is under way could rewrite the bytes it
    // verifies.
    const commitStatus = dsRecord
      ? await transferBackend.datasetUpload.getCommitStatus(id)
      : await transferBackend.objectUpload.getCommitStatus(id);
    if (commitStatus !== null) {
      return new Response('the upload is committed: it takes no more parts', { status: 409 });
    }
    const partParam = c.req.param('part')!;
    const part = /^[1-9]\d*$/.test(partParam) ? Number(partParam) : NaN;
    const range = Number.isSafeInteger(part) ? transferPartRange(record.size, partBytes, part) : null;
    if (!range) {
      return new Response(
        `No part ${partParam}: the upload has ${transferPartCount(record.size, partBytes)} parts`,
        { status: 404 }
      );
    }

    const expected = range.end - range.start;
    const contentLengthHeader = c.req.header('content-length');
    if (contentLengthHeader !== undefined && /^\d+$/.test(contentLengthHeader.trim())) {
      if (BigInt(contentLengthHeader.trim()) > BigInt(expected)) {
        return new Response(`part ${part} is ${expected} bytes, and more were sent`, { status: 400 });
      }
    }

    // Stream into an isolated per-request part file first so a truncated,
    // oversized, or racing retry can never corrupt an already-valid part in
    // `stagingPath` (or bytes a concurrent commit is verifying).
    const repoPath = getRepoPath(record.repo);
    const stagingPath = transferStagingPath(repoPath, id);
    await mkdir(transferStagingDir(repoPath), { recursive: true });
    const partTmp = `${stagingPath}.part-${part}.${globalThis.crypto.randomUUID()}`;

    let received = 0;
    const bounded = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > expected) {
          callback(new Error(`part ${part} is ${expected} bytes, and more were sent`));
        } else {
          callback(null, chunk);
        }
      },
    });
    const body = c.req.raw.body;
    try {
      try {
        await pipeline(
          body ? Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]) : Readable.from([]),
          bounded,
          createWriteStream(partTmp, { flags: 'wx' }),
        );
      } catch (err) {
        if (received > expected) {
          return new Response(`part ${part} is ${expected} bytes, and more were sent`, { status: 400 });
        }
        throw err;
      }
      if (received !== expected) {
        return new Response(`part ${part} is ${expected} bytes, got ${received}`, { status: 400 });
      }
      const commitAfter = dsRecord
        ? await transferBackend.datasetUpload.getCommitStatus(id)
        : await transferBackend.objectUpload.getCommitStatus(id);
      if (commitAfter !== null) {
        return new Response('the upload is committed: it takes no more parts', { status: 409 });
      }
      await (await open(stagingPath, 'a')).close();
      if (expected > 0) {
        await pipeline(
          createReadStream(partTmp),
          createWriteStream(stagingPath, { flags: 'r+', start: range.start }),
        );
      }
      return new Response(null, { status: 200 });
    } finally {
      await unlink(partTmp).catch(() => {});
    }
  });

  // GET /api/downloads/:id — Download data (dataset BEAST2 or package zip)
  downloads.get('/:id', async (c) => {
    const rejected = rejectAuthHeader(c);
    if (rejected) return rejected;

    const id = c.req.param('id')!;

    // Try dataset download
    const dsRecord = await transferBackend.datasetDownload.get(id);
    if (dsRecord) {
      const repoPath = getRepoPath(dsRecord.repo);
      try {
        const data = await storage.objects.read(repoPath, dsRecord.hash);
        await transferBackend.datasetDownload.delete(id);
        return new Response(data, {
          headers: {
            'Content-Type': BEAST2_CONTENT_TYPE,
            'Content-Length': String(data.byteLength),
            'X-Content-SHA256': dsRecord.hash,
          },
        });
      } catch (err) {
        await transferBackend.datasetDownload.delete(id);
        if (err instanceof ObjectNotFoundError) {
          return new Response('Not found', { status: 404 });
        }
        throw err;
      }
    }

    // Try package export
    const pkgRecord = await transferBackend.packageExport.get(id);
    if (pkgRecord && pkgRecord.status.type === 'completed') {
      const stagingPath = packageStagingPath(getRepoPath(pkgRecord.repo), id);
      try {
        const fileData = await readFile(stagingPath);
        await unlink(stagingPath).catch(() => {});
        await transferBackend.packageExport.delete(id);

        return new Response(fileData, {
          status: 200,
          headers: {
            'Content-Type': 'application/zip',
            'Content-Length': String(fileData.byteLength),
          },
        });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    }

    return new Response('Not found', { status: 404 });
  });

  return { uploads, downloads };
}
