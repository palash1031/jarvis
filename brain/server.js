// The brain: a small server. It passes what you said to Claude and streams the answer back,
// so the API key never has to live inside the browser.
//   npm start          just for you, on your own API key. Then change BRAIN in ../extension/brain.js too
//   npm run accounts   for everyone: people sign in with Google and use up their credit
//   npm run deploy     the same, but on your server on the internet (see ../deploy/deploy.js)
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import Anthropic from "@anthropic-ai/sdk";
import { DOLLAR, costOf, startBill, tokensFor } from "./prices.js";

const PORT = Number(process.env.PORT) || 4141;
const NORMAL = { model: "claude-opus-5-6" };
// The lightning bolt in the bar. Writes up to 2.5 times faster and costs double. Opus 5.6 can't do it, so this is 5.5.
const FAST = { model: "claude-opus-5-5", speed: "fast" };
const EFFORT = "low"; // how long Claude thinks first: low, medium, high (low is fastest)
// Goes after what you said. Without it, big requests start with up to 10 seconds of silent thinking.
// Set it to "" to feel the difference.
const HURRY = "Answer directly without deliberating.";
const HANDOFF_EFFORT = "medium"; // for writing a handoff. Nobody is watching the page change, so it can think a bit longer.
const LONGEST_ANSWER = 64000; // tokens
const SHORTEST_ANSWER = 1500; // if your credit can't pay for this many tokens, it has run out

// Without "--just-me" people have to sign in, so a brain on the internet can't be open to everyone by accident.
const accounts = process.argv.includes("--just-me") ? undefined : await import("./accounts.js");
const google = accounts && (await import("./google.js"));
const isForYou = (error) => accounts && error instanceof accounts.Problem; // the message is meant for the person
const claude = new Anthropic();

const server = createServer(async (request, response) => {
  response.setHeader("connection", "close"); // a line that's kept open sometimes closes just when the next question comes in
  // Only a browser extension may ask questions, so websites can't spend your credits.
  // (GET is the setup page's free "are you ready?" check.)
  const { origin } = request.headers;
  const isExtension = origin?.startsWith("chrome-extension://");
  if (request.method !== "GET" && !isExtension) return response.writeHead(403).end();
  // On the internet, Chrome first asks whether an extension may come in and bring its key. It remembers the answer for 2 hours.
  if (isExtension) response.setHeader("access-control-allow-origin", origin);
  if (request.method === "OPTIONS") return response.writeHead(204, { "access-control-allow-headers": "authorization", "access-control-max-age": 7200 }).end();
  const isDesk = accounts && request.method === "POST" && request.url !== "/";
  response.writeHead(200, { "content-type": isDesk ? "application/json" : "text/plain; charset=utf-8" });
  response.flushHeaders(); // pick up right away, because Chrome hangs up if it hears nothing for too long
  const phone = new AbortController();
  response.on("close", () => phone.abort()); // you hung up, because you kept talking or closed the page

  try {
    accounts?.slowDown(request.headers["x-forwarded-for"] ?? request.socket.remoteAddress, 200);
    if (isDesk) {
      response.write(JSON.stringify(await DESK[request.url](await readJson(request, 10_000), request)));
    } else if (request.method === "GET") {
      if (!accounts) await claude.models.retrieve(NORMAL.model); // free, and proves the key works
      response.write(accounts ? "sign in" : "ready");
    } else {
      const person = accounts && whoAsks(request);
      accounts?.letIn(person, response);
      await answer(await readJson(request, 3_000_000), { response, phone, person }); // that's more than Claude can read at once
    }
  } catch (error) {
    if (response.destroyed) return; // you kept talking, so this answer was thrown away
    if (!isForYou(error)) console.error(error.message);
    response.write(isDesk ? JSON.stringify({ error: explain(error) }) : `<error>${explain(error)}</error>`);
  }
  response.end();
});

// ---------- Accounts ----------

// What the setup page can ask for, when people have to sign in.
const DESK = {
  // Signing in takes two visits: one for Google's address, and one with the code Google gave you.
  "/sign-in": async ({ proof, code, secret }, request) => {
    const back = `${request.headers.origin.replace("chrome-extension:", "https:")}.chromiumapp.org/`; // Chrome catches this address
    if (!code) return { address: google.whereToSignIn(back, proof) };
    const key = accounts.signIn(await google.whoSignedIn(back, code, secret));
    return { key, ...accounts.lookUp(accounts.whoHas(key)) };
  },
  "/account": (_, request) => {
    const person = accounts.whoHas(keyOf(request));
    return person ? accounts.lookUp(person) : {};
  },
  "/code": ({ word }, request) => {
    const person = whoAsks(request);
    accounts.slowDown(`code ${person}`, 5); // so nobody can guess it by trying them all
    accounts.useCode(person, word);
    return accounts.lookUp(person);
  },
  "/sign-out": (_, request) => {
    accounts.signOut(keyOf(request));
    return {};
  },
};

function whoAsks(request) {
  const person = accounts.whoHas(keyOf(request));
  if (!person) throw new accounts.Problem("Sign in first. Click here.");
  return person;
}

function keyOf(request) {
  return request.headers.authorization?.replace("Bearer ", "");
}

// ---------- Answering ----------

// Until the meter is running, nothing in here may wait. Otherwise many big questions could pile up in memory.
async function answer(conversation, call, mode = conversation.isFast ? FAST : NORMAL, triesLeft = 2) {
  const { response, phone, person } = call;
  const startedAt = performance.now();
  const seconds = () => ((performance.now() - startedAt) / 1000).toFixed(1) + "s";
  let firstWordAt;
  // A handoff is one question with its own rules. Everything else is a conversation.
  const { handoff } = conversation;
  const job = handoff
    ? { name: "Handoff", rules: "handoff-prompt.md", effort: HANDOFF_EFFORT, messages: [{ role: "user", content: toHandoff(handoff) }] }
    : { name: `"${conversation.turns.at(-1).words}"`, rules: "prompt.md", effort: EFFORT, messages: toMessages(conversation) };

  const name = accounts ? `Person ${person}` : job.name; // what other people say is none of our business
  const question = {
    ...mode,
    max_tokens: LONGEST_ANSWER,
    output_config: { effort: job.effort },
    // Read fresh every time, so you can edit prompt.md or handoff-prompt.md and just try again.
    system: [{ type: "text", text: readFileSync(new URL(job.rules, import.meta.url), "utf8"), cache_control: { type: "ephemeral" } }],
    messages: job.messages,
    // If Claude's safety check wrongly declines, a second model answers instead.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };
  if (phone.signal.aborted) return; // you hung up before we even asked

  const bill = startBill(question);
  let ranOut;
  let meter;
  if (accounts) {
    // Claude may write as much as your credit can pay for. If other answers use it up in the meantime, the meter stops this one.
    question.max_tokens = Math.min(LONGEST_ANSWER, tokensFor(accounts.creditLeft(person) - bill.soFar(), question));
    if (question.max_tokens < SHORTEST_ANSWER) {
      if (mode === FAST) return answer(conversation, call, NORMAL); // that costs half
      throw new accounts.Problem("You're out of credit. Click here.");
    }
    ranOut = new accounts.Problem("You ran out of credit halfway through that one. Click here.");
    meter = accounts.startMeter(person, bill.soFar, () => phone.abort(ranOut));
  }

  try {
    const stream = claude.beta.messages.stream(question, {
      signal: phone.signal,
      maxRetries: 0, // trying again happens below, where the meter has stopped
    });
    bill.listen(stream);
    stream.on("text", (text) => {
      firstWordAt ??= seconds();
      response.write(text);
    });

    const message = await stream.finalMessage();
    const { usage, stop_reason } = message;
    const cost = costOf(message);
    meter?.end(cost, stop_reason === "refusal" ? "refused" : handoff ? "handoff" : "answer");
    if (stop_reason === "refusal") response.write("<error>I can't help with that one.</error>");
    if (stop_reason === "max_tokens" && question.max_tokens < LONGEST_ANSWER) response.write(`<error>${ranOut.message}</error>`);
    console.log(`${name}  first word ${firstWordAt}, done ${seconds()}, ${inDollars(cost)}${usage.speed === "fast" ? " (fast)" : ""}`);
  } catch (error) {
    const wasStopped = phone.signal.aborted; // you hung up, or your credit ran out
    const cost = wasStopped || bill.hasStarted() ? bill.soFar() : 0;
    meter?.end(cost, wasStopped ? "thrown away" : "failed");
    if (wasStopped) console.log(`${name}  thrown away after ${seconds()}, about ${inDollars(cost)}`);
    if (ranOut && phone.signal.reason === ranOut) throw ranOut;
    if (wasStopped || firstWordAt) throw error;
    if (mode === FAST) {
      console.log(`Fast mode didn't work, so I'm using normal speed. ${error.message}`);
      return answer(conversation, call, NORMAL);
    }
    // Claude may just be busy. Then it's worth trying again, unless it says it'll take long.
    const isBusy = error instanceof Anthropic.APIConnectionError || error.status === 429 || error.status >= 500;
    const pause = Number(error.headers?.get("retry-after") ?? 1); // seconds
    if (!isBusy || !triesLeft || pause > 10) throw error;
    await wait(pause * 1000, undefined, { signal: phone.signal });
    return answer(conversation, call, NORMAL, triesLeft - 1);
  }
}

// Shape the conversation the way Claude expects it: you, Nara, you, Nara, you.
function toMessages({ turns, picture }) {
  return turns.flatMap(({ page, live, words, note, reply }, index) => {
    const isLatest = index === turns.length - 1;
    const content = [];
    // "cache_control" lets Claude skip re-reading everything up to here next time.
    if (page) content.push({ type: "text", text: `<page>\n${page}\n</page>`, ...(isLatest && { cache_control: { type: "ephemeral" } }) });
    if (isLatest && picture) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: picture } });
    content.push({ type: "text", text: [`Changes on the page now: ${live.join(", ") || "none"}`, words && `They said: "${words}"`, note, isLatest && words && HURRY].filter(Boolean).join("\n") });

    const messages = [{ role: "user", content }];
    if (!isLatest) messages.push({ role: "assistant", content: String(reply) });
    return messages;
  });
}

function toHandoff({ brief, picture }) {
  const image = picture && { type: "image", source: { type: "base64", media_type: "image/jpeg", data: picture } };
  return [image, { type: "text", text: brief }].filter(Boolean);
}

function explain(error) {
  if (isForYou(error)) return error.message;
  if (error instanceof Anthropic.RateLimitError) return "Too many requests. Give me a few seconds.";
  if (accounts) return "Something's wrong on my side. Try again in a minute."; // the terminal says what
  if (error instanceof Anthropic.AuthenticationError || /api ?key|auth/i.test(error.message)) return "I need a working API key in brain/.env.";
  if (error instanceof Anthropic.APIConnectionError) return "I can't reach Claude. Is the internet on?";
  if (error instanceof Anthropic.APIError) return `Claude had a problem (${error.status}). Try again.`;
  return "Something broke in the brain. Its terminal window says what.";
}

function inDollars(money) {
  return `$${(money / DOLLAR).toFixed(3)}`;
}

async function readJson(request, mostBytes) {
  const pieces = [];
  let size = 0;
  for await (const piece of request) {
    size += piece.length;
    if (size > mostBytes) throw new Error(`Someone sent more than ${mostBytes} bytes.`); // this also hangs up on them
    pieces.push(piece);
  }
  await wait(1); // if you've hung up in the meantime, this is when we notice
  try {
    return JSON.parse(Buffer.concat(pieces).toString("utf8"));
  } catch {
    throw new Error("Someone sent something that isn't JSON."); // the original error quotes what they sent
  }
}

// "127.0.0.1" means only this computer can connect.
server.listen(PORT, "127.0.0.1", () => console.log(`Nara's brain is running on port ${PORT}${accounts ? ", and people have to sign in" : ""}. Press Ctrl+C to stop it.`));
// This is how the server says that a new version has taken over. No new questions then, but finish the answers that are being written.
process.on("SIGTERM", () => server.close(() => process.exit()));
