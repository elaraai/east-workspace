/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Connects to a PostgreSQL server on 127.0.0.1 with `ssl: some(true)`, then
 * closes: `postgres-tls.spec.ts` runs it in a child process whose environment
 * gives Node the server's CA (`NODE_EXTRA_CA_CERTS`), which Node reads only at
 * start. The port is its one argument; it exits 0 once connected and closed,
 * and 1 with the error on stderr otherwise.
 */
import { East, IntegerType, NullType, none, parseFor, some, type ValueTypeOf } from "@elaraai/east";
import { SQL } from "@elaraai/east-node-io";

const port = parseFor(IntegerType)(process.argv[2] ?? "");
if (!port.success) {
    console.error(`expected a port, got ${process.argv[2]}: ${port.error}`);
    process.exit(1);
}

const connectAndClose = East.asyncFunction([SQL.Postgres.Types.Config], NullType, ($, config) => {
    const handle = $.let(SQL.Postgres.connect(config));
    $(SQL.Postgres.close(handle));
});

const config: ValueTypeOf<typeof SQL.Postgres.Types.Config> = {
    host: "127.0.0.1",
    port: port.value,
    database: "testdb",
    user: "testuser",
    password: "testpass",
    ssl: some(true),
    maxConnections: none,
};

try {
    await connectAndClose.toIR().compile(SQL.Postgres.Implementation)(config);
} catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
}
