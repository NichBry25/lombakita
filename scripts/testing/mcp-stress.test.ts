// @vitest-environment node

import { describe, expect, it } from "vitest";
// @ts-expect-error: the script is plain JavaScript with no type file
import { isLocalTarget } from "./mcp-stress.mjs";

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
