---
name: Neon connection stability
description: Why the DB pool must close idle connections, handle pool errors, and broadly retry — to survive Neon terminating idle connections.
---

# Neon connection stability

Neon (the managed Postgres host) terminates idle server-side connections,
surfacing as Postgres error `57P01` "terminating connection due to administrator
command" (also possible: 57P02, 57P03, ECONNRESET, ETIMEDOUT).

The `pg` Pool in `lib/db/src/index.ts` must therefore:
1. Set `idleTimeoutMillis` > 0 (e.g. 30000) so the **client** drops idle
   connections before Neon kills them. With `idleTimeoutMillis: 0` the pool held
   dead sockets forever and queries that grabbed one failed.
2. Register `pool.on("error", ...)`. Without a listener, an idle client's error
   event becomes an **uncaught exception** and was crashing the production bot
   (seen in deployment logs as "Uncaught exception — process kept alive ... FATAL").
3. `withDbRetry` must classify connection-termination errors as retryable, not
   only Neon's "endpoint disabled" suspend message.

**Why:** A supplier intermittently saw only one of their Netflix accounts in the
bot even though the DB/API had both. Root cause was these transient connection
terminations failing the bot's read query — not a data or query-logic bug.

**How to apply:** Any time the bot/API shows flaky/intermittent missing data,
check production deployment logs for 57P01 / connection-termination FATALs before
suspecting query logic. `withDbRetry` is for reads/idempotent ops only (retrying
a non-idempotent write after an ambiguous failure can duplicate it).
