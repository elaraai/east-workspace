/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * e3 get command - Get dataset value
 *
 * Usage:
 *   e3 dataset get . ws.name
 *   e3 dataset get . ws.name -f json
 *   e3 dataset get . ws.name -o ./out.beast2
 *   e3 dataset get https://server/repos/myrepo ws.name -f beast2 -o ./out.beast2
 *
 * Paths use the flat form `<ws>.<name>`. The resolver maps `<name>` to
 * its storage location (input, task output, or record) automatically.
 *
 * When writing BEAST2 (`-f beast2`, or `-o <path>.beast2` with no `-f`),
 * bytes stream directly from segments (local `readDatasetChunks` or remote
 * `datasetGetStream`) through `writeOutputFile` in O(1) RAM without ever
 * decoding or buffering the full dataset in memory.
 */

import { extname } from 'node:path';
import {
  LocalStorage,
  datasetRead,
  readDatasetChunks,
  withRunningWork,
  workspaceGetDatasetHash,
  writeOutputFile,
} from '@elaraai/e3-core';
import {
  DatasetHashMismatchError,
  datasetGet as datasetGetRemote,
  datasetGetStream as datasetGetStreamRemote,
} from '@elaraai/e3-api-client';
import { printFor, toJSONFor, decodeBeast2, toEastTypeValue, isVariant, type EastTypeValue } from '@elaraai/east';
import { parseRepoLocation, formatError, exitError } from '../utils.js';
import { resolveDatasetPath } from '../path-resolver.js';

/** Supported output formats for `e3 dataset get`. */
export type GetFormat = 'east' | 'json' | 'beast2';

const GET_FORMATS: readonly GetFormat[] = ['east', 'json', 'beast2'];
const REMOTE_STREAM_RETRIES = 3;

export function parseGetFormat(value: string | undefined, outputPath?: string): GetFormat {
  if (value === undefined) {
    if (outputPath !== undefined && extname(outputPath).toLowerCase() === '.beast2') {
      return 'beast2';
    }
    return 'east';
  }
  if ((GET_FORMATS as readonly string[]).includes(value)) {
    return value as GetFormat;
  }
  throw new Error(`Unknown format: '${value}'. Use one of: ${GET_FORMATS.join(', ')}`);
}

async function writeChunksToStdout(chunks: AsyncIterable<Uint8Array>): Promise<void> {
  for await (const chunk of chunks) {
    await new Promise<void>((resolve, reject) => {
      process.stdout.write(chunk, (err) => (err ? reject(err) : resolve()));
    });
  }
}

async function streamRemoteToTarget(
  baseUrl: string,
  repo: string,
  token: string | null,
  ws: string,
  path: Parameters<typeof datasetGetStreamRemote>[3],
  outputPath: string | undefined,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { chunks } = await datasetGetStreamRemote(baseUrl, repo, ws, path, { token });
      if (outputPath !== undefined) {
        await writeOutputFile(outputPath, chunks);
      } else {
        await writeChunksToStdout(chunks);
      }
      return;
    } catch (err) {
      // Only retry hash mismatches when writing to an atomically replaced
      // output file — never after partial bytes have been streamed to stdout.
      if (err instanceof DatasetHashMismatchError && outputPath !== undefined && attempt < REMOTE_STREAM_RETRIES) {
        continue;
      }
      throw err;
    }
  }
}

/**
 * Get dataset value at a path.
 */
export async function getCommand(
  repoArg: string,
  pathSpec: string,
  options: { format?: string; output?: string }
): Promise<void> {
  try {
    const location = await parseRepoLocation(repoArg);
    const { ws, path } = await resolveDatasetPath(location, pathSpec);
    const format = parseGetFormat(options.format, options.output);

    // O(1) RAM streaming path for BEAST2 (local or remote, file or stdout).
    if (format === 'beast2') {
      if (location.type === 'local') {
        const storage = new LocalStorage();
        await withRunningWork(storage, location.path, async () => {
          const { refType, hash } = await workspaceGetDatasetHash(storage, location.path, ws, path);
          if (refType === 'unassigned') {
            exitError(`'${pathSpec}' is unassigned (no value has been set or produced yet)`);
          }
          if (refType === 'null' || hash === null) {
            exitError(`'${pathSpec}' is null (cannot export as beast2)`);
          }
          const chunks = readDatasetChunks(storage, location.path, hash);
          if (options.output !== undefined) {
            await writeOutputFile(options.output, chunks);
          } else {
            await writeChunksToStdout(chunks);
          }
        });
      } else {
        await streamRemoteToTarget(location.baseUrl, location.repo, location.token, ws, path, options.output);
      }
      return;
    }

    let type: EastTypeValue;
    let value: unknown;

    if (location.type === 'local') {
      const storage = new LocalStorage();
      const { refType, hash } = await workspaceGetDatasetHash(storage, location.path, ws, path);

      if (refType === 'unassigned') {
        exitError(`'${pathSpec}' is unassigned (no value has been set or produced yet)`);
      }

      if (refType === 'null' || hash === null) {
        if (options.output !== undefined) {
          await writeOutputFile(options.output, 'null\n');
        } else {
          console.log('null');
        }
        return;
      }

      const dataset = await datasetRead(storage, location.path, hash);
      type = isVariant(dataset.type) ? dataset.type as EastTypeValue : toEastTypeValue(dataset.type);
      value = dataset.value;
    } else {
      const { data: beast2Data } = await datasetGetRemote(
        location.baseUrl,
        location.repo,
        ws,
        path,
        { token: location.token }
      );

      const decoded = decodeBeast2(beast2Data);
      type = decoded.type;
      value = decoded.value;
    }

    let rendered: string;
    switch (format) {
      case 'east': {
        const printer = printFor(type);
        rendered = printer(value);
        break;
      }
      case 'json': {
        const toJSON = toJSONFor(type);
        rendered = JSON.stringify(toJSON(value), null, 2);
        break;
      }
      default:
        exitError(`Unknown format: ${String(format)}. Use: east, json, beast2`);
    }

    if (options.output !== undefined) {
      await writeOutputFile(options.output, `${rendered}\n`);
    } else {
      console.log(rendered);
    }
  } catch (err) {
    exitError(formatError(err));
  }
}
