/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A hosted gateway's limit in front of the lab's server: every request is passed through, and one the server has not
 * answered within the limit is answered 504 — while the server goes on working on it, as a function behind a hosted
 * gateway does until its own timeout. Each request is printed, one line each: its status, time, body size and route.
 * In the status's place a request the page walked away from before any answer says `cancelled`, not a 504 the limit
 * never gave; and a reply the server dropped part-way says its status and `cut`, the page's request ended with it.
 *
 * Usage: `tsx gateway.ts [listen=3301] [upstream=3300] [limitMs=30000] [host=0.0.0.0] [stallBytes] [stallRoute]`
 *
 * It listens on every interface unless told otherwise, as the lab's server and page do, for a browser on the LAN.
 *
 * With `stallBytes`, a request whose body is at least that long — and whose address holds `stallRoute`, where one is
 * given — is never passed on, and so always runs into the limit: a read too big for one request, whose function is
 * stopped at its timeout and keeps nothing of the attempt.
 *
 * @packageDocumentation
 */

import http from "node:http";
import { pipeline } from "node:stream";

const [listen = "3301", upstream = "3300", limit = "30000", host = "0.0.0.0", stall, stallRoute = ""] = process.argv.slice(2);
const limitMs = Number(limit);
const stallBytes = stall === undefined ? Infinity : Number(stall);

http.createServer((req, res) => {
    const began = performance.now();
    let done = false;
    const finish = (status: string) => {
        const route = (req.url ?? "").replace(/^\/api\/repos\/[^/]+\/workspaces\/[^/]+\//, "").slice(0, 90);
        console.log(`${new Date().toISOString()} ${req.method} ${status} ${Math.round(performance.now() - began)} ms ${req.headers["content-length"] ?? 0} B ${route}`);
    };
    // What the gateway answers of its own, a cross-origin page can read.
    const own = { "content-type": "application/json", "access-control-allow-origin": req.headers.origin ?? "*" };
    const timer = setTimeout(() => {
        if (done) return;
        done = true;
        res.writeHead(504, own);
        res.end(JSON.stringify({ message: "Endpoint request timed out" }));
        finish("504");
    }, limitMs);
    let up: http.ClientRequest | undefined;
    // The page walked away before any answer: no limit was run into. The server works on what it was sent whole, as
    // behind a hosted gateway; a request cut off part-way is let go.
    res.on("close", () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!req.complete) up?.destroy();
        finish("cancelled");
    });
    if (Number(req.headers["content-length"] ?? 0) >= stallBytes && (req.url ?? "").includes(stallRoute)) {
        req.resume();
        return;
    }
    up = http.request({ host: "127.0.0.1", port: Number(upstream), path: req.url, method: req.method, headers: req.headers }, (ur) => {
        if (done) { ur.resume(); return; }
        done = true;
        clearTimeout(timer);
        const status = String(ur.statusCode ?? 502);
        res.writeHead(ur.statusCode ?? 502, ur.headers);
        // A reply dropped part-way ends the page's request with it, where a bare pipe would leave it waiting.
        pipeline(ur, res, (failed) => { finish(failed ? `${status} cut` : status); });
    });
    up.on("error", () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        res.writeHead(502, own);
        res.end(JSON.stringify({ message: "The lab's server could not be reached" }));
        finish("502");
    });
    req.pipe(up);
}).listen(Number(listen), host, () => { console.log(`gateway ${host}:${listen} → :${upstream}, ${limitMs} ms limit`); });
