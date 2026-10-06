import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const calls = [], deliveries = [], replies = [], handlers = [];
let failDelivery = false;
globalThis.__accountRequestServiceTest = {
  async reviewAccountRequest(id, admin, approve) {
    calls.push({ id, admin, approve });
    return { request: { id, requesterId: 42, email: "test@example.invalid", status: approve ? "approved" : "rejected" } };
  },
  async submitAccountRequest() { throw new Error("Not used"); },
  async setAccountRequestReason() { throw new Error("Not used"); },
};
const output = await build({
  entryPoints: [fileURLToPath(new URL("./bot-account-requests.ts", import.meta.url))],
  bundle: true, platform: "node", format: "cjs", write: false, packages: "external",
  plugins: [{
    name: "test-adapters",
    setup(b) {
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "test" }));
      b.onResolve({ filter: /\/account-requests\.js$/ }, () => ({ path: "service", namespace: "test" }));
      b.onResolve({ filter: /\/logger\.js$/ }, () => ({ path: "logger", namespace: "test" }));
      b.onLoad({ filter: /.*/, namespace: "test" }, args => ({ contents:
        args.path === "service" ? "module.exports = globalThis.__accountRequestServiceTest;" :
          args.path === "logger" ? "exports.logger = {warn(){}};" :
            "exports.db={}; exports.accountRequestsTable={}; exports.suppliersTable={};",
      }));
    },
  }],
});
const mod = { exports: {} };
new Function("require", "module", "exports", output.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
mod.exports.registerAccountRequests({
  hears() {}, command() {}, on() {},
  action(pattern, handler) { handlers.push({ pattern, handler }); },
  telegram: { async sendMessage(...args) {
    if (failDelivery) throw new Error("Blocked");
    deliveries.push(args);
  } },
}, ["99"]);
async function press(data, user, type = "private") {
  const entry = handlers.find(h => h.pattern.test(data));
  await entry.handler({
    from: { id: user }, chat: { type }, match: data.match(entry.pattern),
    async answerCbQuery() {}, async editMessageReplyMarkup() {},
    async reply(...args) { replies.push(args); },
  });
}
await press("er:approve:1", 42);
await press("er:reject:1", 42);
await press("er:approve:1", 99, "group");
assert.equal(calls.length, 0, "Only administrator in private chat may review");
await press("er:approve:1", 99);
assert.equal(calls.length, 1);
assert.equal(calls[0].approve, true);
assert.match(deliveries[0][1], /test@example.invalid/);
assert.match(deliveries[0][1], /لا تجدّد الاشتراك/);
await press("er:reject:2", 99);
assert.equal(calls[1].approve, false);
assert.ok(replies.some(r => r[1]?.reply_markup.inline_keyboard[0][0].callback_data === "er:reason:2"));
failDelivery = true;
await press("er:approve:3", 99);
assert.match(replies.at(-1)[0], /تم حفظ القرار، لكن تعذر إشعار المورد/);
console.log("Account request bot tests passed: admin-only review, private chat, approval/rejection messages, optional reason, delivery failure handling.");
