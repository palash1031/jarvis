// Who's using Jarvis, and how much credit they have. Only used when the brain is for everyone ("npm run accounts").
// It all lives in one file, accounts.db. Git ignores it, because it has people's email addresses in it.
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { DOLLAR } from "./prices.js";

const WELCOME = 0.5 * DOLLAR; // free for everyone who's new...
const WELCOME_PER_MONTH = 50 * DOLLAR; // ...until this much has been given away in a month
const CODE = simplify(process.env.PROMO_CODE ?? ""); // the friends code. It's in .env, because anyone can read this file
const CODE_WORTH = 2 * DOLLAR; // brings your free credit up to this much in total...
const CODE_PEOPLE = 50; // ...if you're one of the first this many people to use it
const DAY = 24 * 60 * 60 * 1000;
const ON_US = 0.5 * DOLLAR; // you don't pay when Claude won't answer or breaks off, until that has cost us this much...
const ON_US_FOR = 30 * DAY; // ...in this time
const SIGNED_IN_FOR = 90 * DAY; // a browser that isn't used for this long has to sign in again

// Something to tell the person. Any other error is a bug, and only the terminal gets to see those.
export class Problem extends Error {}

const db = new DatabaseSync(process.env.ACCOUNTS_FILE ?? new URL("accounts.db", import.meta.url), { timeout: 2000 }); // wait if a backup is reading it
db.exec(`
  pragma journal_mode = wal;

  create table if not exists people (
    id integer primary key,
    google_id text not null unique, -- an email address can change, this never does
    email text not null,
    joined_at integer not null
  ) strict;

  -- One for each browser someone signed in with. It only has a fingerprint of their key, so nobody can sign in with this file.
  create table if not exists sign_ins (
    fingerprint text primary key,
    person integer not null references people (id),
    used_at integer not null
  ) strict;

  -- Every bit of credit that came or went. Lines only ever get added. What you have left is all of your lines added up.
  create table if not exists ledger (
    id integer primary key,
    person integer not null references people (id),
    amount integer not null, -- plus is credit you got, minus is credit you used
    reason text not null,
    cost integer not null, -- what Claude charged us, even if you didn't have to pay
    once text unique, -- a name for things that may only happen once, like the welcome credit
    at integer not null
  ) strict;
  create index if not exists ledger_by_person on ledger (person, amount);
`);

// ---------- Signing in ----------

// Returns the key that this browser sends along from now on.
export function signIn({ googleId, email }) {
  const { id } = db.prepare(`
    insert into people (google_id, email, joined_at) values (?, ?, ?)
    on conflict (google_id) do update set email = excluded.email returning id
  `).get(googleId, email, Date.now());
  const key = randomBytes(32).toString("base64url");
  db.prepare("insert into sign_ins (fingerprint, person, used_at) values (?, ?, ?)").run(fingerprint(key), id, Date.now());
  return key;
}

export function signOut(key) {
  db.prepare("delete from sign_ins where fingerprint = ?").run(fingerprint(key));
}

// Returns nothing if they have to sign in first.
export function whoHas(key) {
  const found = db.prepare("select person, used_at from sign_ins where fingerprint = ?").get(fingerprint(key));
  const age = Date.now() - found?.used_at;
  if (!found || age > SIGNED_IN_FOR) return;
  if (age > DAY) db.prepare("update sign_ins set used_at = ? where fingerprint = ?").run(Date.now(), fingerprint(key));
  return found.person;
}

function fingerprint(key = "") {
  return createHash("sha256").update(key).digest("hex");
}

// ---------- Credit ----------

// What the setup page shows.
export function lookUp(person) {
  giveWelcome(person);
  const { email } = db.prepare("select email from people where id = ?").get(person);
  return { email, credit: creditOf(person) / DOLLAR, hadFreeCredit: freeCreditOf(person) > 0 };
}

// If this month's free credit is all gone, they get theirs when they look again in a later month.
function giveWelcome(person) {
  if (freeCreditOf(person) > 0) return;
  const today = new Date();
  const given = total("reason = 'welcome' and at >= ?", Date.UTC(today.getUTCFullYear(), today.getUTCMonth()));
  if (given + WELCOME > WELCOME_PER_MONTH) return console.warn("This month's free credit has all been given away.");
  add({ person, amount: WELCOME, reason: "welcome", once: `welcome ${person}` });
}

export function useCode(person, word) {
  if (!CODE || simplify(word) !== CODE) throw new Problem("That code doesn't work.");
  const reason = `code ${CODE}`;
  const more = CODE_WORTH - freeCreditOf(person);
  if (more <= 0) throw new Problem("You've used a code already.");
  const { people } = db.prepare("select count(*) as people from ledger where reason = ?").get(reason);
  if (people >= CODE_PEOPLE) throw new Problem("That code has been used up.");
  add({ person, amount: more, reason, once: `${reason} ${person}` });
}

function creditOf(person) {
  return total("person = ?", person);
}

function freeCreditOf(person) {
  return total("person = ? and (reason = 'welcome' or reason like 'code %')", person);
}

function total(which, value) {
  return db.prepare(`select coalesce(sum(amount), 0) as total from ledger where ${which}`).get(value).total;
}

function add({ person, amount, reason, cost = 0, once = null }) {
  db.prepare("insert into ledger (person, amount, reason, cost, once, at) values (?, ?, ?, ?, ?, ?)")
    .run(person, amount, reason, cost, once, Date.now());
}

function simplify(word) {
  return String(word).trim().toLowerCase();
}

// ---------- The meter ----------

const running = new Map(); // person → what each of the answers being written for them has cost so far

// What someone can still spend. Answers that are being written right now count too.
export function creditLeft(person) {
  return [...(running.get(person) ?? [])].reduce((left, costSoFar) => left - costSoFar(), creditOf(person));
}

// Works like the meter in a taxi: it runs while Claude writes, and you pay at the end.
// `costSoFar` says what the answer has cost up to now. `stop` gets called if your credit runs out on the way.
export function startMeter(person, costSoFar, stop) {
  const answers = running.get(person) ?? new Set();
  running.set(person, answers.add(costSoFar));
  const clock = setInterval(() => creditLeft(person) <= 0 && stop(), 250);
  return {
    end(cost, reason) {
      if (!answers.delete(costSoFar)) return; // it ended already, so don't charge twice
      clearInterval(clock);
      if (!answers.size) running.delete(person);
      if (cost) add({ person, amount: 0 - priceFor(person, cost, reason), reason, cost });
    },
  };
}

function priceFor(person, cost, reason) {
  let onUs = 0;
  if (["refused", "failed"].includes(reason)) {
    const { spent } = db.prepare(`
      select coalesce(sum(cost + amount), 0) as spent from ledger
      where person = ? and reason in ('refused', 'failed') and at > ?
    `).get(person, Date.now() - ON_US_FOR);
    onUs = Math.max(0, ON_US - spent);
  }
  return Math.min(Math.max(0, cost - onUs), Math.max(0, creditOf(person))); // never more than you have
}

// ---------- Not too much at once ----------

let counts = new Map(); // who → how often they asked in this minute
setInterval(() => (counts = new Map()), 60_000).unref();

export function slowDown(who, mostPerMinute) {
  const count = (counts.get(who) ?? 0) + 1;
  counts.set(who, count);
  if (count > mostPerMinute) throw new Problem("That's a lot at once. Give me a minute.");
}

const open = new Map(); // person → how many of their questions are open right now

// Claude has a limit for all of us together, so nobody gets to use it up alone. And until he's done, we only guess what
// an answer costs and how much memory it needs. With a few at a time, neither can get out of hand.
export function letIn(person, response) {
  slowDown(person, 40);
  const others = open.get(person) ?? 0;
  if (others >= 5) throw new Problem("That's a lot at once. Give me a minute.");
  open.set(person, others + 1);
  response.on("close", () => open.set(person, open.get(person) - 1));
}
