/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A hosted gateway's limit in front of the lab's server: every request is passed through, and one the server has not
 * answered within the limit is answered 504 — while the server goes on working on it, as a function behind a hosted
 * gateway does until its own timeout. Each request's status, time, body size and route is printed, one line each.
 *
 * Usage: `tsx gateway.ts [listen=3301] [upstream=3300] [limitMs=30000] [host=127.0.0.1] [stallBytes] [stallRoute]`
 *
 * With `stallBytes`, a request whose body is at least that long — and whose address holds `stallRoute`, where one is
 * given — is never passed on, and so always runs into the limit: a read too big for one request, whose function is
 * stopped at its timeout and keeps nothing of the attempt.
 *
 * @packageDocumentation
 */

import http from "node:http";

const [listen = "3301", upstream = "3300", limit = "30000", host = "127.0.0.1", stall, stallRoute = ""] = process.argv.slice(2);
const limitMs = Number(limit);
const stallBytes = stall === undefined ? Infinity : Number(stall);

http.createServer((req, res) => {
    const began = performance.now();
    let done = false;
    const finish = (status: number) => {
        const route = (req.url ?? "").replace(/^\/api\/repos\/[^/]+\/workspaces\/[^/]+\//, "").slice(0, 90);
        console.log(`${new Date().toISOString()} ${req.method} ${status} ${Math.round(performance.now() - began)} ms ${req.headers["content-length"] ?? 0} B ${route}`);
    };
    const timer = setTimeout(() => {
        if (done) return;
        done = true;
        res.writeHead(504, { "content-type": "application/json", "access-control-allow-origin": req.headers.origin ?? "*" });
        res.end(JSON.stringify({ message: "Endpoint request timed out" }));
        finish(504);
    }, limitMs);
    if (Number(req.headers["content-length"] ?? 0) >= stallBytes && (req.url ?? "").includes(stallRoute)) {
        req.resume();
        return;
    }
    const up = http.request({ host: "127.0.0.1", port: Number(upstream), path: req.url, method: req.method, headers: req.headers }, (ur) => {
        if (done) { ur.resume(); return; }
        done = true;
        clearTimeout(timer);
        res.writeHead(ur.statusCode ?? 502, ur.headers);
        ur.pipe(res);
        ur.on("end", () => finish(ur.statusCode ?? 502));
    });
    up.on("error", () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        res.writeHead(502);
        res.end();
        finish(502);
    });
    req.pipe(up);
}).listen(Number(listen), host, () => { console.log(`gateway ${host}:${listen} → :${upstream}, ${limitMs} ms limit`); });
