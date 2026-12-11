/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { East, variant } from "@elaraai/east";
import { describeEast, Assert, NodePlatform } from "@elaraai/east-node-std";
import { Compression } from "@elaraai/east-node-io";
import { strToU8, zipSync } from "fflate";
import * as ex from "./zip.examples.js";

// Archives written by another tool, whose entry names are kept as given:
// `zip_compress` itself stores every name as a relative path.
const archive = (...names: string[]): Uint8Array =>
    zipSync(Object.fromEntries(names.map((name) => [name, strToU8(`contents of ${name}`)])));

// A stored entry whose bytes are changed after its CRC-32 was taken.
const corrupted = (): Uint8Array => {
    const zip = zipSync({ "data.txt": [strToU8("hello world"), { level: 0 }] });
    const at = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength).indexOf("hello world");
    zip[at] = zip[at]! ^ 1;
    return zip;
};

// An entry the central directory marks as encrypted.
const encrypted = (): Uint8Array => {
    const zip = zipSync({ "secret.txt": strToU8("hello") });
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    for (let at = 0; at + 4 <= zip.length; at++) {
        if (view.getUint32(at, true) === 0x02014b50) view.setUint16(at + 8, view.getUint16(at + 8, true) | 1, true);
    }
    return zip;
};

await describeEast("ZIP Platform Functions", (test) => {
    Assert.examples(test, { zipCompress: ex.zipCompress, zipDecompress: ex.zipDecompress });

    test("creates and extracts a ZIP archive with single file", $ => {
        const fileContent = "Hello from file1.txt";
        const entries = $.let([
            {
                name: "file1.txt",
                data: East.value(fileContent).encodeUtf8(),
            },
        ]);

        const options = $.let({
            level: variant('some', 6n),
        });

        // Create ZIP
        const zipBlob = $.let(Compression.Zip.compress(entries, options));

        // Extract ZIP
        const files = $.let(Compression.Zip.decompress(zipBlob));

        // Verify file was extracted
        $(Assert.equal(files.size(), 1n));

        const extractedData = $.let(files.get("file1.txt"));
        const extractedText = $.let(extractedData.decodeUtf8());
        $(Assert.equal(extractedText, fileContent));
    });

    test("creates and extracts a ZIP archive with multiple files", $ => {
        const entries = $.let([
            {
                name: "file1.txt",
                data: East.value("Content of file 1").encodeUtf8(),
            },
            {
                name: "file2.txt",
                data: East.value("Content of file 2").encodeUtf8(),
            },
            {
                name: "file3.txt",
                data: East.value("Content of file 3").encodeUtf8(),
            },
        ]);

        const options = $.let({
            level: variant('some', 9n),
        });

        const zipBlob = $.let(Compression.Zip.compress(entries, options));
        const files = $.let(Compression.Zip.decompress(zipBlob));

        $(Assert.equal(files.size(), 3n));

        const file1 = $.let(files.get("file1.txt").decodeUtf8());
        const file2 = $.let(files.get("file2.txt").decodeUtf8());
        const file3 = $.let(files.get("file3.txt").decodeUtf8());

        $(Assert.equal(file1, "Content of file 1"));
        $(Assert.equal(file2, "Content of file 2"));
        $(Assert.equal(file3, "Content of file 3"));
    });

    test("handles files with directory paths", $ => {
        const entries = $.let([
            {
                name: "dir1/file1.txt",
                data: East.value("File in dir1").encodeUtf8(),
            },
            {
                name: "dir2/subdir/file2.txt",
                data: East.value("File in dir2/subdir").encodeUtf8(),
            },
        ]);

        const options = $.let({
            level: variant('none', null),
        });

        const zipBlob = $.let(Compression.Zip.compress(entries, options));
        const files = $.let(Compression.Zip.decompress(zipBlob));

        $(Assert.equal(files.size(), 2n));

        const file1 = $.let(files.get("dir1/file1.txt").decodeUtf8());
        const file2 = $.let(files.get("dir2/subdir/file2.txt").decodeUtf8());

        $(Assert.equal(file1, "File in dir1"));
        $(Assert.equal(file2, "File in dir2/subdir"));
    });

    test("handles empty file", $ => {
        const entries = $.let([
            {
                name: "empty.txt",
                data: East.value("").encodeUtf8(),
            },
        ]);

        const options = $.let({
            level: variant('some', 6n),
        });

        const zipBlob = $.let(Compression.Zip.compress(entries, options));
        const files = $.let(Compression.Zip.decompress(zipBlob));

        $(Assert.equal(files.size(), 1n));

        const extractedText = $.let(files.get("empty.txt").decodeUtf8());
        $(Assert.equal(extractedText, ""));
    });

    test("extracts an entry whose .. steps stay inside the archive", $ => {
        const files = $.let(Compression.Zip.decompress(archive("dir/../inside.txt")));

        $(Assert.equal(files.get("dir/../inside.txt").decodeUtf8(), "contents of dir/../inside.txt"));
    });

    test("refuses an archive with an entry that climbs out with ..", $ => {
        $(Assert.throws(Compression.Zip.decompress(archive("ok.txt", "../evil.txt")), /ZIP entry "\.\.\/evil\.txt" is outside the archive: its name climbs out with \.\./));
        $(Assert.throws(Compression.Zip.decompress(archive("dir/../../evil.txt")), /ZIP entry "dir\/\.\.\/\.\.\/evil\.txt" is outside the archive: its name climbs out with \.\./));
        $(Assert.throws(Compression.Zip.decompress(archive("..\\evil.txt")), /ZIP entry "\.\.\\evil\.txt" is outside the archive: its name climbs out with \.\./));
    });

    test("refuses an archive with an entry whose name is absolute", $ => {
        $(Assert.throws(Compression.Zip.decompress(archive("/etc/evil.txt")), /ZIP entry "\/etc\/evil\.txt" is outside the archive: its name is absolute/));
        $(Assert.throws(Compression.Zip.decompress(archive("\\evil.txt")), /ZIP entry "\\evil\.txt" is outside the archive: its name is absolute/));
        $(Assert.throws(Compression.Zip.decompress(archive("C:\\evil.txt")), /ZIP entry "C:\\evil\.txt" is outside the archive: its name is absolute/));
    });

    test("refuses an archive whose entry does not match its CRC-32", $ => {
        $(Assert.throws(Compression.Zip.decompress(corrupted()), /ZIP entry "data\.txt" is corrupted: its CRC-32 does not match/));
    });

    test("refuses an archive with an encrypted entry", $ => {
        $(Assert.throws(Compression.Zip.decompress(encrypted()), /ZIP entry "secret\.txt" is encrypted/));
    });
}, { platformFns: [...Compression.Zip.Implementation, ...NodePlatform] });
