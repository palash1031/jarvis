// Puts the brain on your server, or updates it. In the brain folder: npm run deploy
// It sends over what you've committed, plus your settings in deploy/.env. Then server.sh takes care of the rest over there.
import { execFileSync, spawnSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { parseEnv } from "node:util";

const PROJECT = `${import.meta.dirname}/..`;
const git = (...words) => execFileSync("git", words, { cwd: PROJECT, maxBuffer: 1e8 });

function stop(problem) {
  console.error(problem);
  process.exit(1);
}

// ---------- 1. Is everything there? ----------

if (!existsSync(`${PROJECT}/deploy/.env`)) stop("First copy deploy/.env.example to deploy/.env and fill it in.");
const settings = parseEnv(readFileSync(`${PROJECT}/deploy/.env`, "utf8"));
const empty = Object.keys(parseEnv(readFileSync(`${PROJECT}/deploy/.env.example`, "utf8"))).filter((name) => !settings[name]);
if (empty.length) stop(`Fill in ${empty.join(", ")} in deploy/.env first.`);
const { SERVER, ADDRESS } = settings;
if (!/^[a-z0-9.-]+$/i.test(ADDRESS)) stop("ADDRESS in deploy/.env should be just the name, like nara.example.com.");

// The address has to lead to your server, or it can't get a certificate for HTTPS.
const whereIs = (name) => lookup(name, { family: 4 }).then(({ address }) => address, () => undefined);
const ip = await whereIs(SERVER.split("@").at(-1));
if (!ip) stop("SERVER in deploy/.env should look like root@203.0.113.5.");
if ((await whereIs(ADDRESS)) !== ip) stop(`${ADDRESS} doesn't lead to your server yet. In the settings of your domain, give it an "A" record with ${ip}. If you just did that, try again in a few minutes.`);

// Only what's committed goes along, so you can always look up what's running.
const changes = git("status", "--porcelain", "brain", "deploy").toString();
if (changes) stop(`Commit these changes first:\n${changes}`);

// ---------- 2. Send it ----------

console.log(`Sending "${git("log", "-1", "--format=%s").toString().trim()}" to ${SERVER}.`);
const parcel = git("archive", "--prefix=deploy/", "--add-file=deploy/.env", "--prefix=", "HEAD", "brain", "deploy");
const unpack = `folder=$(mktemp -d) && tar -x -C $folder && bash $folder/deploy/server.sh ${ADDRESS}`;
const { status } = spawnSync("ssh", ["-o", "StrictHostKeyChecking=accept-new", SERVER, unpack], { input: parcel, stdio: ["pipe", "inherit", "inherit"] });
if (status !== 0) stop("That didn't work.");

// ---------- 3. Can people reach it? ----------

for (let tries = 0; tries < 30; tries++) {
  const answer = await fetch(`https://${ADDRESS}`, { signal: AbortSignal.timeout(5000) }).then((response) => response.text(), () => "");
  if (answer === "sign in") {
    console.log(`Nara's brain is online at https://${ADDRESS}`);
    process.exit();
  }
  await wait(2000);
}
stop(`The brain is running, but https://${ADDRESS} doesn't work yet. To see why: ssh ${SERVER} journalctl -u caddy -n 20`);
