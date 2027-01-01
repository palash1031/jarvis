// The brain: a small server on your computer. It passes what you said to Claude and
// streams the answer back, so your API key never has to live inside the browser.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";

const PORT = 4141;
const NORMAL = { model: "claude-opus-5-6" };
// The lightning bolt in the bar. Writes up to 2.5 times faster and costs double. Opus 5.6 can't do it, so this is 5.5.
const FAST = { model: "claude-opus-5-5", speed: "fast" };
const EFFORT = "low"; // how long Claude thinks first: low, medium, high (low is fastest)
// Goes after what you said. Without it, big requests start with up to 10 seconds of silent thinking.
// Set it to "" to feel the difference.
const HURRY = "Answer directly without deliberating.";
const HANDOFF_EFFORT = "medium"; // for writing a handoff. Nobody is watching the page change, so he can think a bit longer.
const PRICES = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 }; // dollars per million tokens, doubled when fast

const claude = new Anthropic();

const server = createServer(async (request, response) => {
  // Only a browser extension may ask questions, so websites can't spend your credits.
  // (GET is the setup page's free "are you ready?" check.)
  const isExtension = request.headers.origin?.startsWith("chrome-extension://");
  if (request.method !== "GET" && !isExtension) return response.writeHead(403).end();
  response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
  response.flushHeaders(); // pick up right away, because Chrome hangs up if it hears nothing for too long

  try {
    if (request.method === "GET") {
      await claude.models.retrieve(NORMAL.model); // free, and proves the key works
      response.write("ready");
    } else {
      await answer(JSON.parse(await readAll(request)), response);
    }
  } catch (error) {
    if (response.destroyed) return; // you kept talking, so this answer was thrown away
    console.error(error.message);
    response.write(`<error>${explain(error)}</error>`);
  }
  response.end();
});

async function answer(conversation, response, mode = conversation.isFast ? FAST : NORMAL) {
  const startedAt = performance.now();
  const seconds = () => ((performance.now() - startedAt) / 1000).toFixed(1) + "s";
  let firstWordAt;
  // A handoff is one question with its own rules. Everything else is a conversation.
  const { handoff } = conversation;
  const job = handoff
    ? { name: "Handoff", rules: "handoff-prompt.md", effort: HANDOFF_EFFORT, messages: [{ role: "user", content: toHandoff(handoff) }] }
    : { name: `"${conversation.turns.at(-1).words}"`, rules: "prompt.md", effort: EFFORT, messages: toMessages(conversation) };

  const stream = claude.beta.messages.stream({
    ...mode,
    max_tokens: 64000,
    output_config: { effort: job.effort },
    // Read fresh every time, so you can edit prompt.md or handoff-prompt.md and just try again.
    system: [{ type: "text", text: await readFile(new URL(job.rules, import.meta.url), "utf8"), cache_control: { type: "ephemeral" } }],
    messages: job.messages,
    // If Claude's safety check wrongly declines, a second model answers instead.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  }, mode === FAST ? { maxRetries: 0 } : {}); // if fast mode is full, don't wait for a spot
  response.on("close", () => stream.abort());
  stream.on("text", (text) => {
    firstWordAt ??= seconds();
    response.write(text);
  });

  try {
    const { usage, stop_reason } = await stream.finalMessage();
    if (stop_reason === "refusal") response.write("<error>I can't help with that one.</error>");
    console.log(`${job.name}  first word ${firstWordAt}, done ${seconds()}, ${cost(usage)}${usage.speed === "fast" ? " (fast)" : ""}`);
  } catch (error) {
    if (mode === NORMAL || firstWordAt || response.destroyed) throw error;
    console.log(`Fast mode didn't work, so I'm using normal speed. ${error.message}`);
    await answer(conversation, response, NORMAL);
  }
}

// Shape the conversation the way Claude expects it: you, Jarvis, you, Jarvis, you.
function toMessages({ turns, picture }) {
  return turns.flatMap(({ page, live, words, note, reply }, index) => {
    const isLatest = index === turns.length - 1;
    const content = [];
    // "cache_control" lets Claude skip re-reading everything up to here next time.
    if (page) content.push({ type: "text", text: `<page>\n${page}\n</page>`, ...(isLatest && { cache_control: { type: "ephemeral" } }) });
    if (isLatest && picture) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: picture } });
    content.push({ type: "text", text: [`Changes on the page now: ${live.join(", ") || "none"}`, words && `They said: "${words}"`, note, isLatest && words && HURRY].filter(Boolean).join("\n") });

    const messages = [{ role: "user", content }];
    if (!isLatest) messages.push({ role: "assistant", content: reply });
    return messages;
  });
}

function toHandoff({ brief, picture }) {
  const image = picture && { type: "image", source: { type: "base64", media_type: "image/jpeg", data: picture } };
  return [image, { type: "text", text: brief }].filter(Boolean);
}

function explain(error) {
  if (error instanceof Anthropic.AuthenticationError || /api ?key|auth/i.test(error.message)) return "I need a working API key in brain/.env.";
  if (error instanceof Anthropic.RateLimitError) return "Too many requests. Give me a few seconds.";
  if (error instanceof Anthropic.APIConnectionError) return "I can't reach Claude. Is the internet on?";
  if (error instanceof Anthropic.APIError) return `Claude had a problem (${error.status}). Try again.`;
  return "Something broke in the brain. Its terminal window says what.";
}

function cost(usage) {
  const total = usage.input_tokens * PRICES.input + (usage.cache_creation_input_tokens ?? 0) * PRICES.cacheWrite
    + (usage.cache_read_input_tokens ?? 0) * PRICES.cacheRead + usage.output_tokens * PRICES.output;
  return `$${((usage.speed === "fast" ? total * 2 : total) / 1_000_000).toFixed(3)}`;
}

async function readAll(request) {
  const pieces = [];
  for await (const piece of request) pieces.push(piece);
  return Buffer.concat(pieces).toString("utf8");
}

// "127.0.0.1" means only this computer can connect.
server.listen(PORT, "127.0.0.1", () => console.log(`Jarvis's brain is running on port ${PORT}. Press Ctrl+C to stop it.`));
