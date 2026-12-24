/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { ArrayType, East, StringType, StructType } from "@elaraai/east";
import { describeEast, Assert, Path, NodePlatform } from "@elaraai/east-node-std";
import * as ex from "./path.examples.js";

describeEast("Path platform functions", (test) => {
    Assert.examples(test, { pathJoin: ex.pathJoin, pathDirname: ex.pathDirname, pathBasename: ex.pathBasename, pathExtname: ex.pathExtname, pathResolve: ex.pathResolve });

    test("join combines path segments", $ => {
        const segments = $.let(["foo", "bar", "baz.txt"]);
        const result = $.let(Path.join(segments));

        $(Assert.equal(result.contains("/"), true));
    });

    test("dirname returns directory portion", $ => {
        const path = $.let(East.value("/foo/bar/file.txt"));
        const result = $.let(Path.dirname(path));

        $(Assert.equal(result, "/foo/bar"));
    });

    test("basename returns file name", $ => {
        const path = $.let(East.value("/foo/bar/file.txt"));
        const result = $.let(Path.basename(path));

        $(Assert.equal(result, "file.txt"));
    });

    test("extname returns file extension", $ => {
        const path = $.let(East.value("file.txt"));
        const result = $.let(Path.extname(path));

        $(Assert.equal(result, ".txt"));
    });

    test("resolve returns absolute path", $ => {
        const path = $.let(East.value("test.txt"));
        const result = $.let(Path.resolve(path));
        const len = $.let(result.length());

        // Absolute paths are longer than relative
        $(Assert.greater(len, 8n));
    });

    // What node:path/posix answers, which every runtime's std package is held to
    test("join resolves its segments as posix paths", $ => {
        const cases = $.const([
            { segments: [], joined: "." },
            { segments: ["a", "b"], joined: "a/b" },
            { segments: ["", "etc"], joined: "etc" },
            { segments: ["a", "", "b"], joined: "a/b" },
            { segments: ["a/", "b"], joined: "a/b" },
            { segments: ["a", "/b"], joined: "a/b" },
            { segments: ["a", "..", "b"], joined: "b" },
            { segments: [".", "a"], joined: "a" },
            { segments: ["a", ".", "b"], joined: "a/b" },
            { segments: ["..", "a"], joined: "../a" },
            { segments: ["", ""], joined: "." },
            { segments: ["/"], joined: "/" },
            { segments: ["/", "a"], joined: "/a" },
            { segments: ["a", "../../b"], joined: "../b" },
            { segments: ["a//b"], joined: "a/b" },
            { segments: ["/a", "../../b"], joined: "/b" },
            { segments: ["a", ".."], joined: "." },
            { segments: ["a/", "."], joined: "a" },
            { segments: ["a", "b/"], joined: "a/b/" },
        ], ArrayType(StructType({ segments: ArrayType(StringType), joined: StringType })));
        $.for(cases, ($, c) => {
            $(Assert.equal(Path.join(c.segments), c.joined));
        });
    });

    test("dirname, basename and extname take a path apart as a posix one", $ => {
        const cases = $.const([
            { path: "", dir: ".", base: "", ext: "" },
            { path: ".", dir: ".", base: ".", ext: "" },
            { path: "/", dir: "/", base: "", ext: "" },
            { path: "//", dir: "/", base: "", ext: "" },
            { path: "a", dir: ".", base: "a", ext: "" },
            { path: "a/b", dir: "a", base: "b", ext: "" },
            { path: "/a/b/", dir: "/a", base: "b", ext: "" },
            { path: "a/b//", dir: "a", base: "b", ext: "" },
            { path: "file.txt", dir: ".", base: "file.txt", ext: ".txt" },
            { path: "/file", dir: "/", base: "file", ext: "" },
            { path: "//file", dir: "//", base: "file", ext: "" },
            { path: "a.tar.gz", dir: ".", base: "a.tar.gz", ext: ".gz" },
            { path: ".bashrc", dir: ".", base: ".bashrc", ext: "" },
            { path: "a.", dir: ".", base: "a.", ext: "." },
            { path: "..", dir: ".", base: "..", ext: "" },
            { path: "a/..", dir: "a", base: "..", ext: "" },
            { path: "dir.d/file", dir: "dir.d", base: "file", ext: "" },
            { path: "a/b.c/", dir: "a", base: "b.c", ext: ".c" },
            { path: "...", dir: ".", base: "...", ext: "." },
            { path: "x/.y.z", dir: "x", base: ".y.z", ext: ".z" },
            { path: "//a//b", dir: "//a/", base: "b", ext: "" },
            { path: "./a", dir: ".", base: "a", ext: "" },
            { path: "../a", dir: "..", base: "a", ext: "" },
            { path: "é/ü.x", dir: "é", base: "ü.x", ext: ".x" },
            { path: "a.\\b/c", dir: "a.\\b", base: "c", ext: "" },
        ], ArrayType(StructType({ path: StringType, dir: StringType, base: StringType, ext: StringType })));
        $.for(cases, ($, c) => {
            $(Assert.equal(Path.dirname(c.path), c.dir));
            $(Assert.equal(Path.basename(c.path), c.base));
            $(Assert.equal(Path.extname(c.path), c.ext));
        });
    });

    test("resolve takes out dot segments and the slash at the end", $ => {
        const b = $.let(Path.resolve("b"));
        $(Assert.equal(Path.resolve("a/../b"), b));
        $(Assert.equal(Path.resolve("./b/"), b));
        $(Assert.equal(Path.resolve(b), b));
        $(Assert.equal(Path.resolve(""), Path.resolve(".")));
    });
}, { platformFns: NodePlatform });
