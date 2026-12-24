/**
 * The run loop the gallery and the layout measurement share: sessions per role, a page opened with
 * its console errors collected, the outcome of a visit, a resumable state file, and a loop that
 * recycles the browser and retries an entry once before recording its error.
 */
import { readFileSync, writeFileSync } from "fs";
import { launch, contextFor } from "./lib-browser.mjs";
import { USERS } from "./seeds.mjs";

const RECYCLE = 12;

export const loadState = (statePath) => {
  try {
    return new Map(JSON.parse(readFileSync(statePath, "utf8")).map((r) => [r.id, r]));
  } catch {
    return new Map();
  }
};

export const contextOf = async (browser, contexts, p) => {
  const key = p.as ?? "anon";
  if (!contexts.has(key))
    contexts.set(key, await contextFor(browser, p.as ? USERS[p.as].email : null));
  return contexts.get(key);
};

export const openPage = async (context) => {
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 200)}`));
  return { page, consoleErrors };
};

export const visitOutcome = (p, r, consoleErrors) => {
  const base = p.path.split("?")[0];
  const redirected = Boolean(r.url) && !r.url.includes(base);
  return {
    status: r.status,
    finalUrl: r.url,
    redirected,
    consoleErrors: [...new Set(consoleErrors)],
    error: null,
  };
};

/**
 * Captures every target in order, resumably: `isDone` skips an entry already captured and `onSkip`
 * sees each skipped entry, the browser is recycled every RECYCLE entries, and an entry is retried
 * once before its error is recorded. The state is written to `statePath` after every entry.
 */
export const captureAll = async (
  targets,
  state,
  { statePath, isDone, capture, onSkip = () => {} },
) => {
  let browser = await launch();
  let contexts = new Map();
  let sinceRecycle = 0;

  for (const p of targets) {
    if (isDone(p)) {
      onSkip(p);
      console.log(`skip ${p.id}`);
      continue;
    }
    if (sinceRecycle >= RECYCLE) {
      await browser.close().catch(() => {});
      browser = await launch();
      contexts = new Map();
      sinceRecycle = 0;
      console.log("--- browser recycled ---");
    }

    let row = null;
    for (let attempt = 1; attempt <= 2 && !row; attempt += 1) {
      try {
        row = await capture(browser, contexts, p);
      } catch (e) {
        const msg = String(e).slice(0, 200);
        if (attempt === 2) {
          row = {
            ...state.get(p.id),
            ...p,
            status: 0,
            finalUrl: "",
            redirected: false,
            consoleErrors: [],
            error: msg,
          };
        } else {
          console.log(`retry ${p.id} after: ${msg}`);
          // A crashed browser cannot be reused; rebuild before the second attempt.
          await browser.close().catch(() => {});
          browser = await launch();
          contexts = new Map();
        }
      }
    }
    sinceRecycle += 1;
    state.set(p.id, row);
    writeFileSync(statePath, JSON.stringify([...state.values()], null, 2));
    console.log(
      `${row.error ? "ERR " : "ok  "} ${p.id.padEnd(34)} ${String(row.status).padEnd(4)} ${row.redirected ? "→ " + row.finalUrl.replace("http://localhost:3000", "") : ""}${row.consoleErrors.length ? "  [console:" + row.consoleErrors.length + "]" : ""}${row.error ? "  " + row.error : ""}`,
    );
  }

  await browser.close().catch(() => {});
};
