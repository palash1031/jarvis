import { createHash } from "node:crypto";

// What Claude charges. Money is counted in billionths of a dollar: whole numbers, so nothing gets rounded away.
export const DOLLAR = 1_000_000_000;

// Dollars per million tokens (https://platform.claude.com/docs/en/about-claude/pricing). Fast mode doubles all of them.
const OPUS = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 }; // 5.6 and 5.5
const OLDER = { input: 5, cacheWrite: 6.25, cacheRead: 0.5, output: 25 }; // only step in when the safety check declines

function price({ input = 0, cacheWrite = 0, cacheRead = 0, output = 0 }, model, isFast) {
  const prices = /^claude-opus-5-[56]/.test(model) ? OPUS : OLDER;
  const total = input * prices.input + cacheWrite * prices.cacheWrite + cacheRead * prices.cacheRead + output * prices.output;
  return Math.round(total * (isFast ? 2 : 1) * (DOLLAR / 1_000_000));
}

// How much Claude can write for this much money.
export function tokensFor(money, { model, speed }) {
  return Math.floor(money / price({ output: 1 }, model, speed === "fast"));
}

// ---------- The real cost, from Claude's own count ----------

// If Claude declines before it has written anything, that's free, unless it was about one of these.
const CHARGED_ANYWAY = ["bio", "frontier_llm", "reasoning_extraction"];

// Usually there's one attempt. If Claude declines and a second model steps in, each of them has its own line in `iterations`.
export function costOf({ model, usage, content, stop_reason, stop_details }) {
  const attempts = usage.iterations?.length ? usage.iterations : [usage];
  const handovers = content.filter(({ type }) => type === "fallback");
  const reasons = [...handovers.map(({ trigger }) => trigger?.category), stop_details?.category]; // why each of them declined
  return attempts.reduce((sum, attempt, index) => {
    const declined = stop_reason === "refusal" || index < attempts.length - 1;
    if (declined && !attempt.output_tokens && !CHARGED_ANYWAY.includes(reasons.at(index - attempts.length))) return sum;
    return sum + price({
      input: attempt.input_tokens,
      cacheWrite: attempt.cache_creation_input_tokens ?? 0,
      cacheRead: attempt.cache_read_input_tokens ?? 0,
      output: attempt.output_tokens,
    }, attempt.model ?? model, usage.speed === "fast");
  }, 0);
}

// ---------- What an answer has cost so far ----------

// Claude says how much it read when it starts, and how much it wrote when it's done. Until then, this guesses.
const BYTES_PER_TOKEN = 2; // in page outlines and answers. Real ones came to between 1.9 and 2.4
const TOKENS_PER_PICTURE = 1500;
const TOKENS_PER_SECOND = 150; // it can also think in silence, and that costs the same as writing
const FAST_IS_FASTER = 2.5;

export function startBill(question) {
  const askedAt = performance.now();
  const guess = guessReading(question);
  let { model } = question;
  let isFast = question.speed === "fast";
  let reading = price(guess, model, isFast);
  let startedAt;
  let firstWordAt;
  let written = 0; // bytes

  return {
    listen(stream) {
      stream.on("text", (text) => {
        firstWordAt ??= performance.now();
        written += Buffer.byteLength(text);
      });
      stream.on("streamEvent", ({ type, message }) => {
        if (type !== "message_start") return;
        startedAt = performance.now();
        reading = costOf(message);
        model = message.model; // a second model may have stepped in already
        isFast = message.usage.speed === "fast";
        for (const mark of guess.marks) readAt.set(mark, askedAt);
      });
    },
    hasStarted: () => Boolean(startedAt),
    soFar() {
      if (!startedAt) return reading;
      const silence = ((firstWordAt ?? performance.now()) - startedAt) / 1000;
      const thought = silence * TOKENS_PER_SECOND * (isFast ? FAST_IS_FASTER : 1);
      return reading + price({ output: thought + written / BYTES_PER_TOKEN }, model, isFast);
    },
  };
}

// What Claude read in the last 5 minutes is over 20 times cheaper to read again. It only recognizes it if a question
// starts with exactly the same, up to one of our "cache_control" marks. So this has to be just as strict, or people
// could ask about many different pages for the price of one. https://platform.claude.com/docs/en/build-with-claude/prompt-caching
const REMEMBERS_FOR = 5 * 60 * 1000; // milliseconds
const LOOKS_BACK = 20; // blocks, counted from the last mark
const readAt = new Map(); // fingerprint of everything up to a mark → when Claude last read that
const remembers = (fingerprint) => performance.now() - readAt.get(fingerprint) < REMEMBERS_FOR;
setInterval(() => { for (const mark of readAt.keys()) if (!remembers(mark)) readAt.delete(mark); }, 60_000).unref();

function guessReading({ model, speed, system, messages }) {
  const blocks = [...system, ...messages.flatMap(({ content }) => content)];
  const lastMark = blocks.findLastIndex((block) => block.cache_control);
  const everything = createHash("sha256").update(`${model} ${speed}`);
  const marks = [];
  let tokens = 0;
  let untilMark = 0;
  let cacheRead = 0;
  blocks.forEach((block, index) => {
    tokens += block.type === "image" ? TOKENS_PER_PICTURE : Buffer.byteLength(block.text ?? block) / BYTES_PER_TOKEN;
    if (index > lastMark) return; // it won't remember the rest
    untilMark = tokens;
    everything.update(JSON.stringify([block.type, block.text ?? block]));
    if (!block.cache_control && index <= lastMark - LOOKS_BACK) return;
    const fingerprint = everything.copy().digest("hex");
    if (remembers(fingerprint)) cacheRead = tokens;
    if (block.cache_control) marks.push(fingerprint);
  });
  return { input: tokens - untilMark, cacheWrite: untilMark - cacheRead, cacheRead, marks };
}
