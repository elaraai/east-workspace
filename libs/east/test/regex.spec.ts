/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, type NullType } from "../src/index.js";
import type { BlockBuilder } from "../src/expr/block.js";
import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";

// A pattern means on every runtime what it means in JavaScript. Each expected
// answer here is JavaScript's own, asked when the suite is built, so a runtime
// whose engine reads a pattern by another language's rules fails.

/** Whether each text holds a match, as JavaScript says. */
const contains = ($: BlockBuilder<NullType>, regex: RegExp, texts: string[]) => {
    for (const text of texts) {
        $(assert.equal(East.value(text).contains(regex), new RegExp(regex.source, regex.flags).test(text)));
    }
};

/** What each text is with its matches replaced, as JavaScript says. */
const replaced = ($: BlockBuilder<NullType>, regex: RegExp, texts: string[], replacement: string) => {
    for (const text of texts) {
        $(assert.equal(
            East.value(text).replace(regex, replacement),
            text.replaceAll(new RegExp(regex.source, `${regex.flags}g`), replacement),
        ));
    }
};

await describe("Regular expressions", (test) => {
    test("$ and ^ are the text's ends, or a line's", $ => {
        const texts = ["12", "12\n", "\n12", "12\r\n", "a\n12\nb", "a\r12\rb", "a\u202812\u2029b", "a\v12\vb", "a\u008512", ""];
        contains($, /^\d+$/, texts);
        contains($, /^\d+$/m, texts);
        replaced($, /^/m, texts, ">");
        replaced($, /$/m, texts, "<");
    });

    test(". matches all but a line's end", $ => {
        const texts = ["a b", "a\nb", "a\rb", "a\u2028b", "a\u2029b", "a\vb", "a\fb", "a\u0085b", "a\u00e9b"];
        contains($, /a.b/, texts);
        contains($, /a.b/s, texts);
        replaced($, /.+/, texts, "x");
    });

    test("\\d, \\w and \\b are ASCII's, and \\s JavaScript's white space", $ => {
        const texts = ["7", "\u0663", "\uff17", "a", "_", "\u00e9", "\u00df", " ", "\u00a0", "\u0085", "\u180e", "\u2003", "\u3000", "\ufeff", "\v", "-"];
        for (const regex of [/^\d$/, /^\w$/, /^\s$/, /^\D$/, /^\W$/, /^\S$/, /^[\d_]$/, /^[^\w]$/, /^[\s-]$/, /^[^\S]$/, /^[\Sa]$/i]) {
            contains($, regex, texts);
        }
        replaced($, /\b/, ["caf\u00e9 au lait", "a-b", "\u00e9a"], "|");
        replaced($, /\B/, ["caf\u00e9", "ab"], "|");
    });

    test("escapes and brackets are read by JavaScript's grammar", $ => {
        contains($, /\u0061\x62\cA\0\t/, ["ab\x01\0\t", "u0061"]);
        contains($, /[^]/, ["", "\n", "a"]);
        contains($, /[]/, ["", "\n", "a"]);
        contains($, new RegExp("^a{,2}$"), ["a{,2}", "a", "aa", ""]);
        contains($, new RegExp("^a{$"), ["a{", "a"]);
        contains($, new RegExp("^\\Z\\A\\h\\R\\e\\Q$"), ["ZAhReQ", "", "\x1b"]);
        contains($, new RegExp("^\\8\\07\\101$"), ["8\x07A"]);
        contains($, new RegExp("^[\\w-z]$"), ["-", "a", "z", "+"]);
        contains($, new RegExp("^[\\b\\c1\\c]$"), ["\b", "\x11", "\\", "c", "b"]);
        contains($, /^[a\]\-^]$/, ["a", "]", "-", "^", "\\"]);
        contains($, /[[:alpha:]]/, ["a]", "a", ":]", "b"]);
        contains($, /a b#c/, ["a b#c", "ab"]);
    });

    test("upper and lower case are paired as JavaScript pairs them", $ => {
        const letters = ["k", "K", "\u212a", "s", "\u017f", "\u00e9", "\u00c9", "\u00df", "\u1e9e", "\u00e5", "\u212b", "\u03c9", "\u03a9", "\u2126", "\u03b8", "\u03d1", "\u03f4", "\u03c3", "\u03c2", "\u1f80", "\u1f88", "i", "I", "\u0130", "\u0131", "\u00b5", "\u03bc"];
        const all = letters.join("");
        for (const c of letters) replaced($, new RegExp(c, "i"), [all], "*");
        for (const regex of [/[a-z]/i, /[^a-z]/i, /[\u00c0-\u00de]/i, /[^\u00c0-\u00de]/i, /[\u0391-\u03a9]/i, /[\u2126\u212b]/i, /[^\u03c9\u1f80]/i, /\w/i, /[\W]/i]) {
            replaced($, regex, [all], "*");
        }
    });

    test("a group keeps what the last round of its repeat caught", $ => {
        const shown = "[$1|$2|$3|$4|$5]";
        for (const [regex, text] of [
            [/(?:(a)|b)*()()()()/, "ab"], [/(?:(a)|(b))+()()()/, "abba"], [/(z)((a+)?(b+)?(c))*/, "zaacbbbcac"],
            [/(a*)*()()()()/, "aab"], [/(|a)+()()()()/, "aaa"], [/(a\1)*()()()()/, "aaa"], [/(?:(a)|b\1)*()()()()/, "abab"],
            [/(?:(a)|(b)|c)+\1\2()()()/, "abcab"], [/((a)|(b))*?c()()/, "abc"], [/(?:(?:(a)|b){2}(c)?)+()()()/, "abcbb"],
            [/(\w+)\s(\w+)()()()/, "left right"], [/(?:(\d+),?)*()()()()/, "1,22,333"], [/(a?)*?b()()()()/, "aab"],
        ] as [RegExp, string][]) {
            replaced($, regex, [text], shown);
        }
    });

    test("a replacement names groups as JavaScript's does", $ => {
        const twelve = new RegExp("(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)(k)(l)");
        for (const with_ of ["$12$11$1", "$13", "$100", "$$1", "$1$$", "\u00e9$2\u00e9", "\\1", "$<x>"]) replaced($, twelve, ["abcdefghijkl"], with_);
        for (const with_ of ["$2", "$10", "$1$1"]) replaced($, /(a)|b/, ["ab"], with_);
        replaced($, /(?<year>\d{4})-(?<month>\d\d)/, ["2024-01, 2025-12"], "$<month>/$<year>$<none>");
        for (const wrong of ["$", "a$", "$x", "$0", "$&", "$<", "$<a", "$<>", "$<a b>", "$\u00e9"]) {
            $(assert.throws(East.value("a").replace(/a/, wrong)));
        }
    });

    test("an empty match moves on by a character", $ => {
        for (const regex of [/(?:)/, /a*/, /a*?/, /\b/, /(?=b)/, /$/, /x?/]) replaced($, regex, ["", "a", "baac", "\u00e9b\n"], "-");
    });

    // Patterns made by a fixed sequence, so each build asks the same: what is
    // nested in what is where two engines part.
    test("generated patterns", $ => {
        let state = 20241224;
        const next = (n: number) => {
            state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
            return (state >>> 8) % n;
        };
        const pick = <T,>(from: T[]): T => from[next(from.length)]!;
        const atom = (depth: number): string => {
            if (depth === 0 || next(3) > 0) {
                return pick(["a", "b", "c", "a", "b", ".", "\\w", "\\s", "\\d", "[ab]", "[^a]", "[^\\w]", "\\b", "\u00e9", "1", "\\1", "\\2", "\\n"]);
            }
            return pick([`(${either(depth - 1)})`, `(${either(depth - 1)})`, `(?:${either(depth - 1)})`, "(?=a)", "(?!b)"]);
        };
        const sequence = (depth: number): string => {
            let out = "";
            for (let i = next(3); i >= 0; i--) {
                const one = atom(depth);
                out += one === "\\b" ? one : one + pick(["", "", "", "*", "+", "?", "{2}", "{0,2}", "*?", "+?", "??"]);
            }
            return out;
        };
        const either = (depth: number): string => sequence(depth) + (next(3) === 0 ? `|${next(4) === 0 ? "" : sequence(depth)}` : "");
        const text = () => Array.from({ length: 1 + next(8) }, () => pick(["a", "b", "a", "b", "c", "1", " ", "\n", "\u00e9", "A"])).join("");
        for (let i = 0; i < 400; i++) replaced($, new RegExp(either(3), pick(["", "", "i", "m", "s"])), [text()], "[$1|$2|$3]");
    });
});
