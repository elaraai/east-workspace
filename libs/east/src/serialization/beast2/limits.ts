/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The limits a reader sets on a decode of a blob someone else wrote, and the
 * error a decode past one throws. A module of its own, which imports nothing
 * at run time, so the type table's reader — which the type system loads — can
 * throw the error without loading the decode's compile glue.
 */

import type { EastTypeValue } from "../../type_of_type.js";

/**
 * What a decode reads and builds at most: the limits a reader sets on a blob
 * someone else wrote — a request's body, say — so that a few kilobytes on the
 * wire cannot make it build a value of a gigabyte. Each limit is checked as soon
 * as the decode reads how much it would build, before it builds it: a blob past
 * one is refused with a {@link Beast2LimitError}. A limit left out is no limit.
 *
 * @remarks
 * A v5 collection's content is runs, each `varint(n)` and then its `n`
 * entries, so a run is held to the limits as its count is read. A v4 container
 * lists its containers, each with its count, and its strings in tables before
 * its value, and allocates them as it reads them, so each container's count is
 * held to {@link maxEntries} and added to the total as its table is read, and
 * each table — its containers, its strings — holds at most
 * {@link maxTotalEntries} rows.
 */
export type Beast2DecodeLimits = {
  /** The most entries any one Array, Set or Dict may hold: a Dict's entries
   *  are its pairs. */
  maxEntries?: number;
  /** The most entries every Array, Set and Dict of the value may hold
   *  together. */
  maxTotalEntries?: number;
  /**
   * The most bytes the blob's type section may hold — a structural section, or
   * a well-known one's fallback — checked as its length is read, before its
   * bytes are. A decode given it parses a section of its own, which it never
   * keeps in the process's type-section cache, and registers no recursive type
   * of it with the process: a type section a reader is sent leaves nothing
   * behind, whether the decode reads the blob or refuses it.
   */
  maxTypeSectionBytes?: number;
  /**
   * Whether the blob may name a container it holds already, rather than write
   * it again — a back-reference — so that one container stands at several
   * places of the value, as a writer writes a value holding one container
   * twice. Left out, or `true`, it may. `false` refuses one: a v5 blob's `REF`
   * tag, and a v4 blob's naming one row of its value table a second time; and a
   * v4 row must then be named as the type it is.
   *
   * @remarks
   * A reader holding a value to {@link maxTotalEntries} sets it to `false`: an
   * aliased container's entries are counted once, however often the value
   * names it. So does a reader that changes what it decoded, which a change at
   * one place must not show at another.
   */
  backReferences?: boolean;
};

/**
 * Thrown by a decode whose blob passes a limit it was given
 * ({@link Beast2DecodeLimits}), before the decode builds what is past it.
 */
export class Beast2LimitError extends Error {
  /** The limit the blob passes. */
  readonly limit: keyof Beast2DecodeLimits;
  /** How much the decode had read when it refused: the entries one collection
   *  holds by then (`maxEntries`), the entries in all (`maxTotalEntries`), the
   *  bytes the type section declares (`maxTypeSectionBytes`), or the place of
   *  the container named again, in the order the blob defines its containers
   *  (`backReferences`). A collection whose content is several runs holds at
   *  least so many. */
  readonly count: number;
  /** The collection's type, for `maxEntries`; `null` for the others. */
  readonly type: EastTypeValue | null;

  /**
   * @param limit - the limit the blob passes
   * @param count - how much the decode had read
   * @param type - the collection's type, for `maxEntries`
   * @param message - the refusal's words
   */
  constructor(limit: keyof Beast2DecodeLimits, count: number, type: EastTypeValue | null, message: string) {
    super(message);
    this.name = "Beast2LimitError";
    this.limit = limit;
    this.count = count;
    this.type = type;
  }
}
