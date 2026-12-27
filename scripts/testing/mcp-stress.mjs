// Load on the MCP address of a server on this machine.
//
//   node scripts/testing/mcp-stress.mjs [--url <address>] [--seconds 60] [--concurrency 50]
//     [--caller many|claude]
//
// "many" gives every call its own address, so the limit per address does not stop the run.
// "claude" sends every call from one address of the Claude group, so all share one count.
// The result measures the code on this machine, not the hosting or the production database.

import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

const CLAUDE_ADDRESS = "160.79.104.10";

// 198.18.0.0 to 198.19.255.255, the range set aside for load tests.
const LOAD_TEST_ADDRESS_COUNT = 2 * 65536;

const PROTOCOL_VERSION = "2026-07-28";

const STEP_COUNT = 4;

const SEARCH_INPUTS = [
  {},
  { q: "lomba" },
  { q: "debat" },
  { q: "esai nasional" },
  { q: "olimpiade" },
  { q: "desain" },
  { topics: ["essay"] },
  { topics: ["business", "finance"] },
  { audience: ["mahasiswa"] },
  { audience: ["sma_smk"] },
  { location: "online" },
  { location: "offline" },
  { status: "open" },
  { status: "closing" },
  { status: "all", sort: "deadline_desc" },
  { teamMin: 2, teamMax: 3 },
  { feeMax: 0 },
  { feeMax: 50000 },
  { sort: "deadline_asc", limit: 20 },
  { page: 2 },
];

const BAD_INPUT = { feeMax: 60000 };

/** True only for an address of this machine. */
export const isLocalTarget = (address) =>
  URL.canParse(address) && LOCAL_HOSTNAMES.has(new URL(address).hostname);

const loadTestAddressOf = (callNumber) => {
  const offset = callNumber % LOAD_TEST_ADDRESS_COUNT;
  const second = 18 + Math.floor(offset / 65536);
  const third = Math.floor(offset / 256) % 256;
  return `198.${second}.${third}.${offset % 256}`;
};

// Of every ten calls, seven search, two read and one sends a bad input.
const toolCallOf = (callNumber, readTarget) => {
  const slot = callNumber % 10;
  if (slot === 7 || slot === 8) return { name: "read_competition", input: readTarget };
  if (slot === 9) return { name: "search_competitions", input: BAD_INPUT };
  const input = SEARCH_INPUTS[callNumber % SEARCH_INPUTS.length];
  return { name: "search_competitions", input };
};

/** "ok", or the code that the text of an error result holds. */
export const outcomeOfResult = ({ isError, content }) =>
  isError ? JSON.parse(content[0].text).error.code : "ok";

const sendToolCall = async (target, address, { name, input }) => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
    "io.modelcontextprotocol/clientInfo": { name: "mcp-stress", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const params = { name, arguments: input, _meta: meta };
  const response = await fetch(target, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": "tools/call",
      "mcp-name": name,
      "x-forwarded-for": address,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
  });
  const text = await response.text();
  if (!response.ok) return { outcome: `http_${response.status}`, structured: null };

  const { result, error } = JSON.parse(text);
  if (error) return { outcome: `rpc_${error.code}`, structured: null };
  return { outcome: outcomeOfResult(result), structured: result.structuredContent };
};

const readTargetFrom = async (target) => {
  const call = { name: "search_competitions", input: {} };
  const { outcome, structured } = await sendToolCall(target, loadTestAddressOf(0), call);
  const first = structured?.results?.[0];
  if (first) return { institutionSlug: first.institutionSlug, slug: first.slug };
  console.log(`No result to read (search answered ${outcome}), so reads ask for none that exists.`);
  return { institutionSlug: "tidak-ada", slug: "tidak-ada" };
};

const runStep = async ({ target, caller, readTarget, parallel, seconds, nextCallNumber }) => {
  const durations = [];
  const outcomes = {};
  const startedAt = performance.now();
  const endsAt = startedAt + seconds * 1000;

  const keepCalling = async () => {
    while (performance.now() < endsAt) {
      const callNumber = nextCallNumber();
      const address = caller === "claude" ? CLAUDE_ADDRESS : loadTestAddressOf(callNumber);
      const sentAt = performance.now();
      const call = toolCallOf(callNumber, readTarget);
      const answered = sendToolCall(target, address, call);
      const { outcome } = await answered.catch(() => ({ outcome: "network_error" }));
      durations.push(performance.now() - sentAt);
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    }
  };

  await Promise.all(Array.from({ length: parallel }, keepCalling));
  const elapsedSeconds = (performance.now() - startedAt) / 1000;
  return { durations, outcomes, elapsedSeconds };
};

const percentileOf = (sorted, percent) => {
  const index = Math.ceil((percent / 100) * sorted.length) - 1;
  return Math.round(sorted[Math.max(0, index)] ?? 0);
};

const printStep = (parallel, { durations, outcomes, elapsedSeconds }) => {
  const sorted = [...durations].sort((first, second) => first - second);
  const perSecond = (durations.length / elapsedSeconds).toFixed(1);
  const [p50, p95, p99] = [50, 95, 99].map((percent) => percentileOf(sorted, percent));
  console.log(
    `parallel=${parallel} calls_per_second=${perSecond} p50_ms=${p50} p95_ms=${p95} ` +
      `p99_ms=${p99} outcomes=${JSON.stringify(outcomes)}`,
  );
};

const readSettings = () => {
  const { values } = parseArgs({
    options: {
      url: { type: "string", default: "http://127.0.0.1:3003/mcp" },
      seconds: { type: "string", default: "60" },
      concurrency: { type: "string", default: "50" },
      caller: { type: "string", default: "many" },
    },
  });
  if (!isLocalTarget(values.url)) {
    throw new Error("Only a server on this machine is loaded: localhost, 127.0.0.1 or ::1.");
  }
  if (values.caller !== "many" && values.caller !== "claude") {
    throw new Error("--caller is many or claude.");
  }
  const seconds = Number(values.seconds);
  const concurrency = Number(values.concurrency);
  if (!(seconds > 0) || !Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("--seconds and --concurrency are positive numbers.");
  }
  return { target: values.url, caller: values.caller, seconds, concurrency };
};

const main = async () => {
  const { target, caller, seconds, concurrency } = readSettings();
  const readTarget = await readTargetFrom(target);
  let callNumber = 0;
  const nextCallNumber = () => (callNumber += 1);

  for (let step = 1; step <= STEP_COUNT; step += 1) {
    const parallel = Math.ceil((concurrency * step) / STEP_COUNT);
    const measured = await runStep({
      target,
      caller,
      readTarget,
      parallel,
      seconds: seconds / STEP_COUNT,
      nextCallNumber,
    });
    printStep(parallel, measured);
  }
};

const isRunDirectly = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (isRunDirectly) await main();
