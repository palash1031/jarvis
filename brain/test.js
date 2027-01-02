// Checks the rules about money, with a pretend Claude. It costs nothing: run "npm test".
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { text } from "node:stream/consumers";
import { setTimeout as wait } from "node:timers/promises";

const folder = mkdtempSync(`${tmpdir()}/nara-test-`);
Object.assign(process.env, { ACCOUNTS_FILE: `${folder}/accounts.db`, PROMO_CODE: "For-Friends" });
const accounts = await import("./accounts.js");
const { DOLLAR, costOf, startBill } = await import("./prices.js");

// ---------- A pretend Claude, and the real brain talking to it ----------

// It reads 10,000 tokens (4 cents) and writes 1,000 (2 cents), unless the words you say are in here.
const TRICKS = {
  refuse: { stop_reason: "refusal", writes: 20_000 },
  write: { writes: 60_000 },
  think: { reads: 24_000, thinks: 30_000 }, // milliseconds
  hesitate: { startsAfter: 30_000 },
  "take a second": { thinks: 1000 },
  "busy once": { turnsAway: 1 },
  "busy all day": { turnsAway: 100 },
};
const questions = [];
const claude = createServer(async (request, response) => {
  const question = JSON.parse(await text(request));
  questions.push(question);
  const words = question.messages.at(-1).content.at(-1).text;
  const trick = Object.entries(TRICKS).find(([word]) => words.includes(word))?.[1] ?? {};
  const { stop_reason = "end_turn", reads = 10_000, writes = 1000, thinks = 0, startsAfter = 0 } = trick;
  if (words.includes("break") || (question.speed === "fast" && words.includes("full"))) return response.writeHead(400).end("{}");
  if (trick.turnsAway-- > 0) return response.writeHead(529, { "retry-after": "0.3" }).end("{}");

  const send = (type, more) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
  const usage = { input_tokens: reads, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1, speed: question.speed };
  await wait(startsAfter, undefined, { ref: false });
  response.writeHead(200, { "content-type": "text/event-stream" });
  send("message_start", { message: { id: "1", type: "message", role: "assistant", model: question.model, content: [], stop_reason: null, usage } });
  await wait(thinks, undefined, { ref: false });
  send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Done. ".repeat(50) } });
  send("content_block_stop", { index: 0 });
  const output_tokens = Math.min(writes, question.max_tokens);
  send("message_delta", { delta: { stop_reason: output_tokens < writes ? "max_tokens" : stop_reason }, usage: { output_tokens } });
  send("message_stop");
  response.end();
}).listen(0, "127.0.0.1");
await once(claude, "listening");

const PORT = 4171; // never 4141, because that's where your own brain runs
const brain = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.js"], {
  cwd: import.meta.dirname,
  env: { ...process.env, PORT, ANTHROPIC_API_KEY: "pretend", ANTHROPIC_BASE_URL: `http://127.0.0.1:${claude.address().port}`, GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "x" },
});
let terminal = "";
for (const output of [brain.stdout, brain.stderr]) output.on("data", (piece) => (terminal += piece));
await once(brain.stdout, "data");

after(() => {
  brain.kill("SIGKILL");
  claude.close();
  claude.closeAllConnections();
  rmSync(folder, { recursive: true });
});

const ledger = new DatabaseSync(process.env.ACCOUNTS_FILE, { readOnly: true });
let people = 0;
function newPerson() {
  const key = accounts.signIn({ googleId: `google-${++people}`, email: `${people}@example.com` });
  const person = accounts.whoHas(key);
  return {
    key,
    person,
    look: () => accounts.lookUp(person),
    credit: () => Number(accounts.lookUp(person).credit.toFixed(4)),
    cost: () => ledger.prepare("select sum(cost) as cost from ledger where person = ?").get(person).cost / DOLLAR, // what Claude charged us
  };
}

async function ask({ key } = {}, words, { isFast, signal, page = "A page", before = [] } = {}) {
  const response = await fetch(`http://127.0.0.1:${PORT}`, {
    method: "POST",
    headers: { origin: "chrome-extension://test", ...(key && { authorization: `Bearer ${key}` }) },
    body: JSON.stringify({ turns: [...before, { words, page, live: [] }], isFast }),
    signal,
  });
  return response.text();
}

// ---------- Free credit ----------

test("the free 50 cents stop at $50 a month, and come back the month after", () => {
  mock.method(console, "warn", () => {});
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2020, 0, 31) });
  const january = Array.from({ length: 101 }, newPerson);
  assert.equal(january.filter((person) => person.credit() === 0.5).length, 100);
  assert.deepEqual(january.at(-1).look(), { email: january.at(-1).look().email, credit: 0, hadFreeCredit: false });
  mock.timers.setTime(Date.UTC(2020, 1, 1));
  assert.equal(january.at(-1).credit(), 0.5);
  mock.timers.reset();
});

test("everyone new gets 50 cents, once", () => {
  const ann = newPerson();
  assert.equal(ann.credit(), 0.5);
  assert.equal(ann.credit(), 0.5);
  const again = accounts.signIn({ googleId: `google-${people}`, email: "new-address@example.com" });
  assert.equal(accounts.whoHas(again), ann.person);
  assert.deepEqual(ann.look(), { email: "new-address@example.com", credit: 0.5, hadFreeCredit: true });
});

test("the code brings free credit up to $2, once each, for the first 50 people", () => {
  const friends = Array.from({ length: 51 }, newPerson);
  assert.throws(() => accounts.useCode(friends[0].person, "for friends"), /doesn't work/);
  assert.equal(friends[0].credit(), 0.5);
  for (const { person } of friends.slice(0, 50)) accounts.useCode(person, " for-FRIENDS ");
  assert.deepEqual(new Set(friends.slice(0, 50).map((friend) => friend.credit())), new Set([2]));
  assert.throws(() => accounts.useCode(friends[0].person, "for-friends"), /already/);
  assert.throws(() => accounts.useCode(friends[50].person, "for-friends"), /used up/);
  assert.equal(friends[50].credit(), 0.5);
});

// ---------- Paying ----------

test("you pay what Claude counted", async () => {
  const ben = newPerson();
  ben.credit();
  assert.match(await ask(ben, "make it blue"), /Done/);
  assert.equal(ben.credit(), 0.44);
});

test("fast costs double, and if fast is full or too expensive you get the normal answer", async () => {
  const cleo = newPerson();
  cleo.credit();
  await ask(cleo, "make it blue", { isFast: true });
  assert.equal(cleo.credit(), 0.38);
  assert.match(await ask(cleo, "it's full", { isFast: true }), /Done/);
  assert.equal(cleo.credit(), 0.32);
  assert.match(await ask(cleo, "make it blue", { isFast: true, page: "x".repeat(80_000) }), /Done/); // about 20 cents to read, or 40 for fast
  assert.equal(questions.at(-1).speed, undefined);
});

test("an answer you hang up on costs what Claude read and thought until then", async () => {
  const dan = newPerson();
  dan.credit();
  await assert.rejects(ask(dan, "think", { signal: AbortSignal.timeout(400) }));
  await wait(100);
  assert.ok(dan.credit() < 0.404 && dan.credit() > 0.4, `${dan.credit()} left`); // reading was 9.6 cents
});

test("Claude can think in silence, and that costs the same as writing", () => {
  let now = 1000;
  const clock = mock.method(performance, "now", () => now);
  const stream = new EventEmitter();
  const bill = startBill({ model: "claude-opus-5-6", system: [], messages: [] });
  bill.listen(stream);
  stream.emit("streamEvent", { type: "message_start", message: { model: "claude-opus-5-6", content: [], usage: { input_tokens: 0, output_tokens: 0 } } });
  now += 10_000;
  assert.equal(bill.soFar(), 0.03 * DOLLAR); // 10 seconds, 150 tokens in each
  stream.emit("text", "x".repeat(2000));
  now += 60_000;
  assert.equal(bill.soFar(), 0.05 * DOLLAR); // and now only what it writes, however slow it is
  clock.mock.restore();
});

test("if you hang up before Claude starts, a page only counts as read before if it's exactly the same", async () => {
  const jo = newPerson();
  jo.credit();
  const page = (letter) => letter.repeat(60_000); // about 15 cents to read
  await ask(jo, "make it blue", { page: page("a") });
  assert.equal(jo.credit(), 0.44);
  const giveUp = async (options) => {
    await ask(jo, "hesitate", { signal: AbortSignal.timeout(300), ...options }).catch(() => {});
    await wait(100);
  };
  await giveUp({ before: [{ words: "make it blue", page: page("a"), live: [], reply: "Done." }] });
  assert.ok(jo.credit() > 0.42, `${jo.credit()} left after the same page`);

  const asked = questions.length;
  await Promise.all(["b", "c", "d", "e"].map((letter) => giveUp({ page: page(letter) })));
  assert.equal(questions.length - asked, 2); // that's all these 43 cents can pay for
  assert.ok(jo.credit() < 0.14, `${jo.credit()} left after the others`);
});

test("you don't pay when Claude refuses or breaks, until that has cost 50 cents", async () => {
  const eve = newPerson();
  eve.credit();
  assert.match(await ask(eve, "break this"), /<error>Something's wrong on my side/);
  assert.match(await ask(eve, "refuse this"), /<error>I can't help with that one/); // this costs 44 cents
  assert.equal(eve.credit(), 0.5);
  await ask(eve, "refuse this");
  assert.equal(eve.credit(), 0.12);
});

// The numbers come from Claude's own example: https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/pricing
test("declined answers cost what Claude charges for them", () => {
  const declined = { model: "claude-opus-5-5", input_tokens: 20_000, output_tokens: 0 };
  const answered = { model: "claude-opus-4-8", input_tokens: 20_000, output_tokens: 1000 };
  const handover = (category) => ({ type: "fallback", trigger: { type: "refusal", category } });
  const secondModel = (first, category) => costOf({ model: answered.model, stop_reason: "end_turn", content: [handover(category)], usage: { ...answered, iterations: [first, answered] } }) / DOLLAR;
  assert.equal(secondModel(declined, "cyber"), 0.125);
  assert.equal(secondModel(declined, "bio"), 0.205);
  assert.equal(secondModel({ ...declined, output_tokens: 500 }, "cyber"), 0.215);
  const nobody = (category) => costOf({ model: declined.model, stop_reason: "refusal", stop_details: { category }, content: [], usage: declined }) / DOLLAR;
  assert.equal(nobody("cyber"), 0);
  assert.equal(nobody("reasoning_extraction"), 0.08);
});

test("if Claude is busy the brain tries again, and you can give up for free", async () => {
  const lou = newPerson();
  lou.credit();
  assert.match(await ask(lou, "busy once"), /Done/);
  assert.equal(lou.credit(), 0.44);
  await assert.rejects(ask(lou, "busy all day", { signal: AbortSignal.timeout(200) }));
  await wait(100);
  assert.equal(lou.credit(), 0.44);
});

test("you can't spend more than you have", async () => {
  const fay = newPerson();
  fay.credit();
  assert.match(await ask(fay, "write a book"), /<error>You ran out of credit halfway/);
  const { max_tokens } = questions.at(-1);
  assert.ok(max_tokens > 20_000 && max_tokens < 25_000, `${max_tokens} tokens`); // 50 cents, minus what it has to read first
  assert.ok(fay.credit() < 0.05);
  const asked = questions.length;
  await ask(fay, "one more"); // the last cents might pay for this one
  assert.match(await ask(fay, "and another"), /<error>You're out of credit. Click here/);
  assert.ok(questions.length <= asked + 1);
  assert.ok(fay.credit() >= 0);
});

test("not even with many answers at the same time", async () => {
  const gus = newPerson();
  gus.credit();
  const answers = await Promise.all(Array.from({ length: 15 }, () => ask(gus, "think")));
  assert.equal(answers.filter((answer) => /a lot at once/.test(answer)).length, 10);
  assert.equal(answers.filter((answer) => /You ran out of credit/.test(answer)).length, 5); // 48 cents for reading, and then they think
  assert.equal(gus.credit(), 0);
  assert.ok(gus.cost() < 0.51, `cost us ${gus.cost()}`);
});

// ---------- Staying safe ----------

test("nobody reaches Claude without signing in", async () => {
  const before = questions.length;
  assert.match(await ask({}, "hello"), /<error>Sign in first. Click here/);
  assert.match(await ask({ key: "made-up" }, "hello"), /<error>Sign in first/);
  const hal = newPerson();
  accounts.signOut(hal.key);
  assert.match(await ask(hal, "hello"), /<error>Sign in first/);
  assert.equal(questions.length, before);
});

test("asking too fast gets you a pause", async () => {
  const ida = newPerson();
  ida.credit();
  const answers = [];
  for (let i = 0; i < 45; i++) answers.push(await ask(ida, "break this"));
  assert.equal(answers.filter((answer) => /a lot at once/.test(answer)).length, 5);
});

test("what people say never shows up in the terminal", () => {
  assert.match(terminal, /Person \d+ {2}first word/);
  assert.doesNotMatch(terminal, /blue|book|think|hesitate|busy|refuse|A page|example\.com/);
});

// ---------- On the internet ----------

test("Chrome lets an extension in, and no website", async () => {
  const knock = (origin) => fetch(`http://127.0.0.1:${PORT}/account`, { method: "OPTIONS", headers: { origin } });
  const { headers } = await knock("chrome-extension://test");
  assert.equal(headers.get("access-control-allow-origin"), "chrome-extension://test");
  assert.equal(headers.get("access-control-allow-headers"), "authorization");
  const website = await knock("https://example.com");
  assert.equal(website.status, 403);
  assert.equal(website.headers.get("access-control-allow-origin"), null);
});

// This one has to come last, because it stops the brain.
test("when a new version takes over, the old one finishes its answers", async () => {
  const zoe = newPerson();
  zoe.credit();
  const answer = ask(zoe, "take a second");
  await wait(300);
  brain.kill();
  await wait(100);
  await assert.rejects(ask(zoe, "make it blue")); // the new version gets this one
  assert.match(await answer, /Done/);
  assert.deepEqual(await once(brain, "exit"), [0, null]);
  assert.equal(zoe.credit(), 0.44);
});
