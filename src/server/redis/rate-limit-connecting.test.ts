// @vitest-environment node
//
// A limit check while Redis is still connecting, with the real ioredis client against a small server
// on 127.0.0.1 that answers late or never.

import { createServer, type AddressInfo, type Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

const { serverEnv } = vi.hoisted(() => ({
  serverEnv: { redisUrl: undefined as string | undefined },
}));
vi.mock("@/config/env.server", () => ({ serverEnv }));

import { getRedisClient } from "@/server/redis/client";
import { checkFixedWindowLimit } from "@/server/redis/rate-limit";

const LATE_ANSWER_MS = 100;
const PARAMS = { key: "rl:connecting", limit: 1, windowSeconds: 60 };

// The commands of one chunk of the Redis protocol, each as its words.
const commandsIn = (chunk: string): string[][] => {
  const lines = chunk.split("\r\n");
  const commands: string[][] = [];
  let start = 0;
  while (lines[start]?.startsWith("*")) {
    const wordCount = Number(lines[start]!.slice(1));
    const words = Array.from({ length: wordCount }, (_, index) => lines[start + 2 + index * 2]!);
    commands.push(words);
    start += 1 + wordCount * 2;
  }
  return commands;
};

// A server that answers the first bytes after `lateMs`, or never when `lateMs` is null.
const startRedisLikeServer = async (lateMs: number | null) => {
  const received: string[][] = [];
  const counters = new Map<string, number>();
  const sockets = new Set<Socket>();

  const replyTo = ([name, key]: string[]): string => {
    if (name!.toLowerCase() === "info") return "$9\r\nloading:0\r\n";
    if (name!.toLowerCase() === "ttl") return ":60\r\n";
    if (name!.toLowerCase() === "expire") return ":1\r\n";
    if (name!.toLowerCase() !== "incr") return "+OK\r\n";
    const count = (counters.get(key!) ?? 0) + 1;
    counters.set(key!, count);
    return `:${count}\r\n`;
  };

  const server = createServer((socket) => {
    sockets.add(socket);
    let answered = new Promise<void>((resolve) => {
      if (lateMs !== null) setTimeout(resolve, lateMs);
    });
    socket.on("data", (chunk) => {
      for (const command of commandsIn(String(chunk))) {
        received.push(command);
        answered = answered.then(() => {
          socket.write(replyTo(command));
        });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const close = async (): Promise<void> => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  };

  return { url: `redis://127.0.0.1:${port}`, received, close };
};

const listenerCountOf = (client: ReturnType<typeof getRedisClient>): number =>
  client.eventNames().reduce((total, name) => total + client.listenerCount(name), 0);

let server: Awaited<ReturnType<typeof startRedisLikeServer>> | null = null;

afterEach(async () => {
  try {
    globalThis.__lombakitaRedis?.disconnect();
    globalThis.__lombakitaRedis = undefined;
  } finally {
    await server?.close();
    server = null;
  }
});

describe("a limit check while Redis is still connecting", () => {
  it("counts both of two checks that start together on a fresh client", async () => {
    server = await startRedisLikeServer(LATE_ANSWER_MS);
    serverEnv.redisUrl = server.url;
    const client = getRedisClient();
    const listenersBefore = listenerCountOf(client);

    const results = await Promise.all([
      checkFixedWindowLimit(PARAMS),
      checkFixedWindowLimit(PARAMS),
    ]);

    const counted = server.received.filter(([name]) => name!.toLowerCase() === "incr");
    expect(counted).toHaveLength(2);
    expect(results.map((result) => result.allowed).sort()).toEqual([false, true]);
    expect(listenerCountOf(client)).toBe(listenersBefore);
  });

  it("counts all of 30 checks that start together through one shared wait", async () => {
    server = await startRedisLikeServer(LATE_ANSWER_MS);
    serverEnv.redisUrl = server.url;
    const client = getRedisClient();
    const listenersBefore = listenerCountOf(client);

    const checks = Array.from({ length: 30 }, () => checkFixedWindowLimit(PARAMS));
    const listenersWhileWaiting = listenerCountOf(client);
    const results = await Promise.all(checks);

    const counted = server.received.filter(([name]) => name!.toLowerCase() === "incr");
    expect(counted).toHaveLength(30);
    expect(results.filter((result) => result.allowed)).toHaveLength(1);
    expect(listenersWhileWaiting - listenersBefore).toBeLessThanOrEqual(2);
    expect(listenerCountOf(client)).toBe(listenersBefore);
  });

  it("comes back within 1 second and allows while a server never answers", async () => {
    server = await startRedisLikeServer(null);
    serverEnv.redisUrl = server.url;
    const client = getRedisClient();
    const openingCheck = checkFixedWindowLimit(PARAMS);
    await vi.waitFor(() => expect(server!.received).not.toHaveLength(0));
    const listenersBefore = listenerCountOf(client);
    const startedAt = performance.now();

    const result = await checkFixedWindowLimit(PARAMS);

    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(result).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(listenerCountOf(client)).toBe(listenersBefore);

    client.disconnect();
    await openingCheck;
  });
});
