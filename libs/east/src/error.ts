/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import type { Location } from "./location.js";

/**
 * Internal error for invariant violations in the East compiler/runtime.
 * These indicate bugs in East itself, not user errors.
 */
export class InternalError extends Error {
  constructor(message: string) {
    super(`Internal East error: ${message}`);
    this.name = "InternalError";
  }
}

/**
 * A read that a lazy collection value served from its blob or manifest
 * failed: the bytes are corrupt, or a segment could not be fetched.
 *
 * Compiled East code raises it as an {@link EastError} at the location of the
 * builtin, loop or platform call that made the read, which is where east-c
 * reports it.
 *
 * @internal
 */
export class LazyReadError extends Error {
  constructor(message: string, options: { cause?: unknown } = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "LazyReadError";
  }
}

export class EastError extends Error {
  public location: Location[];
  public eastMessage: string;

  constructor(message: string, options: { cause?: any, location?: Location[] } = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.eastMessage = message;
    this.location = options.location ?? [];
  }

  override toString(): string {
    // Format matches east-c / east-py: message on one line, innermost-first
    // `  at <file>:<line>:<col>` frames below. Caller typically prefixes the
    // whole thing with `Error: ` when printing to stderr.
    const lines = [this.eastMessage];
    for (const frame of this.location) {
      lines.push(`  at ${frame.filename}:${frame.line}:${frame.column}`);
    }
    return lines.join("\n");
  }

  get formattedMessage(): string {
    return this.toString();
  }
}

/**
 * Gives what a caught value says: the `message` of an error, or of any object
 * that carries one as a string, and the text of anything else.
 *
 * @remarks
 * JavaScript throws any value, so a `catch` clause's variable is `unknown`.
 * This is the one reading of it for a message worded around a failure: no
 * caller types the variable `any` to reach `.message`, or words the other
 * case by hand. It never throws, whatever it is given.
 *
 * @param thrown - The value a `catch` clause caught
 * @returns Its message
 *
 * @example
 * ```ts
 * try {
 *   return readFileSync(path, "utf-8");
 * } catch (err) {
 *   throw new EastError(`Failed to read file ${path}: ${thrownMessage(err)}`, { cause: err });
 * }
 * ```
 */
export function thrownMessage(thrown: unknown): string {
  try {
    if (typeof thrown === "object" && thrown !== null && "message" in thrown && typeof thrown.message === "string") {
      return thrown.message;
    }
    return String(thrown);
  } catch {
    // An object whose `message` or whose conversion to text throws: what an
    // object with neither says, without touching this one again.
    return "[object Object]";
  }
}
