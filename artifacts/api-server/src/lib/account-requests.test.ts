import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db, pool, suppliersTable, netflixAccountsTable, accountRequestsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { normalizeAccountEmail, submitAccountRequest, reviewAccountRequest, setAccountRequestReason } from "./account-requests.js";

async function run() {
  assert.notEqual(process.env.NODE_ENV, "production", "Only run against development");
  const suffix = randomUUID();
  const firstId = -Date.now(), secondId = firstId - 1;
  const fixtures: number[] = [];
  try {
    const inserted = await db.insert(suppliersTable).values([
      { name: `TEST email approval ${suffix}`, telegramId: firstId },
      { name: `TEST email conflict ${suffix}`, telegramId: secondId },
    ]).returning();
    fixtures.push(...inserted.map(s => s.id));
    assert.equal(normalizeAccountEmail(" TEST@Example.com "), "test@example.com");
    for (const bad of ["not-an-email", "a@b", "a\n@b.com", "a..b@example.com"]) {
      assert.equal(normalizeAccountEmail(bad), null);
    }
    assert.ok((await submitAccountRequest(firstId - 100, `x-${suffix}@example.invalid`)).error);
    const email = `pending-${suffix}@example.invalid`;
    const submitted = await submitAccountRequest(firstId, email);
    assert.ok("request" in submitted && submitted.request);
    const id = submitted.request.id;
    assert.equal((await db.select().from(netflixAccountsTable).where(eq(netflixAccountsTable.email, email))).length, 0,
      "Pending requests cannot receive account codes");
    assert.ok((await submitAccountRequest(firstId, email.toUpperCase())).error, "Normalized duplicate rejected");
    assert.ok((await submitAccountRequest(secondId, email)).error, "Cross-supplier pending duplicate rejected");
    const decisions = await Promise.all([reviewAccountRequest(id, 123, true), reviewAccountRequest(id, 123, true)]);
    assert.equal(decisions.filter(r => !!r.request).length, 1, "Exactly one concurrent decision wins");
    const accounts = await db.select().from(netflixAccountsTable).where(eq(netflixAccountsTable.email, email));
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].supplierId, fixtures[0]);
    assert.equal(accounts[0].expiryDate, null, "Approval must not grant renewal");
    assert.equal(accounts[0].password, "");
    assert.equal((await db.select().from(accountRequestsTable).where(eq(accountRequestsTable.id, id)))[0].status, "approved");
    assert.ok((await submitAccountRequest(secondId, email)).error, "Cannot request email owned by another supplier");

    const rejectedEmail = `reject-${suffix}@example.invalid`;
    const rejected = await submitAccountRequest(firstId, rejectedEmail);
    assert.ok("request" in rejected && rejected.request);
    await reviewAccountRequest(rejected.request.id, 123, false);
    assert.equal((await db.select().from(netflixAccountsTable).where(eq(netflixAccountsTable.email, rejectedEmail))).length, 0);
    assert.equal(await setAccountRequestReason(rejected.request.id, 456, "wrong reviewer"), undefined);
    assert.equal((await setAccountRequestReason(rejected.request.id, 123, "Ownership not confirmed"))?.reason, "Ownership not confirmed");

    const conflictEmail = `conflict-${suffix}@example.invalid`;
    const conflict = await submitAccountRequest(firstId, conflictEmail);
    assert.ok("request" in conflict && conflict.request);
    await db.insert(netflixAccountsTable).values({ supplierId: fixtures[1], email: conflictEmail.toUpperCase() });
    assert.ok((await reviewAccountRequest(conflict.request.id, 123, true)).error,
      "Recheck email ownership at approval, case-insensitively");
    assert.ok((await reviewAccountRequest(conflict.request.id, 123, false)).request);
    console.log("Account request integration tests passed: validation, persistent state, duplicates, concurrent approval, rejection/reason, conflicts, no premature delivery or renewal.");
  } finally {
    if (fixtures.length) await db.delete(suppliersTable).where(inArray(suppliersTable.id, fixtures));
    await pool.end();
  }
}
run().catch(() => { console.error("Account request tests failed (details suppressed)."); process.exitCode = 1; });
