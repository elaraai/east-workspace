/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, encodeBeast2For, ArrayType, BlobType, DateTimeType, DictType, FloatType, IntegerType, NullType, SetType, StringType, StructType } from "../src/index.js";
import type { BlockBuilder } from "../src/expr/block.js";
import type { IntegerExpr } from "../src/expr/integer.js";
import type { StringExpr } from "../src/expr/string.js";
import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";

// Rules a program takes from JavaScript, where a runtime written in another
// language does its own language's thing unless it is held to them.
await describe("JavaScript's rules", (test) => {
    test("what finally ends with replaces what came before it", $ => {
        const ends = (body: ($: BlockBuilder<IntegerType>) => void, goesOn = true) => East.function([], IntegerType, $ => {
            body($);
            if (goesOn) $.return(3n); // what every body here must leave before
        });
        $(assert.equal(ends($ => $.try($ => { $.return(1n); }).finally($ => { $.return(2n); }))(), 2n));
        $(assert.equal(ends($ => $.try($ => { $.let(1n); }).finally($ => { $.return(2n); }))(), 2n));
        $(assert.equal(ends($ => $.try($ => { $.error("no"); }).finally($ => { $.return(2n); }))(), 2n));
        $(assert.equal(ends($ => $.try($ => { $.error("no"); }).catch($ => { $.error("nor this"); }).finally($ => { $.return(2n); }), false)(), 2n));
        $(assert.equal(ends($ => $.try($ => { $.error("no"); }).catch($ => { $.return(1n); }).finally($ => { $.return(2n); }), false)(), 2n));
        $(assert.equal(ends($ => $.try($ => { $.return(1n); }).finally($ => { $.let(2n); }))(), 1n));
        $(assert.equal(ends($ => $.try($ => {
            $.try($ => { $.return(1n); }).finally($ => { $.error("replaces the return"); });
        }).catch(($, message) => { $.return(message.length()); }))(), 19n));
        $(assert.throws(ends($ => $.try($ => { $.return(1n); }).finally($ => { $.error("raised in finally"); }))(), /raised in finally/));
        $(assert.throws(ends($ => $.try($ => { $.error("no"); }).catch($ => { $.error("kept"); }).finally($ => { $.let(2n); }), false)(), /kept/));
        // With no catch, an error ends the try and goes no further.
        $(assert.equal(ends($ => $.try($ => { $.error("no"); }).finally($ => { $.let(2n); }))(), 3n));
        // The value it replaces is let go of, and the one it gives is whole.
        const text = East.function([StringType], StringType, ($, s) => {
            $.try($ => { $.return(s.concat(" from try")); }).finally($ => { $.return(s.concat(" from finally")); });
            $.return(s);
        });
        $(assert.equal(text("a text too long to be kept in its value"), "a text too long to be kept in its value from finally"));
    });

    test("break and continue in finally leave the round", $ => {
        const rounds = $.let(0n);
        $.for(East.Array.range(0n, 5n), ($, _i, _k, label) => {
            $.try($ => { $.assign(rounds, rounds.add(1n)); }).finally($ => { $.break(label); });
        });
        $(assert.equal(rounds, 1n));
        const past = $.let(0n);
        const seen = $.let(0n);
        $.for(East.Array.range(0n, 5n), ($, _i, _k, label) => {
            $.try($ => { $.assign(seen, seen.add(1n)); $.error("dropped"); }).finally($ => { $.continue(label); });
            $.assign(past, past.add(1n));
        });
        $(assert.equal(seen, 5n));
        $(assert.equal(past, 0n));
        // The one finally ends with, whichever the body did
        const outer = $.let(0n);
        $.for(East.Array.range(0n, 3n), ($, _i, _k, first) => {
            $.for(East.Array.range(0n, 3n), ($, _j, _l, second) => {
                $.try($ => { $.break(first); }).finally($ => { $.break(second); });
            });
            $.assign(outer, outer.add(1n));
        });
        $(assert.equal(outer, 3n));
        const turns = $.let(0n);
        $.while(turns.less(10n), ($, label) => {
            $.assign(turns, turns.add(1n));
            $.try($ => { $.continue(label); }).finally($ => { $.if(turns.equals(4n), $ => { $.break(label); }); });
        });
        $(assert.equal(turns, 4n));
    });

    test("slice counts a negative position from the end", $ => {
        const values = [10n, 20n, 30n, 40n];
        const array = $.let(values, ArrayType(IntegerType));
        const least = -9223372036854775808n;
        const most = 9223372036854775807n;
        for (const from of [0n, 1n, 4n, 9n, -1n, -2n, -4n, -9n, least, most]) {
            for (const to of [0n, 2n, 4n, 9n, -1n, -3n, -4n, -9n, least, most]) {
                $(assert.equal(array.slice(from, to), values.slice(Number(from), Number(to))));
            }
        }
        $(assert.equal(East.value([], ArrayType(IntegerType)).slice(-1n, -1n), []));
    });

    test("a remainder is exact, and has its dividend's sign", $ => {
        const numbers = [0, -0, 1, -1, 0.1, 0.3, 5.5, -5.5, 10, 1e17, 1e308, 5e-324, Infinity, -Infinity, NaN];
        for (const a of numbers) {
            for (const b of numbers) {
                $(assert.equal(East.print(East.value(a, FloatType).remainder(b)), East.print(East.value(a % b, FloatType))));
            }
        }
    });

    test("a power of or to what is no number is none", $ => {
        // Whole powers: a root's last digit is each engine's own in JavaScript.
        const numbers = [0, -0, 1, -1, 2, -2, 3, -3, Infinity, -Infinity, NaN];
        for (const a of numbers) {
            for (const b of numbers) {
                if (b < 0 && Math.abs(a) === 3) continue;
                $(assert.equal(East.print(East.value(a, FloatType).pow(b)), East.print(East.value(a ** b, FloatType))));
            }
        }
    });

    test("upper and lower case are Unicode's in full", $ => {
        for (const text of [
            "stra\u00dfe", "\ufb01n \ufb03", "\u0149", "\u01f0", "\u0390 \u03b0", "\u0587", "\u1f80 \u1f88 \u1fb3 \u1fbc", "\u0130 \u0131 i I",
            "\u0391\u03a3", "\u0391\u03a3\u0391", "\u03a3", "\u0391\u03a3.", "\u0391\u03a3\u2019\u0391", "\u0391\u0301\u03a3\u0301 \u03a3\u0391", "\u039f\u0394\u039f\u03a3 \u039f\u03a3\u039f",
            "\u01c4 \u01c5 \u01c6", "\u00b5 \u00ff \u0178", "\u2126 \u212a \u212b", "\u10d0 \u1c90", "\u13a0 \uab70", "\u1e9e", "\ua64a \ua64b \u1c88",
            "\u2160 \u2170 \u24b6 \u24d0", "\u2c00 \u2c30 \ua722", "\u{10400}\u{10428}", "\uff21\uff41", "caf\u00e9 \u00c9T\u00c9", "\u0434\u041e\u043c", "\u4e2d\u6587 1!",
        ]) {
            $(assert.equal(East.value(text).upperCase(), text.toUpperCase()));
            $(assert.equal(East.value(text).lowerCase(), text.toLowerCase()));
        }
    });

    test("decodeUtf8 drops one leading byte-order mark", $ => {
        const mark = "\ufeff";
        $(assert.equal(East.value(`${mark}a`).encodeUtf8().decodeUtf8(), "a"));
        $(assert.equal(East.value(`${mark}${mark}a${mark}`).encodeUtf8().decodeUtf8(), `${mark}a${mark}`));
        $(assert.equal(East.value(mark).encodeUtf8().decodeUtf8(), ""));
        $(assert.equal(East.value("").encodeUtf8().decodeUtf8(), ""));
        $(assert.throws(East.value(new Uint8Array([0xef, 0xbb])).decodeUtf8()));
    });

    test("a byte-order mark is kept everywhere else", $ => {
        const mark = "\ufeff";
        const counts = DictType(StringType, IntegerType);
        for (const text of [`${mark}a`, mark, `${mark}${mark}a`, `a${mark}`]) {
            $(assert.equal(East.value(text).encodeUtf16().decodeUtf16(), text));
            const blob = $.let(East.Blob.encodeBeast(East.value(text), "v2"));
            $(assert.equal(blob.decodeBeast(StringType, "v2"), text));
            for (const version of [4, 5] as const) {
                const written = East.value(encodeBeast2For(StringType, { version })(text), BlobType);
                $(assert.equal(written.decodeBeast(StringType, "v2"), text));
            }
        }
        // Without it the two would be one key
        const both = new Map([["a", 1n], [`${mark}a`, 2n]]);
        $(assert.equal(East.value(encodeBeast2For(counts)(both), BlobType).decodeBeast(counts, "v2"), both));
    });

    test("a Dict or a Set read from the old format is as any other", $ => {
        const point = StructType({ x: IntegerType, y: IntegerType });
        const byPoint = DictType(point, StringType);
        const points = $.let(new Map([[{ x: 1n, y: 2n }, "a"], [{ x: 3n, y: 4n }, "b"]]), byPoint);
        const dict = $.let(East.Blob.encodeBeast(points, "v1").decodeBeast(byPoint, "v1"));
        $(assert.equal(dict.has({ x: 1n, y: 2n }), true));
        $(assert.equal(dict.get({ x: 3n, y: 4n }), "b"));
        $(assert.throws(dict.insert({ x: 3n, y: 4n }, "again"), /Dict already contains key \(x=3, y=4\)/));
        $(dict.update({ x: 1n, y: 2n }, "c"));
        $(assert.equal(dict, new Map([[{ x: 1n, y: 2n }, "c"], [{ x: 3n, y: 4n }, "b"]])));
        const days = SetType(DateTimeType);
        const both = $.let(new Set([new Date(1000), new Date(2000)]), days);
        const set = $.let(East.Blob.encodeBeast(both, "v1").decodeBeast(days, "v1"));
        $(assert.equal(set.has(new Date(2000)), true));
        $(assert.equal(set.union(both).size(), 2n));
        // What is put in after stands in its order
        const names = DictType(IntegerType, StringType);
        const some = $.let(new Map([[5n, "five"], [9n, "nine"]]), names);
        const more = $.let(East.Blob.encodeBeast(some, "v1").decodeBeast(names, "v1"));
        $(more.insert(1n, "one"));
        $(assert.equal(East.print(more), "{1:\"one\",5:\"five\",9:\"nine\"}"));
    });

    test("a replacement of a text is put in as it is", $ => {
        for (const replacement of ["$$", "$&", "$`", "$'", "$1", "$<a>", "$", ""]) {
            $(assert.equal(East.value("a-b-a").replace("a", replacement), `${replacement}-b-${replacement}`));
        }
        // Nothing is between any two characters, and an emoji is one
        $(assert.equal(East.value("a\u{1F600}b").replace("", "-"), "-a-\u{1F600}-b-"));
        $(assert.equal(East.value("").replace("", "-"), "-"));
        $(assert.equal(East.value("ab").replace("", "$&"), "$&a$&b$&"));
    });

    test("what no value can be is an error the program catches", $ => {
        const caught = (run: ($: BlockBuilder<StringType>, by: IntegerExpr) => void) => East.function([IntegerType], StringType, ($, by) => {
            $.try($ => { run($, by); }).catch(($, m) => { $.return(m); });
            $.return("not raised");
        });
        for (const make of [
            caught(($, by) => { $.let(East.Vector.zeros(by)); }),
            caught(($, by) => { $.let(East.Vector.ones(by)); }),
            caught(($, by) => { $.let(East.Vector.fill(by, 1.5)); }),
            caught(($, by) => { $.let(East.Matrix.zeros(by, 1n)); }),
            caught(($, by) => { $.let(East.Matrix.ones(1n, by)); }),
            caught(($, by) => { $.let(East.Matrix.fill(by, 1n, 1.5)); }),
        ]) {
            $(assert.equal(make(-1n), "Invalid typed array length: -1"));
            $(assert.equal(make(1n), "not raised"));
        }
        const shape = caught(($, by) => { $.let(East.Matrix.zeros(0n, by)); });
        $(assert.notEqual(shape(-1n), "not raised"));
        const reshape = caught(($, by) => { $.let(East.Vector.zeros(0n).toMatrix(0n, by)); });
        $(assert.notEqual(reshape(-1n), "not raised"));
        const repeat = caught(($, by) => { $.let(East.value("four").repeat(by)); });
        $(assert.equal(repeat(9223372036854775807n), "Invalid string length"));
        $(assert.equal(repeat(-1n), "not raised"));
        const rows = caught(($, by) => {
            $.let(East.Matrix.zeros(3n, 2n).mapRows(($, _row, i) => East.Vector.zeros(i.multiply(by).add(3n))));
        });
        $(assert.equal(rows(1n), "Jagged rows: row 0 has 3 columns but row 1 has 4"));
        $(assert.equal(rows(-1n), "Jagged rows: row 0 has 3 columns but row 1 has 2"));
        $(assert.equal(rows(0n), "not raised"));
    });

    test("a String of bytes that are not UTF-8 reads as TextDecoder reads them", $ => {
        const placeholder = "QWERTYUIOPAS";
        const texts = [
            [0x61, 0xff, 0x62], [0xc3], [0xc0, 0x80], [0xed, 0xa0, 0x80, 0x61], [0xe6, 0x9d, 0x61], [0xf0, 0x9f, 0x98, 0x61],
            [0xf4, 0x90, 0x80, 0x80], [0x80, 0xbf, 0x61], [0xc3, 0xa9, 0xe6, 0x9d, 0xb1, 0xf0, 0x9f, 0x98, 0x80],
        ];
        for (const version of [4, 5] as const) {
            for (const bytes of texts) {
                const text = Uint8Array.from([...bytes, ...new Uint8Array(placeholder.length - bytes.length).fill(0x2e)]);
                const blob = Uint8Array.from(encodeBeast2For(StringType, { version })(placeholder));
                const at = Array.from(blob.keys()).find(i => new TextDecoder().decode(blob.subarray(i, i + placeholder.length)) === placeholder)!;
                blob.set(text, at);
                const read = $.const(East.value(blob, BlobType).decodeBeast(StringType, "v2"));
                $(assert.equal(read, new TextDecoder().decode(text)));
                $(assert.equal(read.encodeUtf8(), new TextEncoder().encode(new TextDecoder().decode(text))));
            }
        }
    });

    test("an error's message is whole", $ => {
        const caught = East.function([StringType], StringType, ($, message) => {
            $.try($ => { $.error(message); }).catch(($, m) => { $.return(m); });
        });
        const through = East.function([StringType], StringType, ($, message) => {
            const raise = $.const(East.function([StringType], NullType, ($, m) => { $.error(m); }));
            $.try($ => { $.try($ => { $(raise(message)); }).catch(($, m) => { $.error(m); }).finally($ => { $.let(1n); }); }).catch(($, m) => { $.return(m); });
            $.return("not raised");
        });
        for (const message of ["a\0b", "\0", "", "\u00e9\0\u{1f600}", "plain"]) {
            $(assert.equal(caught(message), message));
            $(assert.equal(through(message), message));
        }
    });

    test("an error says the whole of the value it is about", $ => {
        const raises = (run: ($: BlockBuilder<StringType>, key: StringExpr) => void) => East.function([StringType], StringType, ($, key) => {
            $.try($ => { run($, key); }).catch(($, m) => { $.return(m); });
            $.return("not raised");
        });
        const dict = DictType(StringType, IntegerType);
        const set = SetType(StringType);
        const missing = raises(($, key) => { $($.let(new Map(), dict).get(key)); });
        const there = raises(($, key) => { const d = $.let(new Map(), dict); $(d.insert(key, 1n)); $(d.insert(key, 1n)); });
        const absent = raises(($, key) => { $($.let(new Set<string>(), set).delete(key)); });
        const twice = raises(($, key) => { const s = $.let(new Set<string>(), set); $(s.insert(key)); $(s.insert(key)); });
        for (const key of ["a\0b", "\0", "plain", "\u00e9".repeat(700)]) {
            $(assert.equal(missing(key), `Dict does not contain key "${key}"`));
            $(assert.equal(there(key), `Dict already contains key "${key}"`));
            $(assert.equal(absent(key), `Set does not contain key "${key}"`));
            $(assert.equal(twice(key), `Set already contains key "${key}"`));
        }
    });

    test("a blob that does not decode says why", $ => {
        const blob = $.const(new Uint8Array([1, 2, 3]), BlobType);
        $(assert.throws(blob.decodeBeast(IntegerType, "v1"), /^Failed to decode Beast data: .+/));
        $(assert.throws(blob.decodeBeast(IntegerType, "v2"), /^Failed to decode Beast2 data: .+/));
        $(assert.throws(blob.decodeCsv(StructType({ x: IntegerType })), /^Failed to decode CSV data: .+/));
    });
});
