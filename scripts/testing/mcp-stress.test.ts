// @vitest-environment node

import { describe, expect, it } from "vitest";
// @ts-expect-error: the script is plain JavaScript with no type file
import { isLocalTarget, outcomeOfResult } from "./mcp-stress.mjs";

describe("the target of the MCP load script", () => {
  it("the host check refuses every server that is not on this machine", () => {
    const refused = [
      "https://lombakita.com/mcp",
      "http://127.0.0.1.evil.example/mcp",
      "http://0.0.0.0:3003/mcp",
    ];
    const taken = [
      "http://localhost:3003/mcp",
      "http://127.0.0.1:3003/mcp",
      "http://[::1]:3003/mcp",
    ];

    for (const address of refused) expect(isLocalTarget(address), address).toBe(false);
    for (const address of taken) expect(isLocalTarget(address), address).toBe(true);
  });
});

describe("the outcome the MCP load script counts", () => {
  it("an error result is counted under the code in its text", () => {
    const text = JSON.stringify({ error: { code: "rate_limited" } });

    expect(outcomeOfResult({ isError: true, content: [{ type: "text", text }] })).toBe(
      "rate_limited",
    );
    expect(outcomeOfResult({ isError: false, content: [{ type: "text", text: "{}" }] })).toBe("ok");
  });
});
