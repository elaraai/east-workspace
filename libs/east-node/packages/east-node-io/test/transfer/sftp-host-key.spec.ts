/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The SFTP connector's host key check, against an SSH server on 127.0.0.1 that
 * this file runs, with host keys made here, and a known_hosts file in a home
 * directory made for each test. No SFTP service is needed, and nothing is
 * exported for other runtimes (these are node:test tests: the server lives in
 * this process). The connector's examples are `sftp.examples.ts`, run against
 * the test SFTP service by `sftp.spec.ts`.
 *
 * The server is ssh2's: ssh2-sftp-client connects with ssh2, which also serves,
 * so it is resolved from ssh2-sftp-client.
 */
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { East, NullType, none, some, type option, type ValueTypeOf } from "@elaraai/east";
import { Transfer } from "@elaraai/east-node-io";

const require = createRequire(import.meta.url);
const ssh2 = createRequire(require.resolve("ssh2-sftp-client"))("ssh2");

/** A host key pair, as OpenSSH writes it. */
interface HostKey {
    /** The private key, which the server signs with. */
    private: string;
    /** The public key's type, as known_hosts names it. */
    type: string;
    /** The public key's wire form, base64, as known_hosts lists it. */
    base64: string;
}

function hostKey(type: "ed25519" | "ecdsa"): HostKey {
    const pair = type === "ed25519" ? ssh2.utils.generateKeyPairSync("ed25519") : ssh2.utils.generateKeyPairSync("ecdsa", { bits: 256 });
    const [name, base64] = (pair.public as string).split(" ");
    return { private: pair.private, type: name!, base64: base64! };
}

/** A host key's fingerprint, as `ssh-keygen -l` prints it. */
const fingerprint = (key: HostKey) => `SHA256:${createHash("sha256").update(Buffer.from(key.base64, "base64")).digest("base64").replace(/=+$/, "")}`;

/** Text to match as itself in a pattern. */
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const ED25519 = hostKey("ed25519");
const ECDSA = hostKey("ecdsa");

/** An SFTP server presenting `keys`, in the order it prefers them, which counts its connections. */
async function startServer(keys: HostKey[]): Promise<{ close: () => void; port: number; connections: () => number }> {
    let connections = 0;
    const server = new ssh2.Server({ hostKeys: keys.map((key) => key.private) }, (client: any) => {
        connections += 1;
        client.on("error", () => { });
        client.on("authentication", (ctx: any) => {
            if (ctx.method === "password" && ctx.username === "testuser" && ctx.password === "testpass") ctx.accept();
            else ctx.reject(["password"]);
        });
        client.on("ready", () => {
            client.on("session", (acceptSession: any) => {
                acceptSession().on("sftp", (acceptSftp: any) => { acceptSftp(); });
            });
        });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { close: () => server.close(), port: server.address().port, connections: () => connections };
}

const connectAndClose = East.asyncFunction([Transfer.SFTP.Types.Config], NullType, ($, config) => {
    const handle = $.let(Transfer.SFTP.connect(config));
    $(Transfer.SFTP.close(handle));
});
const run = connectAndClose.toIR().compile(Transfer.SFTP.Implementation);

const configFor = (port: number, key: option<string>): ValueTypeOf<typeof Transfer.SFTP.Types.Config> => ({
    host: "127.0.0.1",
    port: BigInt(port),
    username: "testuser",
    password: some("testpass"),
    privateKey: none,
    hostKey: key,
});

describe("SFTP connect checks the server's host key", () => {
    let server: Awaited<ReturnType<typeof startServer>>;
    let home: string;
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };

    /** Writes the test home's ~/.ssh/known_hosts. */
    const knownHosts = async (...lines: string[]) => {
        await mkdir(join(home, ".ssh"), { recursive: true });
        await writeFile(join(home, ".ssh", "known_hosts"), lines.map((line) => `${line}\n`).join(""));
    };
    const name = () => `[127.0.0.1]:${server.port}`;
    const unlisted = () => new RegExp(`127\\.0\\.0\\.1:${server.port} presented host key ${literally(fingerprint(ED25519))}, which .*known_hosts does not list for ${literally(name())}; to connect, list it there or set hostKey to the server's host key fingerprint`);

    before(async () => { server = await startServer([ED25519, ECDSA]); });
    after(() => { server.close(); });
    beforeEach(async () => {
        home = await mkdtemp(join(tmpdir(), "east-node-io-sftp-home-"));
        process.env.HOME = home;
        process.env.USERPROFILE = home;
    });
    afterEach(async () => {
        for (const [variable, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[variable];
            else process.env[variable] = value;
        }
        await rm(home, { recursive: true, force: true });
    });

    test("connects when hostKey is the fingerprint of the key the server presents", async () => {
        await run(configFor(server.port, some(fingerprint(ED25519))));
    });

    test("refuses a server whose key has another fingerprint than hostKey, naming the one it has", async () => {
        await assert.rejects(
            run(configFor(server.port, some(fingerprint(ECDSA)))),
            new RegExp(`SFTP connection failed: 127\\.0\\.0\\.1:${server.port} presented host key ${literally(fingerprint(ED25519))}, not the hostKey ${literally(fingerprint(ECDSA))}`),
        );
    });

    test("refuses a hostKey that is not a SHA256 fingerprint, before connecting", async () => {
        const connections = server.connections();
        await assert.rejects(
            run(configFor(server.port, some("ab:cd:ef"))),
            /SFTP connection failed: hostKey must be a host key fingerprint as ssh-keygen -l prints it, SHA256: and 43 base64 characters, not ab:cd:ef/,
        );
        assert.equal(server.connections(), connections);
    });

    test("with hostKey none, connects to a server known_hosts lists for its host and port", async () => {
        await knownHosts("# a comment", "", `${name()} ${ED25519.type} ${ED25519.base64}`);
        await run(configFor(server.port, none));
    });

    test("with hostKey none, connects to a server known_hosts lists under a hashed name", async () => {
        const salt = randomBytes(20);
        const hash = createHmac("sha1", salt).update(name()).digest();
        await knownHosts(`|1|${salt.toString("base64")}|${hash.toString("base64")} ${ED25519.type} ${ED25519.base64}`);
        await run(configFor(server.port, none));
    });

    test("with hostKey none, connects to a server a known_hosts pattern names, but not one a negated pattern excludes", async () => {
        await knownHosts(`[127.0.0.?]:${server.port},[localhost]:${server.port} ${ED25519.type} ${ED25519.base64}`);
        await run(configFor(server.port, none));
        await knownHosts(`[127.0.0.*]:*,![127.0.0.1]:${server.port} ${ED25519.type} ${ED25519.base64}`);
        await assert.rejects(run(configFor(server.port, none)), unlisted());
    });

    test("with hostKey none, asks for the type of key known_hosts lists for the server", async () => {
        // The server prefers its ed25519 key, which known_hosts does not list
        await knownHosts(`${name()} ${ECDSA.type} ${ECDSA.base64}`);
        await run(configFor(server.port, none));
    });

    test("with hostKey none, refuses a key known_hosts lists only for another port, saying how to set hostKey", async () => {
        await knownHosts(`127.0.0.1 ${ED25519.type} ${ED25519.base64}`, `[127.0.0.1]:1 ${ED25519.type} ${ED25519.base64}`);
        await assert.rejects(run(configFor(server.port, none)), unlisted());
    });

    test("with hostKey none, refuses every server when there is no known_hosts", async () => {
        await assert.rejects(run(configFor(server.port, none)), unlisted());
    });

    test("with hostKey none, refuses a key known_hosts marks @revoked", async () => {
        await knownHosts(`${name()} ${ED25519.type} ${ED25519.base64}`, `@revoked * ${ED25519.type} ${ED25519.base64}`);
        await assert.rejects(
            run(configFor(server.port, none)),
            new RegExp(`presented host key ${literally(fingerprint(ED25519))}, which .*known_hosts marks @revoked`),
        );
    });
});
