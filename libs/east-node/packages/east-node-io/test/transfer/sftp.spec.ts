/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * SFTP platform function tests
 *
 * These tests use describeEast following east-node conventions.
 * Tests compile East functions and run them to validate platform function behavior.
 *
 * Note: These tests require SFTP server running on localhost:2222.
 * Run `npm run dev:services` to start Docker containers.
 *
 * The SFTP service makes new host keys each time it starts (one of each of
 * several types), so the suite reads them from the server before it is built,
 * as `ssh-keyscan` would: the tests and examples connect with the fingerprint
 * of the one a connect asks for first, and a test with each of the others,
 * here and, exported, on Python. `sftp-host-key.spec.ts` covers the
 * known_hosts check against a server of its own.
 */
import { createHash } from "node:crypto";
import SftpClient from "ssh2-sftp-client";
import { ArrayType, East, none, some, type ExampleDef, type ValueTypeOf } from "@elaraai/east";
import { Console, describeEast, NodePlatform, Assert } from "@elaraai/east-node-std";
import { Transfer, sftp_close_all } from "@elaraai/east-node-io";
import * as ex from "./sftp.examples.js";

/** The host key types the connector asks for, in its order, and the algorithms it asks for each by. */
const HOST_KEY_TYPES: Record<string, NonNullable<NonNullable<SftpClient.ConnectOptions["algorithms"]>["serverHostKey"]>> = {
    "ssh-ed25519": ["ssh-ed25519"],
    "ecdsa-sha2-nistp256": ["ecdsa-sha2-nistp256"],
    "ecdsa-sha2-nistp384": ["ecdsa-sha2-nistp384"],
    "ecdsa-sha2-nistp521": ["ecdsa-sha2-nistp521"],
    "ssh-rsa": ["rsa-sha2-512", "rsa-sha2-256"],
};

/** A host key the server holds: its type, and its fingerprint as `ssh-keygen -l` prints it. */
interface ServerHostKey {
    type: string;
    fingerprint: string;
}

/** The host keys the server at `host`:`port` holds, asked for a type at a time in the connector's order. */
async function serverHostKeys(host: string, port: number): Promise<ServerHostKey[]> {
    const keys: ServerHostKey[] = [];
    for (const [type, algorithms] of Object.entries(HOST_KEY_TYPES)) {
        const seen: { key?: Buffer } = {};
        const client = new SftpClient();
        try {
            await client.connect({ host, port, username: "testuser", retries: 0, algorithms: { serverHostKey: algorithms }, hostVerifier: (key: Buffer) => { seen.key = key; return false; } });
        } catch {
            // refused by the verifier above, once it has seen the key, or
            // the server holds no key of this type
        }
        if (seen.key !== undefined) keys.push({ type, fingerprint: `SHA256:${createHash("sha256").update(seen.key).digest("base64").replace(/=+$/, "")}` });
    }
    if (keys.length === 0) throw new Error(`the SFTP server at ${host}:${port} presented no host key: is it running?`);
    return keys;
}

const SFTP_HOST_KEYS = await serverHostKeys("localhost", 2222);

/** The fingerprint of the server's key a connect asks for first. */
const SFTP_HOST_KEY = SFTP_HOST_KEYS[0]!.fingerprint;

/** Another host key's fingerprint: SHA-256 of nothing. */
const OTHER_HOST_KEY = "SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU";

/** The server's host keys as a refusal names them, each one's type and fingerprint, in the connector's order. */
const SFTP_HOST_KEYS_NAMED = ((named: string[]) => named.length === 1
    ? `host key ${named[0]}`
    : `host keys ${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`)(SFTP_HOST_KEYS.map((key) => `${key.type} ${key.fingerprint}`));

/** Text to match as itself in a pattern. */
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// SFTP test configuration
const TEST_CONFIG: ValueTypeOf<typeof Transfer.SFTP.Types.Config> = {
    host: "localhost",
    port: 2222n,
    username: "testuser",
    password: some("testpass"),
    privateKey: none,
    hostKey: some(SFTP_HOST_KEY),
};

/** The test configuration with the fingerprint of each of the server's host keys. */
const EACH_HOST_KEY_CONFIG: ValueTypeOf<typeof Transfer.SFTP.Types.Config>[] = SFTP_HOST_KEYS.map((key) => ({ ...TEST_CONFIG, hostKey: some(key.fingerprint) }));

/** An example, run with the host key the server presents. */
const withServerKey = (example: ExampleDef): ExampleDef => ({ ...example, inputs: [some(SFTP_HOST_KEY)] });

await describeEast("SFTP platform functions", (test) => {
    Assert.examples(test, {
        sftpConnect: withServerKey(ex.sftpConnect),
        sftpClose: withServerKey(ex.sftpClose),
        sftpPut: withServerKey(ex.sftpPut),
        sftpGet: withServerKey(ex.sftpGet),
        sftpDelete: withServerKey(ex.sftpDelete),
        sftpList: withServerKey(ex.sftpList),
    });

    test("connect and close SFTP connection", $ => {
        $(Console.log("connect and close SFTP connection"));

        const config = $.let(TEST_CONFIG, Transfer.SFTP.Types.Config);
        const handle = $.let(Transfer.SFTP.connect(config));

        // Handle should be non-empty string
        $(Assert.greater(handle.length(), East.value(0n)));

        // Close connection
        $(Transfer.SFTP.close(handle));
    });

    test("connect takes the fingerprint of any of the server's host keys", $ => {
        const configs = $.let(EACH_HOST_KEY_CONFIG, ArrayType(Transfer.SFTP.Types.Config));
        $.for(configs, ($, config) => {
            const handle = $.let(Transfer.SFTP.connect(config));
            $(Transfer.SFTP.close(handle));
        });
    });

    test("connect refuses a hostKey that is none of the server's host keys, naming every key it presented", $ => {
        const config = $.let({ ...TEST_CONFIG, hostKey: some(OTHER_HOST_KEY) }, Transfer.SFTP.Types.Config);
        $(Assert.throws(
            Transfer.SFTP.connect(config),
            new RegExp(`localhost:2222 presented ${literally(SFTP_HOST_KEYS_NAMED)}, not the hostKey ${literally(OTHER_HOST_KEY)}`),
        ));
    });

    test("connect refuses a hostKey that is not a SHA256 fingerprint", $ => {
        const config = $.let({ ...TEST_CONFIG, hostKey: some("MD5:not-a-fingerprint") }, Transfer.SFTP.Types.Config);
        $(Assert.throws(
            Transfer.SFTP.connect(config),
            /hostKey must be a host key fingerprint as ssh-keygen -l prints it, SHA256: and 43 base64 characters, not MD5:not-a-fingerprint/,
        ));
    });

    test("connect with hostKey none refuses a server known_hosts does not list, saying how to set hostKey", $ => {
        const config = $.let({ ...TEST_CONFIG, hostKey: none }, Transfer.SFTP.Types.Config);
        $(Assert.throws(
            Transfer.SFTP.connect(config),
            new RegExp(`localhost:2222 presented host key ${literally(SFTP_HOST_KEY)}, which .* does not list .*; to connect, list it there or set hostKey to the server's host key fingerprint`),
        ));
    });

    test("put uploads file successfully", $ => {
        $(Console.log("put uploads file successfully"));

        const config = $.let(TEST_CONFIG, Transfer.SFTP.Types.Config);
        const testData = $.let(new Uint8Array([1, 2, 3, 4, 5]));

        const conn = $.let(Transfer.SFTP.connect(config));
        $(Transfer.SFTP.put(conn, "/upload/test-upload.bin", testData));
        $(Transfer.SFTP.close(conn));
    });

    test("get downloads uploaded file", $ => {
        $(Console.log("get downloads uploaded file"));

        const config = $.let(TEST_CONFIG, Transfer.SFTP.Types.Config);
        const testData = $.let(new Uint8Array([10, 20, 30, 40, 50]));

        const conn = $.let(Transfer.SFTP.connect(config));

        // Upload file first
        $(Transfer.SFTP.put(conn, "/upload/test-download.bin", testData));

        // Download it back
        const downloaded = $.let(Transfer.SFTP.get(conn, "/upload/test-download.bin"));

        // Verify data matches
        $(Assert.equal(downloaded, testData));

        $(Transfer.SFTP.close(conn));
    });

    test("delete removes uploaded file", $ => {
        $(Console.log("delete removes uploaded file"));

        const config = $.let(TEST_CONFIG, Transfer.SFTP.Types.Config);
        const testData = $.let(new Uint8Array([100, 101, 102]));

        const conn = $.let(Transfer.SFTP.connect(config));

        // Upload file first
        $(Transfer.SFTP.put(conn, "/upload/test-delete.bin", testData));

        // Delete it
        $(Transfer.SFTP.delete(conn, "/upload/test-delete.bin"));

        $(Transfer.SFTP.close(conn));
    });

    test("list returns uploaded files", $ => {
        $(Console.log("list returns uploaded files"));

        const config = $.let(TEST_CONFIG, Transfer.SFTP.Types.Config);
        const testData = $.let(new Uint8Array([1, 2, 3]));

        const conn = $.let(Transfer.SFTP.connect(config));

        // Upload test files
        $(Transfer.SFTP.put(conn, "/upload/list-test-1.bin", testData));
        $(Transfer.SFTP.put(conn, "/upload/list-test-2.bin", testData));

        // List files in upload directory
        const files = $.let(Transfer.SFTP.list(conn, "/upload"));

        // Should have at least 2 files
        $(Assert.greaterEqual(files.size(), East.value(2n)));

        // Clean up
        $(Transfer.SFTP.delete(conn, "/upload/list-test-1.bin"));
        $(Transfer.SFTP.delete(conn, "/upload/list-test-2.bin"));

        $(Transfer.SFTP.close(conn));
    });

    test("put and get work with text data", $ => {
        $(Console.log("put and get work with text data"));

        const config = $.let(TEST_CONFIG, Transfer.SFTP.Types.Config);
        const textContent = $.let("Hello, SFTP World!");

        const conn = $.let(Transfer.SFTP.connect(config));

        // Encode text to blob
        const blob = $.let(textContent.encodeUtf8());

        // Upload text as blob
        $(Transfer.SFTP.put(conn, "/upload/test-text.txt", blob));

        // Download blob
        const downloaded = $.let(Transfer.SFTP.get(conn, "/upload/test-text.txt"));

        // Decode back to text
        const decodedText = $.let(downloaded.decodeUtf8());

        // Verify text matches
        $(Assert.equal(decodedText, textContent));

        // Clean up
        $(Transfer.SFTP.delete(conn, "/upload/test-text.txt"));

        $(Transfer.SFTP.close(conn));
    });

    test("list returns file metadata", $ => {
        $(Console.log("list returns file metadata"));

        const config = $.let(TEST_CONFIG, Transfer.SFTP.Types.Config);
        const testData = $.let(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])); // 10 bytes

        const conn = $.let(Transfer.SFTP.connect(config));

        // Upload a file
        $(Transfer.SFTP.put(conn, "/upload/metadata-test.bin", testData));

        // List to get metadata
        const files = $.let(Transfer.SFTP.list(conn, "/upload"));

        // Find our file in the list
        const foundFile = $.let(files.findFirst("metadata-test.bin", ($, v) => v.name));


        // Verify file was found (option should be Some)
        $.match(foundFile, {
            some: ($, idx) => {
                const file = $.let(files.get(idx));

                // Verify size is 10 bytes
                $(Assert.equal(file.size, East.value(10n)));

                // Verify name matches
                $(Assert.equal(file.name, East.value("metadata-test.bin")));

                // Verify it's a file (not a directory)
                $(Assert.equal(file.isDirectory, East.value(false)));
            },
            none: ($) => $(Assert.fail("Expected to find file in listing")),
        });

        // Clean up
        $(Transfer.SFTP.delete(conn, "/upload/metadata-test.bin"));

        $(Transfer.SFTP.close(conn));
    });

    test("put overwrites existing files", $ => {
        $(Console.log("put overwrites existing files"));

        const config = $.let(TEST_CONFIG, Transfer.SFTP.Types.Config);
        const data1 = $.let(new Uint8Array([1, 2, 3]));
        const data2 = $.let(new Uint8Array([4, 5, 6, 7, 8]));

        const conn = $.let(Transfer.SFTP.connect(config));

        // Upload first version
        $(Transfer.SFTP.put(conn, "/upload/overwrite-test.bin", data1));

        // Upload second version (overwrite)
        $(Transfer.SFTP.put(conn, "/upload/overwrite-test.bin", data2));

        // Download and verify it's the second version
        const downloaded = $.let(Transfer.SFTP.get(conn, "/upload/overwrite-test.bin"));
        $(Assert.equal(downloaded, data2));

        // Clean up
        $(Transfer.SFTP.delete(conn, "/upload/overwrite-test.bin"));

        $(Transfer.SFTP.close(conn));
    });
}, {
    platformFns: [ ...Transfer.SFTP.Implementation, ...NodePlatform],
    afterEach: $ => {
        // Close all connections after each test (even on failure)
        $(sftp_close_all());
    }
});
