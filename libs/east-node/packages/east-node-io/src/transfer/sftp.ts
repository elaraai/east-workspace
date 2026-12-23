/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * SFTP platform functions for East Node IO.
 *
 * Provides SFTP (SSH File Transfer Protocol) operations for East programs,
 * including upload, download, list, and delete operations.
 *
 * @packageDocumentation
 */

import { East, BlobType, ArrayType, NullType } from "@elaraai/east";
import type { ValueTypeOf } from "@elaraai/east";
import type { PlatformFunction } from "@elaraai/east/internal";
import { EastError, thrownMessage } from "@elaraai/east/internal";
import { createHash, createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import SftpClient from "ssh2-sftp-client";
import type { FileInfo as SftpFileInfo } from "ssh2-sftp-client";
import { createHandle, getConnection, closeHandle, closeAllHandles } from '../connection/index.js';
import { SftpConfigType, ConnectionHandleType, StringType, FileInfoType } from "./types.js";

/** A host key algorithm ssh2 negotiates. */
type ServerHostKeyAlgorithm = Extract<NonNullable<NonNullable<SftpClient.ConnectOptions["algorithms"]>["serverHostKey"]>, unknown[]>[number];

/** A host key fingerprint as `ssh-keygen -l` prints it: `SHA256:` and 43 base64 characters. */
const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;

/**
 * The host key types a connect asks a server for, in the order it asks for
 * them, and the algorithms it asks for each by: OpenSSH's client order —
 * Ed25519, then ECDSA, then RSA signed with SHA-2 — which east-py-io asks in
 * too, so that a server presents the same key to both.
 */
const HOST_KEY_TYPES: readonly (readonly [type: string, algorithms: readonly ServerHostKeyAlgorithm[]])[] = [
    ["ssh-ed25519", ["ssh-ed25519"]],
    ["ecdsa-sha2-nistp256", ["ecdsa-sha2-nistp256"]],
    ["ecdsa-sha2-nistp384", ["ecdsa-sha2-nistp384"]],
    ["ecdsa-sha2-nistp521", ["ecdsa-sha2-nistp521"]],
    ["ssh-rsa", ["rsa-sha2-512", "rsa-sha2-256"]],
];

/** Every host key type a connect asks for, in the order it asks. */
const ALL_HOST_KEY_TYPES: readonly string[] = HOST_KEY_TYPES.map(([type]) => type);

/** The algorithms that ask for a host key of one of `types`, in the order of HOST_KEY_TYPES. */
function algorithmsFor(types: readonly string[]): ServerHostKeyAlgorithm[] {
    return HOST_KEY_TYPES.filter(([type]) => types.includes(type)).flatMap(([, algorithms]) => algorithms);
}

/**
 * ssh2's failure when the server holds no host key of the types asked for:
 * it is found in the key exchange, before the server presents a key.
 */
const NO_HOST_KEY_ASKED_FOR = "Handshake failed: no matching host key format";

/**
 * OpenSSH's fingerprint of a host key: `SHA256:` and the unpadded base64 of
 * the SHA-256 of its wire form.
 */
function fingerprintOf(key: Buffer): string {
    return `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
}

/** A host key's type: the first string of its wire form. */
function keyTypeOf(key: Buffer): string {
    return key.length < 4 ? "" : key.subarray(4, 4 + key.readUInt32BE(0)).toString("latin1");
}

/**
 * The host keys a server presented, as a refusal names them: each one's type
 * and fingerprint, in the order presented (`host key ssh-ed25519 SHA256:…`,
 * `host keys ssh-ed25519 SHA256:… and ssh-rsa SHA256:…`).
 */
function presentedHostKeys(keys: readonly Buffer[]): string {
    const named = keys.map((key) => `${keyTypeOf(key)} ${fingerprintOf(key)}`);
    return named.length === 1
        ? `host key ${named[0]}`
        : `host keys ${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
}

/** Whether an OpenSSH host pattern (`*` any run, `?` one character, any case) matches `name`. */
function patternMatches(pattern: string, name: string): boolean {
    const source = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp(`^${source}$`, "i").test(name);
}

/**
 * Whether a known_hosts host field names `name`: a hashed name
 * (`|1|salt|hash`), or patterns separated by commas, of which one matches and
 * no negated one (`!pattern`) does.
 */
function hostFieldMatches(field: string, name: string): boolean {
    if (field.startsWith("|1|")) {
        const [, , salt, hash] = field.split("|");
        if (salt === undefined || hash === undefined) return false;
        return createHmac("sha1", Buffer.from(salt, "base64")).update(name).digest().equals(Buffer.from(hash, "base64"));
    }
    let matched = false;
    for (const pattern of field.split(",")) {
        if (pattern.startsWith("!")) {
            if (patternMatches(pattern.slice(1), name)) return false;
        } else if (patternMatches(pattern, name)) {
            matched = true;
        }
    }
    return matched;
}

/**
 * How long a failed connect waits before connecting again: ssh2-sftp-client's
 * own wait (`retry_minTimeout`), which connected again this once by itself.
 */
const RECONNECT_DELAY_MS = 25_000;

/** The failures no second attempt changes: the host is not found, refuses the connection, or the port is bad. */
const FINAL_CODES: readonly unknown[] = ["ENOTFOUND", "ECONNREFUSED", "ERR_SOCKET_BAD_PORT"];

/** The `code` a failure carries, as Node's own do; undefined for one with none. */
function codeOf(err: unknown): unknown {
    return typeof err === "object" && err !== null && "code" in err ? err.code : undefined;
}

/**
 * Whether ssh2-sftp-client would have connected again after this failure, by
 * its own rule: not when the host is not found, refuses the connection or the
 * port is bad, the login is refused, or the private key cannot be read. A
 * refused host key is not asked about: it is final.
 */
function reconnects(err: unknown): boolean {
    const message = thrownMessage(err);
    return !FINAL_CODES.includes(codeOf(err))
        && !message.endsWith("All configured authentication methods failed")
        && !message.startsWith("connect: Cannot parse privateKey");
}

/** A connect refused because of the server's host key, which no second attempt changes. */
class HostKeyRefused extends Error { }

/**
 * What one connect came to: connected; refused the host key the server
 * presented; or found, in the key exchange, that the server holds no host key
 * of the types asked for, with ssh2's failure.
 */
type Attempt = { client: SftpClient } | { refused: Buffer } | { noHostKey: Error };

/**
 * The host keys the user's known_hosts lists for `name`, and those it marks
 * `@revoked`. Certificate authorities (`@cert-authority`) are not read: a key
 * must be listed itself. A missing file lists none.
 */
async function knownHostKeys(path: string, name: string): Promise<{ trusted: Buffer[]; revoked: Buffer[] }> {
    const trusted: Buffer[] = [];
    const revoked: Buffer[] = [];
    let text: string;
    try {
        text = await readFile(path, "utf8");
    } catch (err) {
        if (codeOf(err) === "ENOENT") return { trusted, revoked };
        throw err;
    }
    for (const line of text.split("\n")) {
        const fields = line.trim().split(/\s+/);
        if (fields[0] === undefined || fields[0] === "" || fields[0].startsWith("#")) continue;
        const marker = fields[0].startsWith("@") ? fields.shift() : undefined;
        const [hosts, , key] = fields;
        if (hosts === undefined || key === undefined || (marker !== undefined && marker !== "@revoked")) continue;
        if (hostFieldMatches(hosts, name)) (marker === "@revoked" ? revoked : trusted).push(Buffer.from(key, "base64"));
    }
    return { trusted, revoked };
}

/**
 * Connects to an SFTP server.
 *
 * Creates a connection to an SFTP server and returns an opaque handle
 * for use in file transfer operations.
 *
 * This is a platform function for the East language, enabling SFTP file transfer
 * operations in East programs running on Node.js.
 *
 * @param config - SFTP connection configuration
 * @returns Connection handle (opaque string)
 *
 * @throws {EastError} When connection fails due to:
 * - Invalid hostname or port (location: "sftp_connect")
 * - A host key other than `hostKey`, or one `~/.ssh/known_hosts` does not list for the server (location: "sftp_connect")
 * - Authentication failure (location: "sftp_connect")
 * - Network errors (location: "sftp_connect")
 * - SSH key errors (location: "sftp_connect")
 *
 * @example
 * ```ts
 * import { East, StringType, BlobType } from "@elaraai/east";
 * import { Transfer } from "@elaraai/east-node-io";
 *
 * const uploadToSftp = East.function([StringType, BlobType], NullType, ($, filename, data) => {
 *     const config = $.let({
 *         host: "sftp.example.com",
 *         port: 22n,
 *         username: "user",
 *         password: East.some("password"),
 *         privateKey: East.none(),
 *         // The server's host key fingerprint, as `ssh-keygen -lf` prints it
 *         hostKey: East.some("SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU"),
 *     });
 *
 *     const conn = $.let(Transfer.SFTP.connect(config));
 *     $(Transfer.SFTP.put(conn, filename, data));
 *     $(Transfer.SFTP.close(conn));
 * });
 *
 * const compiled = East.compileAsync(uploadToSftp.toIR(), Transfer.SFTP.Implementation);
 * await compiled("file.txt", fileData);
 * ```
 *
 * @remarks
 * - Supports password and private key authentication
 * - Asks the server for a host key of these types, in this order: Ed25519,
 *   ECDSA (P-256, P-384, P-521), RSA signed with SHA-256 or SHA-512 — as
 *   OpenSSH's client and east-py-io do
 * - Checks the server's host key before authenticating, and authenticates on
 *   no connection whose key has not passed: with `hostKey:
 *   some(fingerprint)` the key must have that fingerprint (OpenSSH's
 *   `SHA256:<base64>`), which may be the fingerprint of any of the server's
 *   host keys: a key presented that is not is followed by a connect asking
 *   only for the types after it, until the server presents the `hostKey` or
 *   has none left, and the connect is then refused with an error naming
 *   every key it presented, type and fingerprint. With `none` the key must be
 *   listed for the host and port (`[host]:port` off port 22) in
 *   `~/.ssh/known_hosts`, plainly, hashed or by a pattern, and not marked
 *   `@revoked`; the connect asks only for the types listed there (all of
 *   them, when none is) and a key that is not listed is refused with an error
 *   naming its fingerprint.
 * - A connect that fails is tried once more, 25 seconds later, unless the host
 *   key was refused, `hostKey` is malformed, the host is not found or refuses
 *   the connection, or the login or private key is refused
 * - Connection is maintained until explicitly closed
 * - All operations are asynchronous (use East.compileAsync)
 */
export const sftp_connect = East.asyncPlatform("sftp_connect", [SftpConfigType], ConnectionHandleType);

/**
 * Uploads a file to an SFTP server.
 *
 * Uploads binary data to the SFTP server at the specified remote path.
 * Overwrites existing files with the same path.
 *
 * This is a platform function for the East language, enabling SFTP file transfer
 * operations in East programs running on Node.js.
 *
 * @param handle - Connection handle from sftp_connect()
 * @param remotePath - Remote file path on the SFTP server
 * @param data - Binary data to upload
 * @returns Null on success
 *
 * @throws {EastError} When upload fails due to:
 * - Invalid connection handle (location: "sftp_put")
 * - Permission denied (location: "sftp_put")
 * - Invalid remote path (location: "sftp_put")
 * - Network errors (location: "sftp_put")
 *
 * @example
 * ```ts
 * import { East, StringType, BlobType, NullType, variant } from "@elaraai/east";
 * import { Transfer } from "@elaraai/east-node-io";
 *
 * const uploadFile = East.function([StringType, BlobType], NullType, ($, filename, data) => {
 *     const config = $.let({
 *         host: "sftp.example.com",
 *         port: 22n,
 *         username: "user",
 *         password: variant('some', "password"),
 *         privateKey: variant('none', null),
 *         hostKey: variant('none', null),  // the server's key, listed in ~/.ssh/known_hosts
 *     });
 *     const conn = $.let(Transfer.SFTP.connect(config));
 *     $(Transfer.SFTP.put(conn, `/uploads/${filename}`, data));
 *     $(Transfer.SFTP.close(conn));
 *     return $.return(null);
 * });
 *
 * const compiled = East.compileAsync(uploadFile.toIR(), Transfer.SFTP.Implementation);
 * await compiled("file.txt", fileData);
 * ```
 *
 * @remarks
 * - Creates parent directories if they don't exist
 * - Overwrites existing files
 * - Binary mode transfer
 */
export const sftp_put = East.asyncPlatform("sftp_put", [ConnectionHandleType, StringType, BlobType], NullType);

/**
 * Downloads a file from an SFTP server.
 *
 * Retrieves binary data from the SFTP server at the specified remote path.
 * Returns the file data as a Blob (Uint8Array).
 *
 * This is a platform function for the East language, enabling SFTP file transfer
 * operations in East programs running on Node.js.
 *
 * @param handle - Connection handle from sftp_connect()
 * @param remotePath - Remote file path on the SFTP server
 * @returns Binary data as Blob
 *
 * @throws {EastError} When download fails due to:
 * - Invalid connection handle (location: "sftp_get")
 * - File not found (location: "sftp_get")
 * - Permission denied (location: "sftp_get")
 * - Network errors (location: "sftp_get")
 *
 * @example
 * ```ts
 * import { East, StringType, BlobType, variant } from "@elaraai/east";
 * import { Transfer } from "@elaraai/east-node-io";
 *
 * const downloadFile = East.function([StringType], BlobType, ($, filename) => {
 *     const config = $.let({
 *         host: "sftp.example.com",
 *         port: 22n,
 *         username: "user",
 *         password: variant('some', "password"),
 *         privateKey: variant('none', null),
 *         hostKey: variant('none', null),  // the server's key, listed in ~/.ssh/known_hosts
 *     });
 *     const conn = $.let(Transfer.SFTP.connect(config));
 *     const data = $.let(Transfer.SFTP.get(conn, `/downloads/${filename}`));
 *     $(Transfer.SFTP.close(conn));
 *     return $.return(data);
 * });
 *
 * const compiled = East.compileAsync(downloadFile.toIR(), Transfer.SFTP.Implementation);
 * const fileData = await compiled("file.txt");  // Returns Uint8Array
 * ```
 *
 * @remarks
 * - Binary mode transfer
 * - Entire file is loaded into memory
 */
export const sftp_get = East.asyncPlatform("sftp_get", [ConnectionHandleType, StringType], BlobType);

/**
 * Lists files in an SFTP directory.
 *
 * Retrieves a list of files and directories at the specified remote path.
 * Returns metadata for each file including name, size, and modification time.
 *
 * This is a platform function for the East language, enabling SFTP file transfer
 * operations in East programs running on Node.js.
 *
 * @param handle - Connection handle from sftp_connect()
 * @param remotePath - Remote directory path on the SFTP server
 * @returns Array of file information metadata
 *
 * @throws {EastError} When listing fails due to:
 * - Invalid connection handle (location: "sftp_list")
 * - Directory not found (location: "sftp_list")
 * - Permission denied (location: "sftp_list")
 * - Network errors (location: "sftp_list")
 *
 * @example
 * ```ts
 * import { East, StringType, ArrayType, variant } from "@elaraai/east";
 * import { Transfer } from "@elaraai/east-node-io";
 *
 * const listFiles = East.function([StringType], ArrayType(Transfer.SFTP.Types.FileInfo), ($, remotePath) => {
 *     const config = $.let({
 *         host: "sftp.example.com",
 *         port: 22n,
 *         username: "user",
 *         password: variant('some', "password"),
 *         privateKey: variant('none', null),
 *         hostKey: variant('none', null),  // the server's key, listed in ~/.ssh/known_hosts
 *     });
 *     const conn = $.let(Transfer.SFTP.connect(config));
 *     const files = $.let(Transfer.SFTP.list(conn, remotePath));
 *     $(Transfer.SFTP.close(conn));
 *     return $.return(files);
 * });
 *
 * const compiled = East.compileAsync(listFiles.toIR(), Transfer.SFTP.Implementation);
 * const uploads = await compiled("/uploads");  // [{name: "file.txt", size: 1024n, ...}, ...]
 * ```
 *
 * @remarks
 * - Returns both files and directories
 * - Use isDirectory field to distinguish between files and directories
 */
export const sftp_list = East.asyncPlatform("sftp_list", [ConnectionHandleType, StringType], ArrayType(FileInfoType));

/**
 * Deletes a file from an SFTP server.
 *
 * Removes a file from the SFTP server at the specified remote path.
 * Does not delete directories.
 *
 * This is a platform function for the East language, enabling SFTP file transfer
 * operations in East programs running on Node.js.
 *
 * @param handle - Connection handle from sftp_connect()
 * @param remotePath - Remote file path to delete
 * @returns Null on success
 *
 * @throws {EastError} When deletion fails due to:
 * - Invalid connection handle (location: "sftp_delete")
 * - File not found (location: "sftp_delete")
 * - Permission denied (location: "sftp_delete")
 * - Network errors (location: "sftp_delete")
 *
 * @example
 * ```ts
 * import { East, StringType, NullType, variant } from "@elaraai/east";
 * import { Transfer } from "@elaraai/east-node-io";
 *
 * const deleteFile = East.function([StringType], NullType, ($, filename) => {
 *     const config = $.let({
 *         host: "sftp.example.com",
 *         port: 22n,
 *         username: "user",
 *         password: variant('some', "password"),
 *         privateKey: variant('none', null),
 *         hostKey: variant('none', null),  // the server's key, listed in ~/.ssh/known_hosts
 *     });
 *     const conn = $.let(Transfer.SFTP.connect(config));
 *     $(Transfer.SFTP.delete(conn, `/uploads/${filename}`));
 *     $(Transfer.SFTP.close(conn));
 *     return $.return(null);
 * });
 *
 * const compiled = East.compileAsync(deleteFile.toIR(), Transfer.SFTP.Implementation);
 * await compiled("old-file.txt");
 * ```
 *
 * @remarks
 * - Only deletes files, not directories
 * - Throws error if file doesn't exist
 */
export const sftp_delete = East.asyncPlatform("sftp_delete", [ConnectionHandleType, StringType], NullType);

/**
 * Closes an SFTP connection.
 *
 * Closes the SFTP connection and releases all resources.
 * The handle becomes invalid after this operation.
 *
 * @param handle - Connection handle from sftp_connect()
 * @returns Null on success
 *
 * @throws {EastError} When handle is invalid (location: "sftp_close")
 *
 * @example
 * ```ts
 * import { East, NullType, variant } from "@elaraai/east";
 * import { Transfer } from "@elaraai/east-node-io";
 *
 * const cleanup = East.function([], NullType, $ => {
 *     const config = $.let({
 *         host: "sftp.example.com",
 *         port: 22n,
 *         username: "user",
 *         password: variant('some', "password"),
 *         privateKey: variant('none', null),
 *         hostKey: variant('none', null),  // the server's key, listed in ~/.ssh/known_hosts
 *     });
 *     const conn = $.let(Transfer.SFTP.connect(config));
 *     // ... do work ...
 *     $(Transfer.SFTP.close(conn));
 *     return $.return(null);
 * });
 *
 * const compiled = East.compileAsync(cleanup.toIR(), Transfer.SFTP.Implementation);
 * await compiled();
 * ```
 */
export const sftp_close = East.asyncPlatform("sftp_close", [ConnectionHandleType], NullType);

/**
 * Closes all SFTP connections.
 *
 * Closes all active SFTP connections and releases all resources.
 * Useful for test cleanup to ensure all connections are closed.
 *
 * @returns Null on success
 *
 * @example
 * ```ts
 * import { East, NullType } from "@elaraai/east";
 * import { Transfer } from "@elaraai/east-node-io";
 *
 * const cleanupAll = East.function([], NullType, $ => {
 *     // ... test code that may have left connections open ...
 *     $(Transfer.SFTP.closeAll());
 *     return $.return(null);
 * });
 *
 * const compiled = East.compileAsync(cleanupAll.toIR(), Transfer.SFTP.Implementation);
 * await compiled();
 * ```
 *
 * @internal
 */
export const sftp_close_all = East.asyncPlatform("sftp_close_all", [], NullType);

/**
 * Node.js implementation of SFTP platform functions.
 *
 * Provides the runtime implementations for SFTP operations using ssh2-sftp-client.
 * Pass this to East.compileAsync() to enable SFTP functionality.
 */
export const SftpImpl: PlatformFunction[] = [
    sftp_connect.implement(async (config: ValueTypeOf<typeof SftpConfigType>): Promise<string> => {
        try {
            const host = config.host;
            const port = Number(config.port);

            // The server's host key is checked against the hostKey fingerprint
            // or, with none, the keys known_hosts lists for this host and port
            const expected = config.hostKey.type === 'some' ? config.hostKey.value : undefined;
            if (expected !== undefined && !FINGERPRINT.test(expected)) {
                throw new Error(`hostKey must be a host key fingerprint as ssh-keygen -l prints it, SHA256: and 43 base64 characters, not ${expected}`);
            }
            const knownHostsPath = join(homedir(), ".ssh", "known_hosts");
            const knownName = port === 22 ? host.toLowerCase() : `[${host.toLowerCase()}]:${port}`;
            const known = expected === undefined ? await knownHostKeys(knownHostsPath, knownName) : undefined;

            const connectConfig: SftpClient.ConnectOptions = {
                host,
                port,
                username: config.username,
                // One attempt: connecting again is decided below, where a
                // refused host key is known
                retries: 0,
            };

            // Add password if provided
            if (config.password?.type === 'some') {
                connectConfig.password = config.password.value;
            }

            // Add private key if provided
            if (config.privateKey?.type === 'some') {
                connectConfig.privateKey = config.privateKey.value;
            }

            // One connect, asking for a host key of one of `types` and
            // authenticating only once `accept` has passed the key presented
            const attempt = async (types: readonly string[], accept: (key: Buffer) => boolean): Promise<Attempt> => {
                const client = new SftpClient();
                const check: { presented?: Buffer; accepted: boolean } = { accepted: false };
                try {
                    await client.connect({
                        ...connectConfig,
                        algorithms: { serverHostKey: algorithmsFor(types) },
                        hostVerifier: (key: Buffer) => {
                            check.presented = key;
                            check.accepted = accept(key);
                            return check.accepted;
                        },
                    });
                    return { client };
                } catch (err) {
                    if (check.presented === undefined) {
                        if (err instanceof Error && err.message.endsWith(NO_HOST_KEY_ASKED_FOR)) return { noHostKey: err };
                        throw err;
                    }
                    if (check.accepted) throw err;
                    return { refused: check.presented };
                }
            };

            // With known_hosts: one connect, asking for the types it lists
            // for the server (all of them, when it lists none)
            const connectKnown = async (trusted: readonly Buffer[], revoked: readonly Buffer[]): Promise<SftpClient> => {
                const listed = ALL_HOST_KEY_TYPES.filter((type) => trusted.some((key) => keyTypeOf(key) === type));
                const result = await attempt(
                    listed.length > 0 ? listed : ALL_HOST_KEY_TYPES,
                    (key) => trusted.some((k) => k.equals(key)) && !revoked.some((k) => k.equals(key)),
                );
                if ("client" in result) return result.client;
                if ("noHostKey" in result) throw result.noHostKey;
                const presented = result.refused;
                if (revoked.some((k) => k.equals(presented))) {
                    throw new HostKeyRefused(`${host}:${port} presented host key ${fingerprintOf(presented)}, which ${knownHostsPath} marks @revoked`);
                }
                throw new HostKeyRefused(`${host}:${port} presented host key ${fingerprintOf(presented)}, which ${knownHostsPath} does not list for ${knownName}; to connect, list it there or set hostKey to the server's host key fingerprint (SHA256:<base64>, as ssh-keygen -lf prints it for the server's public host key)`);
            };

            // With hostKey: a connect asking for every type, and, while the
            // key presented is not the hostKey, another asking only for the
            // types after it — one per further key the server holds — until
            // the server presents the hostKey or has none left
            const connectExpected = async (): Promise<SftpClient> => {
                const presented: Buffer[] = [];
                let types = ALL_HOST_KEY_TYPES;
                while (types.length > 0) {
                    const result = await attempt(types, (key) => fingerprintOf(key) === expected);
                    if ("client" in result) return result.client;
                    if ("noHostKey" in result) {
                        if (presented.length === 0) throw result.noHostKey;
                        break;
                    }
                    presented.push(result.refused);
                    const at = types.indexOf(keyTypeOf(result.refused));
                    types = at < 0 ? [] : types.slice(at + 1);
                }
                throw new HostKeyRefused(`${host}:${port} presented ${presentedHostKeys(presented)}, not the hostKey ${expected}`);
            };

            const connectChecked = (): Promise<SftpClient> => known === undefined
                ? connectExpected()
                : connectKnown(known.trusted, known.revoked);

            // A failed connect is tried once more, after the wait
            // ssh2-sftp-client used, unless it failed for a reason that
            // another attempt does not change
            let client: SftpClient;
            try {
                client = await connectChecked();
            } catch (err) {
                if (err instanceof HostKeyRefused || !reconnects(err)) throw err;
                await new Promise((resolve) => setTimeout(resolve, RECONNECT_DELAY_MS));
                client = await connectChecked();
            }

            return createHandle(client, async () => {
                await client.end();
            });
        } catch (err) {
            throw new EastError(`SFTP connection failed: ${thrownMessage(err)}`, {
                location: [{ filename: "sftp_connect", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),

    sftp_put.implement(async (
        handle: ValueTypeOf<typeof ConnectionHandleType>,
        remotePath: ValueTypeOf<typeof StringType>,
        data: ValueTypeOf<typeof BlobType>
    ): Promise<null> => {
        try {
            const client = getConnection<SftpClient>(handle);

            // Upload from buffer
            await client.put(Buffer.from(data), remotePath);
            return null;
        } catch (err) {
            throw new EastError(`SFTP upload failed: ${thrownMessage(err)}`, {
                location: [{ filename: "sftp_put", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),

    sftp_get.implement(async (
        handle: ValueTypeOf<typeof ConnectionHandleType>,
        remotePath: ValueTypeOf<typeof StringType>
    ): Promise<Uint8Array> => {
        try {
            const client = getConnection<SftpClient>(handle);

            // Download to buffer
            const buffer = await client.get(remotePath);

            if (Buffer.isBuffer(buffer)) {
                return new Uint8Array(buffer);
            } else {
                throw new Error('Expected buffer, got stream or other type');
            }
        } catch (err) {
            throw new EastError(`SFTP download failed: ${thrownMessage(err)}`, {
                location: [{ filename: "sftp_get", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),

    sftp_list.implement(async (
        handle: ValueTypeOf<typeof ConnectionHandleType>,
        remotePath: ValueTypeOf<typeof StringType>
    ): Promise<ValueTypeOf<ReturnType<typeof ArrayType<typeof FileInfoType>>>> => {
        try {
            const client = getConnection<SftpClient>(handle);

            const files: SftpFileInfo[] = await client.list(remotePath);

            // Convert to East FileInfoType format
            return files.map((file: SftpFileInfo) => ({
                name: file.name,
                path: remotePath + (remotePath.endsWith('/') ? '' : '/') + file.name,
                size: BigInt(file.size),
                isDirectory: file.type === 'd',
                modifiedTime: new Date(file.modifyTime).toISOString(),
            }));
        } catch (err) {
            throw new EastError(`SFTP list failed: ${thrownMessage(err)}`, {
                location: [{ filename: "sftp_list", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),

    sftp_delete.implement(async (
        handle: ValueTypeOf<typeof ConnectionHandleType>,
        remotePath: ValueTypeOf<typeof StringType>
    ): Promise<null> => {
        try {
            const client = getConnection<SftpClient>(handle);
            await client.delete(remotePath);
            return null;
        } catch (err) {
            throw new EastError(`SFTP delete failed: ${thrownMessage(err)}`, {
                location: [{ filename: "sftp_delete", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),

    sftp_close.implement(async (handle: ValueTypeOf<typeof ConnectionHandleType>) => {
        try {
            const client = getConnection<SftpClient>(handle);
            await client.end();
            closeHandle(handle);
            return null;
        } catch (err) {
            throw new EastError(`SFTP close failed: ${thrownMessage(err)}`, {
                location: [{ filename: "sftp_close", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),

    sftp_close_all.implement(async () => {
        await closeAllHandles();
        return null;
    }),
];
