import { build } from "esbuild";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// No network or real database calls: exercise registered Telegram handlers
// against an in-memory DB adapter and stub Telegram context.
const tables = { subscribersTable: {}, netflixAccountsTable: {}, suppliersTable: {} };
let state;
let writes = 0;
const fakeDb = {
  select() {
    let table;
    const query = {
      from(value) { table = value; return query; },
      where() { return query; },
      for() { return query; },
      then(resolve) {
        const row = table === tables.subscribersTable ? state.sub :
          table === tables.netflixAccountsTable ? state.account : state.supplier;
        return Promise.resolve(row ? [row] : []).then(resolve);
      },
    };
    return query;
  },
  update() {
    let patch;
    const query = {
      set(value) { patch = value; return query; },
      where() { return query; },
      async returning() { writes++; state.sub = { ...state.sub, ...patch }; return [state.sub]; },
    };
    return query;
  },
  transaction(fn) { return fn(fakeDb); },
};
globalThis.__renewalTestDb = { db: fakeDb, ...tables };
const result = await build({
  entryPoints: [fileURLToPath(new URL("./bot-renewals.ts", import.meta.url))],
  bundle: true, write: false, platform: "node", format: "cjs", packages: "external",
  plugins: [{
    name: "isolated-db",
    setup(b) {
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "test" }));
      b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
        contents: "module.exports = globalThis.__renewalTestDb;",
      }));
      b.onResolve({ filter: /logger\.js$/ }, () => ({ path: "logger", namespace: "logger" }));
      b.onLoad({ filter: /.*/, namespace: "logger" }, () => ({
        contents: "export const logger = { error() {} };",
      }));
    },
  }],
});
const module = { exports: {} };
new Function("require", "module", "exports", result.outputFiles[0].text)(
  createRequire(import.meta.url), module, module.exports,
);
const handlers = [];
const notifications = [];
module.exports.registerRenewals({
  hears() {}, command() {},
  action(pattern, handler) { handlers.push({ pattern, handler }); },
  telegram: { async sendMessage(...args) { notifications.push(args); } },
}, (id) => id === 99);
const renewal = handlers.find(({ pattern }) => pattern.test("rn:123:2020-01-01:2099-01-01"));
function reset() {
  writes = 0; notifications.length = 0;
  state = {
    sub: { id: 123, name: "Test", profileName: "Profile 2", email: "test@example.invalid",
      supplierId: 7, netflixAccountId: 1, expiryDate: "2020-01-01" },
    account: { id: 1, supplierId: 7, email: "account@example.invalid", expiryDate: "2099-01-01" },
    supplier: { id: 7, telegramId: 42 },
  };
}
async function press(user = 42, old = "2020-01-01", target = "2099-01-01") {
  const replies = [];
  await renewal.handler({
    from: { id: user },
    match: `rn:123:${old}:${target}`.match(renewal.pattern),
    async answerCbQuery() {}, async editMessageReplyMarkup() {},
    async reply(text) { replies.push(text); },
  });
  return replies;
}
reset();
const replies = await press();
assert.equal(writes, 1);
assert.equal(state.sub.expiryDate, "2099-01-01");
assert.match(replies[0], /Profile 2/);
assert.match(replies[0], /account@example.invalid/);
assert.equal(notifications.length, 1);
await press();
assert.equal(writes, 1, "Repeated callback must not renew twice");

for (const mutate of [
  () => { state.supplier = null; },
  () => { state.sub.supplierId = 8; },
  () => { state.account.supplierId = 8; },
  () => { state.account.expiryDate = "2020-02-01"; },
  () => { state.account.expiryDate = null; },
  () => { state.account.expiryDate = "2099-02-30"; },
  () => { state.account.expiryDate = "2099-02-01"; },
  () => { state.sub.netflixAccountId = null; },
  () => { state.sub.expiryDate = "2098-01-01"; },
]) {
  reset(); mutate(); await press();
  assert.equal(writes, 0, "Unauthorized, invalid, active or stale renewal must be rejected");
}
reset(); state.supplier = null; await press(99);
assert.equal(writes, 1, "Admin can renew eligible linked subscriber");
reset(); await press(42, "2020-01-01", "2099-02-30");
assert.equal(writes, 0);
console.log("Renewal handler tests passed: success/details/notification, repeat, ownership, account limits, stale data, invalid dates, admin.");