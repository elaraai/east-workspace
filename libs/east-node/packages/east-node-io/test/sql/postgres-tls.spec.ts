/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * PostgreSQL over TLS, against a server on 127.0.0.1 that this file runs: it
 * answers the client's TLS request, presents a certificate made here, and,
 * once the handshake is done, accepts the login. No database service is
 * needed, and nothing is exported for other runtimes (these are node:test
 * tests: the server lives in this process). The connector's examples are
 * `postgres.examples.ts`, run against the test database by `postgres.spec.ts`.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket } from "node:tls";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { East, NullType, none, some, type ValueTypeOf } from "@elaraai/east";
import { SQL } from "@elaraai/east-node-io";

// DER, as e3-rack's hub certificate writes it (src/tls/tls.ts there): a
// self-signed ECDSA P-256 certificate naming one IPv4 address
function length(n: number): Buffer {
    if (n < 0x80) return Buffer.from([n]);
    const bytes: number[] = [];
    for (let rest = n; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest & 0xff);
    return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const der = (tag: number, ...contents: Buffer[]): Buffer => {
    const body = Buffer.concat(contents);
    return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
};
const sequence = (...contents: Buffer[]) => der(0x30, ...contents);
const oid = (dotted: string): Buffer => {
    const [first, second, ...rest] = dotted.split(".").map(Number);
    const out = [40 * first! + second!];
    for (const arc of rest) {
        const groups = [arc & 0x7f];
        for (let high = Math.floor(arc / 128); high > 0; high = Math.floor(high / 128)) groups.unshift(0x80 | (high & 0x7f));
        out.push(...groups);
    }
    return der(0x06, Buffer.from(out));
};
const utcTime = (date: Date): Buffer => {
    const iso = date.toISOString();
    return der(0x17, Buffer.from(`${iso.slice(2, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`));
};
const pem = (label: string, bytes: Buffer) => `-----BEGIN ${label}-----\n${bytes.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END ${label}-----\n`;

/** A self-signed certificate for the IPv4 address `ip`, valid for a day, and its key. */
function certificateFor(ip: readonly [number, number, number, number]): { cert: string; key: string } {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const ecdsaWithSha256 = sequence(oid("1.2.840.10045.4.3.2"));
    const name = sequence(der(0x31, sequence(oid("2.5.4.3"), der(0x0c, Buffer.from("postgres tls test")))));
    const serial = randomBytes(16);
    serial[0] = (serial[0]! & 0x7f) | 0x40; // positive, and no leading zero byte
    const extensions = sequence(
        sequence(oid("2.5.29.19"), der(0x01, Buffer.from([0xff])), der(0x04, sequence())), // basicConstraints, critical: not a CA
        sequence(oid("2.5.29.17"), der(0x04, sequence(der(0x87, Buffer.from(ip))))), // subjectAltName iPAddress
    );
    const now = Date.now();
    const tbs = sequence(
        der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), ecdsaWithSha256, name,
        sequence(utcTime(new Date(now - 3_600_000)), utcTime(new Date(now + 86_400_000))), name,
        publicKey.export({ type: "spki", format: "der" }), der(0xa3, extensions),
    );
    const certificate = sequence(tbs, ecdsaWithSha256, der(0x03, Buffer.from([0]), sign("sha256", tbs, privateKey)));
    return { cert: pem("CERTIFICATE", certificate), key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
}

/** A backend message: its type, its length (itself included), its body. */
function message(type: string, body: Buffer): Buffer {
    const size = Buffer.alloc(4);
    size.writeInt32BE(body.length + 4);
    return Buffer.concat([Buffer.from(type), size, body]);
}

/** What the server saw of one client. */
interface Seen {
    /** The client asked for TLS (an SSLRequest). */
    tlsRequested: boolean;
    /** The TLS handshake completed. */
    handshake: boolean;
    /** The client sent its startup message, which names the user, over TLS. */
    startup: boolean;
}

/**
 * A PostgreSQL server for one client: it accepts the client's TLS request,
 * presents `certificate`, and logs the client in once it has sent its startup
 * message.
 */
async function startServer(certificate: { cert: string; key: string }): Promise<{ server: Server; port: number; seen: Seen }> {
    const seen: Seen = { tlsRequested: false, handshake: false, startup: false };
    const server = createServer((socket) => {
        socket.on("error", () => { });
        socket.once("data", (request) => {
            // SSLRequest: its length, 8, and the code 80877103
            seen.tlsRequested = request.length === 8 && request.readInt32BE(4) === 80877103;
            socket.write("S");
            const secure = new TLSSocket(socket, { isServer: true, ...certificate });
            secure.on("error", () => { });
            secure.on("secure", () => { seen.handshake = true; });
            secure.once("data", () => {
                seen.startup = true;
                const ok = Buffer.alloc(4);
                // AuthenticationOk, then ReadyForQuery (idle)
                secure.write(Buffer.concat([message("R", ok), message("Z", Buffer.from("I"))]));
                secure.on("data", (data) => { if (data[0] === 0x58) secure.end(); }); // Terminate
            });
        });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { server, port: (server.address() as AddressInfo).port, seen };
}

const connectAndClose = East.asyncFunction([SQL.Postgres.Types.Config], NullType, ($, config) => {
    const handle = $.let(SQL.Postgres.connect(config));
    $(SQL.Postgres.close(handle));
});

const configFor = (port: number): ValueTypeOf<typeof SQL.Postgres.Types.Config> => ({
    host: "127.0.0.1",
    port: BigInt(port),
    database: "testdb",
    user: "testuser",
    password: "testpass",
    ssl: some(true),
    maxConnections: none,
});

/**
 * Runs `postgres-tls-client.ts` against `port` in a child process whose
 * NODE_EXTRA_CA_CERTS is `certificate` (Node reads it only at start).
 */
async function connectTrusting(certificate: string, port: number): Promise<{ code: number | null; stderr: string }> {
    const dir = await mkdtemp(join(tmpdir(), "east-node-io-postgres-tls-"));
    try {
        const caPath = join(dir, "ca.pem");
        await writeFile(caPath, certificate);
        const client = fileURLToPath(new URL("./postgres-tls-client.js", import.meta.url));
        return await new Promise((resolve) => {
            const child = execFile(process.execPath, [client, String(port)], { env: { ...process.env, NODE_EXTRA_CA_CERTS: caPath } }, (_err, _stdout, stderr) => {
                resolve({ code: child.exitCode, stderr });
            });
        });
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

describe("PostgreSQL ssl: some(true) verifies the server's certificate", () => {
    test("refuses a server whose certificate no CA the process trusts has issued, before logging in", async () => {
        const { server, port, seen } = await startServer(certificateFor([127, 0, 0, 1]));
        try {
            await assert.rejects(
                connectAndClose.toIR().compile(SQL.Postgres.Implementation)(configFor(port)),
                /PostgreSQL connection failed: self-signed certificate/,
            );
            assert.equal(seen.tlsRequested, true, "the client asked for TLS");
            assert.equal(seen.startup, false, "the client sent its login to a server it does not trust");
        } finally {
            server.close();
        }
    });

    test("connects to a server whose CA Node is given with NODE_EXTRA_CA_CERTS", async () => {
        const certificate = certificateFor([127, 0, 0, 1]);
        const { server, port, seen } = await startServer(certificate);
        try {
            const result = await connectTrusting(certificate.cert, port);
            assert.equal(result.code, 0, `the client failed: ${result.stderr}`);
            assert.deepEqual(seen, { tlsRequested: true, handshake: true, startup: true });
        } finally {
            server.close();
        }
    });

    test("refuses a server whose trusted certificate names another host than the one connected to", async () => {
        const certificate = certificateFor([127, 0, 0, 2]);
        const { server, port, seen } = await startServer(certificate);
        try {
            const result = await connectTrusting(certificate.cert, port);
            assert.equal(result.code, 1);
            assert.match(result.stderr, /PostgreSQL connection failed: .*IP: 127\.0\.0\.1 is not in the cert's list: 127\.0\.0\.2/);
            assert.equal(seen.startup, false, "the client sent its login to a server that is not the host it named");
        } finally {
            server.close();
        }
    });
});
