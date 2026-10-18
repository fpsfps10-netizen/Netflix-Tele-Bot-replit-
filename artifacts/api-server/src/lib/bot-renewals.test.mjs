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
      orderBy() { return query; },
      limit() { return query; },
      offset() { return query; },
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
  stdin: {
    contents: 'export * from "./bot-renewals.ts"; export * from "./bot-renewal-requests.ts";',
    resolveDir: fileURLToPath(new URL("./", import.meta.url)), loader: "ts",
  },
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

const requestHandlers = [];
let failDelivery = false;
let requestTextHandler;
let completedRequestText = "";
const testBotId = 777;
module.exports.registerRenewalRequests({
  hears() {}, command() {},
  on(_event, handler) { requestTextHandler = handler; },
  action(pattern, handler) { requestHandlers.push({ pattern, handler }); },
  telegram: { async sendMessage(...args) {
    if (failDelivery) throw new Error("Delivery unavailable");
    notifications.push(args);
  } },
}, ["99"], "https://wa.me/10000000000");
async function request(data, user = 123, chatType = "private") {
  const replies = [];
  const handler = requestHandlers.find(({ pattern }) =>
    typeof pattern === "string" ? pattern === data : pattern.test(data));
  assert.ok(handler);
  await handler.handler({
    from: { id: user, first_name: "Test requester", username: "example" },
    chat: { type: chatType },
    botInfo: { id: testBotId },
    callbackQuery: { message: { text: completedRequestText, from: { id: testBotId } } },
    match: typeof handler.pattern === "string" ? undefined : data.match(handler.pattern),
    async answerCbQuery() {},
    async reply(...args) { replies.push(args); },
  });
  return replies;
}
reset();
const direct = await request("rr:open:s:123");
assert.ok(direct[0][1].reply_markup.inline_keyboard[0][0].url.startsWith("https://wa.me/"),
  "WhatsApp must be immediately available without any input");
assert.equal(direct[0][1].reply_markup.force_reply, undefined);
const initial = await request("rr:details");
assert.match(initial[0][0], /أرسل إيميل Netflix/);
assert.ok(initial[0][1].reply_markup.force_reply);
async function enter(text, prompt, fromBot = true) {
  const replies = [];
  let passedThrough = false;
  await requestTextHandler({
    from: { id: 123 }, chat: { type: "private" }, botInfo: { id: testBotId },
    message: { text, reply_to_message: { text: prompt, from: { id: fromBot ? testBotId : 123 } } },
    async reply(...args) { replies.push(args); },
  }, async () => { passedThrough = true; });
  return { replies, passedThrough };
}
const invalidEmail = await enter("not-an-email", initial[0][0]);
assert.match(invalidEmail.replies[0][0], /صيغة الإيميل غير صحيحة/);
const emailStep = await enter(" NEW@Example.invalid ", initial[0][0]);
assert.match(emailStep.replies[0][0], /أرسل اسم بروفايل Netflix/);
assert.equal(emailStep.replies[0][1].reply_markup.inline_keyboard, undefined, "No send options before profile");
const blankProfile = await enter("   ", emailStep.replies[0][0]);
assert.match(blankProfile.replies[0][0], /اسم البروفايل المدخل: غير مذكور/);
assert.ok(blankProfile.replies[0][1].reply_markup.inline_keyboard[0][0].url);
const skippedEmail = await enter("تخطي", initial[0][0]);
const onlyProfile = await enter("Kids", skippedEmail.replies[0][0]);
assert.match(onlyProfile.replies[0][0], /الإيميل المدخل: غير مذكور/);
assert.match(onlyProfile.replies[0][0], /اسم البروفايل المدخل: Kids/);
const skippedBoth = await enter("تخطي", skippedEmail.replies[0][0]);
assert.ok(skippedBoth.replies[0][1].reply_markup.inline_keyboard[0][0].url);
const multilineProfile = await enter("first\nsecond", emailStep.replies[0][0]);
assert.match(multilineProfile.replies[0][0], /سطر واحد/);
assert.equal((await enter("1", emailStep.replies[0][0], false)).passedThrough, true);
assert.equal((await enter("/start", emailStep.replies[0][0])).passedThrough, true);
const completed = await enter("بروفايل العائلة", emailStep.replies[0][0]);
const options = completed.replies;
completedRequestText = options[0][0];
const buttons = options[0][1].reply_markup.inline_keyboard.flat();
assert.equal(buttons.length, 3);
assert.equal(buttons[1].callback_data, "rr:send:s:123");
const waText = new URL(buttons[0].url).searchParams.get("text");
assert.match(waText, /بروفايل العائلة/);
assert.match(waText, /new@example.invalid/);
assert.match(waText, /2020-01-01/);
await request("rr:send:s:123");
assert.equal(notifications.length, 1);
assert.equal(notifications[0][0], "99");
assert.match(notifications[0][1], /بروفايل العائلة/);
assert.match(notifications[0][1], /new@example.invalid/);
assert.equal(state.sub.email, "test@example.invalid", "Entered details must not overwrite stored subscription");
assert.equal(state.sub.profileName, "Profile 2");
assert.equal(writes, 0, "Request must never extend subscription");
await request("rr:send:s:123");
assert.equal(notifications.length, 1, "Immediate repeated request is suppressed");
await request("rr:send:s:124");
assert.equal(notifications.length, 1, "Customer cannot request another subscription");
reset();
const supplierOptions = await request("rr:open:a:1", 42);
assert.match(supplierOptions[0][0], /account@example.invalid/);
assert.match(supplierOptions[0][0], /Profile 2/);
failDelivery = true;
const failed = await request("rr:send:a:1", 42);
assert.match(failed[0][0], /تعذر إيصال/);
failDelivery = false;
await request("rr:send:a:1", 42);
assert.equal(notifications.length, 1, "Failed delivery must allow retry");
reset(); state.account.supplierId = 8;
await request("rr:send:a:1", 42);
assert.equal(notifications.length, 0, "Supplier cannot request another supplier's account");
await request("rr:send:s:123", 123, "group");
assert.equal(notifications.length, 0, "Requests only work in private chats");
completedRequestText = "";
await request("rr:send:s:125", 125);
assert.equal(notifications.length, 1, "Telegram requests also work without optional fields");
assert.match(notifications[0][1], /الإيميل المدخل: غير مذكور/);
console.log("Renewal request tests passed: both channels, details, customer/supplier ownership, failure/retry, cooldown, no date changes.");