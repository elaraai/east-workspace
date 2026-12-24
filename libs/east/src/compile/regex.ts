/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * East's regular expressions: JavaScript's, over characters.
 *
 * A pattern means what it means in JavaScript, with one difference: a
 * character past U+FFFF, an emoji say, is one character and not two halves, as
 * it is everywhere else in East. JavaScript's own `u` flag would make it one,
 * and with it brings another grammar and another pairing of upper and lower
 * case, so a pattern would mean something else for it.
 *
 * So the text is matched with a stand-in for each such character: a half of
 * one, alone, which JavaScript's engine takes for one character that is no
 * letter, digit or white space, as those characters are to it. The pattern is
 * written over for the stand-ins, and what it matches is given back from the
 * text. Two characters the pattern does not tell apart have one stand-in,
 * unless it refers back to a group, when each has its own.
 *
 * None of this is done for a text and a pattern that hold no such character,
 * which the engine is given as they are.
 *
 * A half written alone in a pattern (`\ud83d`) is no character and matches
 * nothing. Two side by side are the character they make, in a class each too:
 * the usual `[\ud800-\udbff][\udc00-\udfff]` matches an emoji.
 *
 * `east-c` holds the same rules over PCRE2 (`regex_js.c`).
 *
 * @packageDocumentation
 */

const HALF = /[\ud800-\udfff]/;
/** What a pattern holds that names a half or a whole of a character past U+FFFF. */
const NAMES_HALF = /[\ud800-\udfff]|\\u[dD][89a-fA-F]/;
const REFERS_BACK = /\\(?:[1-9]|k<)/;
/** A repeat, and how often it repeats at the least and at the most. */
const REPEAT = /^(?:[*+?]|\{(\d+)(,(\d*))?\})\??/;

const FIRST_STAND_IN = 0xD800;
const STAND_INS = 0x800;

type Range = readonly [from: number, to: number];

/** What stands in a pattern for one character: a character, or a class. */
interface CharacterSet {
  readonly negated: boolean;
  /** The sets it names, as written: `\d`, `\S`. */
  readonly named: string;
  readonly ranges: readonly Range[];
}

/** The place, counted in characters, of a place counted in code units, which may be the text's end. */
export function characterIndex(text: string, codeUnitIndex: number): bigint {
  let characters = 0;
  let codeUnits = 0;
  for (const char of text) {
    if (codeUnits >= codeUnitIndex) break;
    codeUnits += char.length;
    characters++;
  }
  return BigInt(characters);
}

/**
 * Why a replacement is refused, or `undefined` for one that is not: only `$$`,
 * `$1` and its like, and `$<name>` are taken. This is stricter than JavaScript,
 * which has `$&` and others too, and takes any other `$` for text.
 */
function replacementFault(replacement: string): string | undefined {
  const fault = (why: string): string => `invalid regex replacement string: ${why}`;
  const characterAt = (i: number): string => String.fromCodePoint(replacement.codePointAt(i)!);
  for (let i = replacement.indexOf("$"); i !== -1; i = replacement.indexOf("$", i)) {
    i++;
    if (i === replacement.length) return fault("unescaped $ at end of string");
    if (replacement[i] === "$") {
      i++;
    } else if (replacement[i] === "<") {
      const from = ++i;
      while (replacement[i] !== ">") {
        if (i === replacement.length) return fault("unterminated group name in $<...>");
        if (!/\w/.test(replacement[i]!)) return fault(`invalid character ${JSON.stringify(characterAt(i))} in group name in $<...>`);
        i++;
      }
      if (i === from) return fault("empty group name in $<>");
    } else if (!/[1-9]/.test(replacement[i]!)) {
      return fault(`unescaped $ at $${characterAt(i)}`);
    }
  }
  return undefined;
}

/** Why a pattern or its flags are refused, or cannot be matched with a text. */
export class RegexFault extends Error {}

/** A regular expression, made once and matched with any number of texts. */
export class EastRegex {
  /** The pattern as JavaScript reads it, for a text without a character past U+FFFF. */
  private readonly plain: RegExp | undefined;
  private readonly plainGlobal: RegExp | undefined;
  /** The pattern in parts, for one with: made when first asked for. */
  private parts: (string | CharacterSet)[] | undefined;
  /** The stand-in of each character met, by the character, and by what tells it apart. */
  private readonly standIns = new Map<number, number>();
  private readonly keys = new Map<string, number>();
  /** The characters each stand-in stands for as the parts' sets see them: a bit a set. */
  private readonly held: string[] = [];
  private standing: { readonly search: RegExp; readonly global: RegExp } | undefined;
  /** The last replacement found to have no fault. */
  private sound: string | undefined;

  /** The flags but `g`: whether every match is asked for is the caller's to
   *  say, and with it left on each search would start where the last one ended. */
  private readonly flags: string;
  /** Whether JavaScript itself takes a character past U+FFFF for one, by the pattern's own flag. */
  private readonly unicode: boolean;
  private readonly ignoresCase: boolean;
  private readonly refersBack: boolean;

  /**
   * @param pattern - The pattern, in JavaScript's grammar
   * @param given - JavaScript's flags
   * @throws {RegexFault} When JavaScript refuses either, in its words
   */
  constructor(private readonly pattern: string, private readonly given: string) {
    this.flags = given.replace("g", "");
    this.unicode = /[uv]/.test(given);
    this.ignoresCase = given.includes("i");
    this.refersBack = REFERS_BACK.test(pattern);
    const plain = this.unicode || !NAMES_HALF.test(pattern);
    try {
      new RegExp(plain ? pattern : "", given); // refuses what is wrong as it was given
      if (plain) {
        this.plain = new RegExp(pattern, this.flags);
        this.plainGlobal = new RegExp(pattern, `${this.flags}g`);
      }
    } catch (e: unknown) {
      throw new RegexFault((e as Error).message);
    }
    if (!plain) this.compileStanding();
  }

  /** Whether a text holds a match. */
  test(text: string): boolean {
    const plain = this.plainFor(text);
    // Not `test`, which goes on from the last match under the `y` flag
    return plain === undefined ? this.search(text) !== -1n : text.search(plain) !== -1;
  }

  /** Where the first match starts, counted in characters, or -1. */
  search(text: string): bigint {
    const plain = this.plainFor(text);
    if (plain !== undefined) {
      const at = text.search(plain);
      return at <= 0 ? BigInt(at) : characterIndex(text, at);
    }
    const stood = this.stand(text);
    // Each character is one code unit of what stands for the text
    return BigInt(stood.search(this.standing!.search));
  }

  /**
   * The text with each match replaced.
   *
   * @throws {RegexFault} When the replacement is none East takes ({@link replacementFault})
   */
  replace(text: string, replacement: string): string {
    if (replacement !== this.sound) {
      const fault = replacementFault(replacement);
      if (fault !== undefined) throw new RegexFault(fault);
      this.sound = replacement;
    }
    if (this.plainFor(text) !== undefined) return text.replaceAll(this.plainGlobal!, replacement);
    const stood = this.stand(text);
    const characters = Array.from(text);
    const slice = (from: number, to: number): string => characters.slice(from, to).join("");
    let out = "";
    let done = 0;
    for (const match of stood.matchAll(this.standing!.global)) {
      const { indices } = match as RegExpMatchArray & { indices: ([number, number] | undefined)[] & { groups?: Record<string, [number, number] | undefined> } };
      const [from, to] = indices[0]!;
      const caught = (at: [number, number] | undefined): string => (at === undefined ? "" : slice(at[0], at[1]));
      out += slice(done, from) + replacement.replace(/\$(?:\$|([1-9]\d?)|<(\w+)>)/g, (all: string, number: string | undefined, name: string | undefined) => {
        if (name !== undefined) return indices.groups === undefined ? all : caught(indices.groups[name]);
        if (number === undefined) return "$";
        // `$12` is group 12, or, with fewer groups than that, group 1 and a 2
        if (Number(number) < indices.length) return caught(indices[Number(number)]);
        if (number.length === 2 && Number(number[0]) < indices.length) return caught(indices[Number(number[0])]) + number[1]!;
        return all;
      });
      done = to;
    }
    return out + slice(done, characters.length);
  }

  /** The pattern as it is, where the text can be matched with that. */
  private plainFor(text: string): RegExp | undefined {
    return this.unicode || !HALF.test(text) ? this.plain : undefined;
  }

  /** The text with a stand-in for each character past U+FFFF, one code unit a character. */
  private stand(text: string): string {
    this.parts ??= readPattern(this.pattern);
    for (let again = false; ; again = true) {
      const stood = this.standWithin(text);
      if (stood !== undefined) return stood;
      // The stand-ins are used up, by the texts before or by this one alone
      this.standIns.clear();
      this.keys.clear();
      this.held.length = 0;
      this.standing = undefined;
      if (again) throw new RegexFault(`a pattern that refers back to a group cannot be matched with a text of more than ${STAND_INS} characters past U+FFFF, no two the same`);
    }
  }

  private standWithin(text: string): string | undefined {
    let full = false;
    const stood = text.replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, (char) => {
      if (char.length === 1) return "\ufffd"; // half a character: no String is to hold one
      const standIn = this.standInOf(char.codePointAt(0)!);
      if (standIn === undefined) full = true;
      return standIn === undefined ? "" : String.fromCharCode(FIRST_STAND_IN + standIn);
    });
    if (full) return undefined;
    if (this.standing === undefined) this.compileStanding();
    return stood;
  }

  private standInOf(character: number): number | undefined {
    const known = this.standIns.get(character);
    if (known !== undefined) return known;
    const alike = this.ignoresCase ? sameLetter(character) : [character];
    let held = "";
    for (const part of this.parts!) {
      if (typeof part !== "string") held += alike.some((c) => part.ranges.some(([from, to]) => from <= c && c <= to)) ? "1" : "0";
    }
    const key = this.refersBack ? String(Math.min(...alike)) : held;
    let standIn = this.keys.get(key);
    if (standIn === undefined) {
      if (this.held.length === STAND_INS) return undefined;
      standIn = this.held.push(held) - 1;
      this.keys.set(key, standIn);
      if (held.includes("1")) this.standing = undefined; // a set of the pattern holds it
    }
    this.standIns.set(character, standIn);
    return standIn;
  }

  /** Writes the pattern for the stand-ins there are. */
  private compileStanding(): void {
    const flags = this.flags.replace("d", "");
    try {
      this.parts ??= readPattern(this.pattern);
      let set = 0;
      const source = this.parts.map((part) => {
        if (typeof part === "string") return part;
        const at = set++;
        const standIns = this.held.flatMap((held, standIn) => (held[at] === "1" ? [escaped(FIRST_STAND_IN + standIn)] : []));
        return `[${part.negated ? "^" : ""}${part.named}${part.ranges.map(basicRange).join("")}${standIns.join("")}]`;
      }).join("");
      this.standing = { search: new RegExp(source, flags), global: new RegExp(source, `${flags}dg`) };
    } catch (e: unknown) {
      // Said of the pattern that was given, not of what was written for it
      const why = (e as Error).message;
      throw new RegexFault(`Invalid regular expression:/${this.pattern}/${this.given}: ${why.slice(why.lastIndexOf(": ") + 1).trimStart()}`);
    }
  }
}

/** A code unit as a pattern writes it. */
function escaped(codeUnit: number): string {
  return `\\u${codeUnit.toString(16).padStart(4, "0")}`;
}

/** What a class holds of a range up to U+FFFF, the halves of characters left out. */
function basicRange([from, to]: Range): string {
  const one = (lo: number, hi: number): string => (lo > hi ? "" : `${escaped(lo)}-${escaped(hi)}`);
  return one(from, Math.min(to, 0xD7FF)) + one(Math.max(from, 0xE000), Math.min(to, 0xFFFF));
}

/** The characters `i` pairs with one, itself among them: those of the same single upper case. */
function sameLetter(character: number): number[] {
  const upper = (c: number): number => {
    const [first, ...rest] = String.fromCodePoint(c).toUpperCase();
    return rest.length === 0 ? first!.codePointAt(0)! : c;
  };
  const lower = String.fromCodePoint(character).toLowerCase().codePointAt(0)!;
  return [...new Set([character, upper(character), lower])].filter((c) => upper(c) === upper(character));
}

const isHigh = (c: number): boolean => c >= 0xD800 && c <= 0xDBFF;
const isLow = (c: number): boolean => c >= 0xDC00 && c <= 0xDFFF;

/** Whether a set is of halves alone, each as `isHalf` says. */
function ofHalves(set: CharacterSet, isHalf: (c: number) => boolean): boolean {
  return !set.negated && set.named === "" && set.ranges.length > 0 && set.ranges.every(([from, to]) => isHalf(from) && isHalf(to));
}

/** The characters made of a half of each of two sets. */
function joined(highs: CharacterSet, lows: CharacterSet): CharacterSet {
  const join = (high: number, low: number): number => 0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00);
  const ranges: Range[] = [];
  for (const [from, to] of highs.ranges) {
    for (const [lo, hi] of lows.ranges) {
      if (lo === 0xDC00 && hi === 0xDFFF) ranges.push([join(from, lo), join(to, hi)]);
      else for (let high = from; high <= to; high++) ranges.push([join(high, lo), join(high, hi)]);
    }
  }
  return { negated: false, named: "", ranges };
}

/**
 * Reads a pattern into what is left as it is written, and the characters and
 * classes that may hold a character past U+FFFF.
 *
 * @throws {SyntaxError} For a class whose range runs backwards: every other
 *   fault is the engine's to find, in what is written from the parts
 */
function readPattern(pattern: string): (string | CharacterSet)[] {
  const parts: (string | CharacterSet)[] = [];
  const named = /\(\?<(?![=!])/.test(pattern);
  let at = 0;
  let before: CharacterSet | undefined; // the part just read, when it is a set

  const put = (part: string | CharacterSet): void => {
    if (typeof part === "string") {
      if (typeof parts.at(-1) === "string") parts.push(parts.pop() as string + part);
      else parts.push(part);
      before = undefined;
      return;
    }
    if (before !== undefined && ofHalves(before, isHigh) && ofHalves(part, isLow)) {
      parts.pop();
      // A repeat after the two is of the low half, of which there is one
      const repeat = REPEAT.exec(pattern.slice(at));
      if (repeat !== null) at += repeat[0].length;
      const least = repeat?.[1] === undefined ? 0 : Number(repeat[1]);
      const most = repeat?.[1] === undefined || repeat[3] === "" ? Infinity : Number(repeat[3] ?? repeat[1]);
      parts.push(least > 1 || most === 0 ? { negated: false, named: "", ranges: [] } : joined(before, part));
      // Its place is kept, for the engine to refuse another after it
      if (repeat !== null) put("{1}");
      else before = parts.at(-1) as CharacterSet;
      return;
    }
    parts.push(part);
    before = part;
  };

  /** Four hex digits at a place, as a number. */
  const hexAt = (from: number, digits: number): number | undefined => {
    const text = pattern.slice(from, from + digits);
    return text.length === digits && /^[\da-fA-F]+$/.test(text) ? parseInt(text, 16) : undefined;
  };
  /** The character `\u` and four digits stand for, or two such that are its halves; the cursor past them. */
  const readUnicode = (): number | undefined => {
    const first = hexAt(at + 2, 4);
    if (first === undefined) return undefined;
    at += 6;
    const second = isHigh(first) && pattern.startsWith("\\u", at) ? hexAt(at + 2, 4) : undefined;
    if (second === undefined || !isLow(second)) return first;
    at += 6;
    return 0x10000 + ((first - 0xD800) << 10) + (second - 0xDC00);
  };
  const readCharacter = (): number => {
    const character = pattern.codePointAt(at)!;
    at += character > 0xFFFF ? 2 : 1;
    return character;
  };

  /** A class's next member: a character, or a set as it is written. */
  const readMember = (): number | string => {
    if (pattern[at] !== "\\" || at + 1 === pattern.length) return readCharacter();
    const letter = pattern[at + 1]!;
    if (/[dDsSwW]/.test(letter)) {
      at += 2;
      return `\\${letter}`;
    }
    if (letter === "u") {
      const character = readUnicode();
      if (character !== undefined) return character;
    } else if (letter === "x") {
      const character = hexAt(at + 2, 2);
      if (character !== undefined) {
        at += 4;
        return character;
      }
    } else if (letter === "c") {
      // `\c` before no letter is a backslash, and the `c` the next member
      if (!/\w/.test(pattern[at + 2] ?? "")) return readCharacter();
      at += 3;
      return pattern.charCodeAt(at - 1) & 31;
    } else if (/[0-7]/.test(letter)) {
      const [octal] = /^(?:[0-3][0-7]{0,2}|[4-7][0-7]?)/.exec(pattern.slice(at + 1, at + 4))!;
      at += 1 + octal.length;
      return parseInt(octal, 8);
    }
    const control = "bfnrtv".indexOf(letter);
    at++;
    const character = readCharacter();
    return control === -1 ? character : [8, 12, 10, 13, 9, 11][control]!;
  };

  const readClass = (): CharacterSet => {
    at++;
    const negated = pattern[at] === "^";
    if (negated) at++;
    let sets = "";
    const ranges: Range[] = [];
    const add = (member: number | string): void => {
      if (typeof member === "string") sets += member;
      else ranges.push([member, member]);
    };
    while (pattern[at] !== "]") {
      const from = readMember();
      if (pattern[at] !== "-" || pattern[at + 1] === "]") {
        add(from);
        continue;
      }
      at++;
      const to = readMember();
      if (typeof from === "number" && typeof to === "number") {
        if (from > to) throw new SyntaxError("Range out of order in character class");
        ranges.push([from, to]);
      } else {
        // No range: a set, a `-` and another member
        add(from);
        add(0x2D);
        add(to);
      }
    }
    at++;
    return { negated, named: sets, ranges };
  };

  const one = (character: number): CharacterSet => ({ negated: false, named: "", ranges: [[character, character]] });
  while (at < pattern.length) {
    const char = pattern[at]!;
    if (char === "[" && closes(pattern, at)) {
      put(readClass());
    } else if (char === "\\" && at + 1 < pattern.length) {
      const next = pattern[at + 1]!;
      if (next === "u" && hexAt(at + 2, 4) !== undefined) {
        const character = readUnicode()!;
        put(one(character));
      } else if (next === "k" && named) {
        const end = pattern.indexOf(">", at);
        put(pattern.slice(at, end === -1 ? pattern.length : end + 1));
        at = end === -1 ? pattern.length : end + 1;
      } else if (HALF.test(next)) {
        at++;
        put(one(readCharacter()));
      } else {
        at += 2;
        put(char + next);
      }
    } else if (named && /^\(\?<(?![=!])/.test(pattern.slice(at, at + 4))) {
      const end = pattern.indexOf(">", at);
      put(pattern.slice(at, end === -1 ? pattern.length : end + 1));
      at = end === -1 ? pattern.length : end + 1;
    } else if (HALF.test(char)) {
      const character = readCharacter();
      put(one(character));
    } else {
      at++;
      put(char);
    }
  }
  return parts;
}

/** Whether a class that opens at a place is closed: one that is not is left for the engine to refuse. */
function closes(pattern: string, open: number): boolean {
  for (let i = open + 1; i < pattern.length; i++) {
    if (pattern[i] === "\\") i++;
    else if (pattern[i] === "]") return true;
  }
  return false;
}
