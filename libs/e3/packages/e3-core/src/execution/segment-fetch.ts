/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A unit's segments placed as its runner reads them: the host's half of the
 * runner protocol's segments on demand (a unit's `fetch`, `UnitType` in
 * `@elaraai/east`).
 *
 * Where placing an object is a download (`ObjectStore.placement`), a stock
 * runner's manifest inputs are staged without their segments, and its unit
 * says so. The runner asks for a segment as it first reads it, by creating
 * `<segment file>.want`; the fetcher places the segment — under a name of its
 * own, renamed into place whole — or writes `<segment file>.error`, saying
 * why it cannot. A unit then
 * downloads the segments it reads rather than every segment of every input:
 * each piece of a split task, the lookup every piece reads among them.
 *
 * A runner asks for one segment at a time, and waits for each, so a unit that
 * reads a collection whole would wait on a request per segment. The fetcher
 * reads ahead of one that asks for a manifest's segments in order: once two
 * asks follow each other, it places the segments after the one asked for too,
 * a window that doubles while the asks stay in order, so a scan of N segments
 * waits on a few dozen requests rather than N. A read that lands in one
 * segment reads nothing ahead.
 *
 * A `patch` reads otherwise. Its runner finds the segments its operations land
 * in and asks for them all before it reads any, so the fetcher reads nothing
 * ahead of those: two changed segments side by side would bring the untouched
 * ones after them. What it asks for later is what a re-cut comes to past a
 * segment it has read, where the cut has not realigned; it may go on for a
 * segment or a few, one ask after another, so each such ask places the next few
 * with it.
 *
 * A patch is given every collection its operations may change, and changes few
 * of them, so each is staged as its manifest alone, unread
 * ({@link SegmentFetcher.addManifest}): the fetcher opens it at the runner's
 * first ask for a segment of it, and what a Save opens is what it changes.
 *
 * @packageDocumentation
 */

import { existsSync, watch, type FSWatcher } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { decodeCollectionManifest, type CollectionManifest } from '@elaraai/east';
import { OBJECT_CONCURRENCY } from '../concurrency.js';
import { ObjectNotFoundError } from '../errors.js';
import { computeHash } from '../objects.js';
import { SEAM_READ_AHEAD } from '../store-collection.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { uuidv7 } from '../uuid.js';

/** How long after one look through its directories, for an ask a watch missed,
 *  the fetcher begins the next. */
const FETCH_POLL_MS = 100;

/** How many times a segment the runner asked for is tried before the fetcher
 *  writes why it cannot be placed: a store under load answers a burst with
 *  failures that pass. */
const FETCH_ATTEMPTS = 3;

/** How long the fetcher waits before it tries a segment again, doubling with
 *  each try. */
const FETCH_RETRY_MS = 100;

/** The most segments the fetcher places ahead of the one a runner asked for. */
const MAX_READ_AHEAD = 4 * OBJECT_CONCURRENCY;

/**
 * How a unit reads its manifests' segments, which says what is read ahead of
 * it: a program or a merge reads one here and one there, or a collection in
 * order (`scan`); a `patch` reads where its operations land, which it asks for
 * together, and on from there until the cut realigns (`patch`).
 */
export type SegmentReads = 'scan' | 'patch';

/** A manifest staged unread: the object it is, its file, and, once a segment of
 *  it has been asked for, its opening. */
interface UnreadManifest {
  readonly hash: string;
  readonly file: string;
  opening?: Promise<CollectionManifest>;
  /** Whether the opening has settled. */
  settled: boolean;
  /** Why it could not be opened. */
  why?: string;
}

/** A manifest's segments, in its order, and how far ahead of its runner the
 *  fetcher reads them. */
interface ManifestSegments {
  /** The segment files, in the order the manifest names them. */
  readonly files: string[];
  /** The last segment asked for or placed ahead, by its place in `files`; -1
   *  before any. */
  end: number;
  /** How many segments the next ask in order places ahead of it. */
  window: number;
}

/**
 * Places a unit's staged segments as its runner asks for them.
 *
 * @remarks
 * Staging hands it each segment it leaves unplaced ({@link add}). Once
 * started, it watches the directories they would be in, and looks through them
 * besides, for an ask a watch missed: an operating system drops the events past
 * those it can hold, and on Linux and macOS Node's watch does not say so. It
 * places each segment asked for once, in the order asked, at most
 * {@link OBJECT_CONCURRENCY} in flight, and refuses one it was not handed. It
 * reads ahead of the runner as the unit reads ({@link SegmentReads}), at most
 * {@link OBJECT_CONCURRENCY} segments in flight ahead of it. Stopped, it waits
 * for the placements in flight, and takes no ask after.
 *
 * A segment the runner asked for is tried again after a failure that may pass
 * — a store's throttle — {@link FETCH_ATTEMPTS} times in all, and then the
 * fetcher writes why it cannot be placed; a missing object is written at
 * once. A segment placed ahead of the runner is tried once, and a failure
 * writes nothing: the segment is left for the runner's own ask, which tries
 * it again.
 */
export class SegmentFetcher {
  /** Each segment the runner may ask for, by its file: the object it is, the
   *  manifest's segments it is among, and its place among them. */
  private readonly segments = new Map<string, { hash: string; manifest: ManifestSegments; index: number }>();
  /** Each manifest's segments, by the directory they are staged in. */
  private readonly manifests = new Map<string, ManifestSegments>();
  /** Each manifest staged unread, by the directory its segments are to be in. */
  private readonly unread = new Map<string, UnreadManifest>();
  /** The files asked for or placed ahead, placed or refused. */
  private readonly asked = new Set<string>();
  /** The files placed. */
  private readonly here = new Set<string>();
  /** The files asked for, in the order asked. */
  private readonly waiting: string[] = [];
  /** The first of `waiting` that no placement has been free for. It is not taken
   *  off the front, which would move all that are left. */
  private next = 0;
  /** How many files asked for are in flight. */
  private askedInFlight = 0;
  /** The segments to place ahead of the runner, once a placement is free. */
  private readonly ahead: string[] = [];
  /** How many segments placed ahead are in flight. */
  private aheadInFlight = 0;
  /** The placements in flight. */
  private readonly placing = new Set<Promise<void>>();
  private readonly watchers: FSWatcher[] = [];
  /** How many asks the looks have found in each directory. */
  private readonly found = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private placed = 0;

  /**
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param link - Whether a segment placed may share the object's storage, as
   *   staging places it
   * @param reads - How the unit reads its manifests' segments
   */
  constructor(
    private readonly storage: StorageBackend,
    private readonly repo: string,
    private readonly link: boolean,
    private readonly reads: SegmentReads = 'scan',
  ) {}

  /**
   * Leaves a segment for the runner to ask for: it is placed at `file` when it
   * is asked for, or ahead of a runner reading its manifest in order.
   *
   * @remarks
   * A manifest's segments are staged in one directory, and are left in the
   * order it names them, which is the order a scan reads them in.
   *
   * @param hash - The segment's object
   * @param file - Where staging would have placed it
   */
  add(hash: string, file: string): void {
    if (this.segments.has(file)) return;
    const dir = path.dirname(file);
    let manifest = this.manifests.get(dir);
    if (manifest === undefined) {
      manifest = { files: [], end: -1, window: 0 };
      this.manifests.set(dir, manifest);
    }
    this.segments.set(file, { hash, manifest, index: manifest.files.length });
    manifest.files.push(file);
  }

  /**
   * Leaves a whole collection for the runner to ask for, its manifest staged at
   * `file` and not opened here until a segment of it is asked for.
   *
   * @remarks
   * Its segments go in `<file>.segments/`, which its caller makes. A segment its
   * manifest does not name is refused, as one {@link add} was not given is.
   *
   * @param hash - The manifest's object
   * @param file - Where it is staged
   */
  addManifest(hash: string, file: string): void {
    this.unread.set(`${file}.segments`, { hash, file, settled: false });
  }

  /**
   * A manifest {@link addManifest} was given, opened once however often it is
   * asked for, by a fetcher that has stopped too: what a host that stores the
   * runner's changes to the collection reads the collection by.
   *
   * @param file - Where it is staged
   * @returns The manifest
   * @throws {Error} When none was staged there, or the file does not hold the
   *   object it was staged as.
   */
  async manifest(file: string): Promise<CollectionManifest> {
    const unread = this.unread.get(`${file}.segments`);
    if (unread === undefined) throw new Error(`no manifest was staged at ${path.basename(file)}`);
    return this.open(unread);
  }

  /** Opens a manifest staged unread, once, and leaves its segments for the
   *  runner to ask for. */
  private open(unread: UnreadManifest): Promise<CollectionManifest> {
    return unread.opening ??= (async () => {
      try {
        const bytes = await fs.readFile(unread.file);
        if (computeHash(bytes) !== unread.hash) {
          throw new Error(`the manifest staged at ${path.basename(unread.file)} is not the object ${unread.hash}`);
        }
        const manifest = decodeCollectionManifest(bytes);
        for (const { hash } of manifest.entries) this.add(hash, path.join(`${unread.file}.segments`, `${hash}.beast2`));
        return manifest;
      } catch (err) {
        unread.why = err instanceof Error ? err.message : String(err);
        throw err;
      } finally {
        unread.settled = true;
      }
    })();
  }

  /** How many segments were left for the runner to ask for, but those of a
   *  manifest not opened yet. */
  get size(): number {
    return this.segments.size;
  }

  /** How many segments the runner asked for were placed. */
  get fetched(): number {
    return this.placed;
  }

  /** Starts placing what the runner asks for. */
  start(): void {
    const dirs = [...new Set([...[...this.segments.keys()].map((file) => path.dirname(file)), ...this.unread.keys()])];
    for (const dir of dirs) {
      try {
        this.watchers.push(watch(dir, (_event, name) => {
          if (typeof name === 'string' && name.endsWith('.want')) this.ask(path.join(dir, name));
        }));
      } catch {
        // The looks find what is asked for in it.
      }
    }
    this.keepLooking(dirs);
  }

  /** Looks through the directories for an ask a watch missed, one look at a
   *  time, {@link FETCH_POLL_MS} after the last has ended. */
  private keepLooking(dirs: readonly string[]): void {
    this.timer = setTimeout(() => void (async () => {
      for (const dir of dirs) if (!this.stopped) await this.scan(dir);
      if (!this.stopped) this.keepLooking(dirs);
    })(), FETCH_POLL_MS);
  }

  /**
   * Asks for segments in the runner's place: each is placed as one the runner
   * asked for is, in the order given, whether or not it has started. One that
   * cannot be placed is refused, and the runner that then asks for it fails
   * with why.
   *
   * @param files - The segments' files, as {@link add} was given them; one
   *   asked for already is left as it is
   */
  want(files: Iterable<string>): void {
    for (const file of files) {
      if (this.asked.has(file)) continue;
      this.asked.add(file);
      this.waiting.push(file);
    }
    this.pumpAsked();
  }

  /** Stops placing, once the placements in flight have landed; a segment
   *  still waiting to be placed is not. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.waiting.length = 0;
    this.ahead.length = 0;
    for (const watcher of this.watchers) watcher.close();
    this.watchers.length = 0;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    while (this.placing.size > 0) await Promise.all([...this.placing]);
  }

  /**
   * Looks through a directory for asks, and takes them up where there are more
   * than the last look found.
   *
   * @remarks
   * Nothing removes an ask before the unit's directory goes, neither its runner
   * nor its host: as many as before are the same ones. One that a read gives
   * twice is counted once, or it would hide the next. A directory that cannot be
   * read shows none, and the next look reads it again. An ask for a segment
   * whose placing ahead then fails has been counted, so {@link place} looks for
   * it itself.
   */
  private async scan(dir: string): Promise<void> {
    const names = await fs.readdir(dir).catch((): string[] => []);
    const wants = names.filter((name) => name.endsWith('.want'));
    if (wants.length <= (this.found.get(dir) ?? 0)) return;
    this.found.set(dir, new Set(wants).size);
    for (const want of wants) this.ask(path.join(dir, want));
  }

  /**
   * Places the file `want` asks for, once, and reads ahead when the ask
   * follows the last segment of its manifest asked for or placed ahead.
   *
   * @remarks
   * The runner asks only for a segment that is not there, so a runner reading
   * in order next asks for the segment after the window placed ahead: that
   * doubles the window. An ask anywhere else — a keyed read, or the first —
   * reads nothing ahead, and starts the window again.
   *
   * A `patch` asks for the segments its operations land in before it reads any,
   * and for one after a segment it has only where its re-cut goes on past it:
   * each such ask reads {@link SEAM_READ_AHEAD} ahead.
   *
   * The first ask for a segment of a manifest staged unread waits for it to be
   * opened.
   */
  private ask(want: string): void {
    if (this.stopped) return;
    const file = want.slice(0, -'.want'.length);
    const unread = this.unread.get(path.dirname(file));
    if (unread !== undefined && !unread.settled) {
      // Among the placements in flight, so a fetcher that stops waits for it.
      // One that cannot be opened is said as the segment is refused
      const opened: Promise<void> = this.open(unread).then(() => {}, () => {}).finally(() => {
        this.placing.delete(opened);
        this.ask(want);
      });
      this.placing.add(opened);
      return;
    }
    if (this.asked.has(file)) {
      // Waiting to be placed ahead, and asked for first: it is among the asks.
      const queued = this.ahead.indexOf(file);
      if (queued >= 0) {
        this.ahead.splice(queued, 1);
        this.waiting.push(file);
        this.pumpAsked();
      }
      return;
    }
    this.want([file]);
    const segment = this.segments.get(file);
    if (segment === undefined) return;
    const { manifest, index } = segment;
    if (this.reads === 'patch') {
      if (index > 0 && this.here.has(manifest.files[index - 1]!)) this.readAhead(manifest, index, SEAM_READ_AHEAD);
      return;
    }
    if (manifest.end >= 0 && index === manifest.end + 1) {
      manifest.window = Math.min(Math.max(1, manifest.window * 2), MAX_READ_AHEAD);
      this.readAhead(manifest, index, manifest.window);
    } else {
      manifest.window = 0;
    }
    manifest.end = Math.max(manifest.end, index + manifest.window);
  }

  /** Places the `count` segments after one of a manifest's, but for those
   *  asked for already. */
  private readAhead(manifest: ManifestSegments, index: number, count: number): void {
    for (const next of manifest.files.slice(index + 1, index + 1 + count)) {
      if (this.asked.has(next)) continue;
      this.asked.add(next);
      this.ahead.push(next);
    }
    this.pump();
  }

  /** Starts placing the files asked for, while fewer than
   *  {@link OBJECT_CONCURRENCY} of them are in flight. */
  private pumpAsked(): void {
    while (!this.stopped && this.askedInFlight < OBJECT_CONCURRENCY && this.next < this.waiting.length) {
      this.askedInFlight++;
      this.launch(this.waiting[this.next++]!, false);
    }
  }

  /** Starts placing the segments waiting to be placed ahead, while fewer than
   *  {@link OBJECT_CONCURRENCY} are in flight. */
  private pump(): void {
    while (!this.stopped && this.aheadInFlight < OBJECT_CONCURRENCY && this.ahead.length > 0) {
      this.aheadInFlight++;
      this.launch(this.ahead.shift()!, true);
    }
  }

  /** Starts placing a segment, keeping it among the placements in flight. */
  private launch(file: string, ahead: boolean): void {
    const placing = this.place(file, ahead).finally(() => {
      this.placing.delete(placing);
      if (ahead) {
        this.aheadInFlight--;
        this.pump();
      } else {
        this.askedInFlight--;
        this.pumpAsked();
      }
    });
    this.placing.add(placing);
  }

  /**
   * Places a segment, whole. One asked for is tried again after a failure that
   * may pass, and then the fetcher writes why it cannot be placed; one placed
   * ahead is tried once, and a failure is left to the runner's own ask.
   */
  private async place(file: string, ahead: boolean): Promise<void> {
    const segment = this.segments.get(file);
    if (segment === undefined) {
      await writeRefusal(file, this.unread.get(path.dirname(file))?.why ?? `${path.basename(file)} is no segment of the unit's inputs`);
      return;
    }
    for (let attempt = 1; ; attempt++) {
      const partial = `${file}.${uuidv7()}.partial`;
      try {
        await this.storage.objects.materialize(this.repo, segment.hash, partial, { link: this.link });
        await fs.rename(partial, file);
        this.here.add(file);
        this.placed++;
        return;
      } catch (err) {
        await fs.rm(partial, { force: true }).catch(() => { /* swept with the scratch directory */ });
        if (this.stopped) return;
        if (ahead) {
          // Not asked for: the runner's own ask tries it again — now, when it
          // asked while this was in flight, as an ask the window has passed.
          this.asked.delete(file);
          if (existsSync(`${file}.want`)) this.want([file]);
          return;
        }
        if (attempt >= FETCH_ATTEMPTS || err instanceof ObjectNotFoundError) {
          await writeRefusal(file, err instanceof Error ? err.message : String(err));
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, FETCH_RETRY_MS * 2 ** (attempt - 1)));
      }
    }
  }
}

/** Writes why a segment cannot be placed, which the runner that asked for it
 *  fails with: under a name of its own, renamed into place whole, so a runner
 *  that finds it reads all of it. */
async function writeRefusal(file: string, why: string): Promise<void> {
  const partial = `${file}.error.${uuidv7()}.partial`;
  try {
    await fs.writeFile(partial, why);
    await fs.rename(partial, `${file}.error`);
  } catch {
    // The runner has gone, with its scratch directory
    await fs.rm(partial, { force: true }).catch(() => { /* gone with it */ });
  }
}
