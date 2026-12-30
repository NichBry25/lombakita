// @vitest-environment node

import { createServer, type AddressInfo, type Socket } from "node:net";
import nodemailer from "nodemailer";
import { describe, expect, it } from "vitest";
import { buildResendSmtpTransport } from "@/server/email/smtp-transport";

/** A mail server that offers a login and no STARTTLS, and records every line a client sends. */
const startServerWithoutEncryption = async () => {
  const receivedLines: string[] = [];
  const openSockets: Socket[] = [];

  const server = createServer((socket) => {
    openSockets.push(socket);
    socket.write("220 localhost ESMTP\r\n");
    socket.on("data", (chunk) => {
      const lines = chunk.toString().split("\r\n").filter(Boolean);

      for (const line of lines) {
        receivedLines.push(line);
        const reply = line.startsWith("EHLO")
          ? "250-localhost\r\n250 AUTH PLAIN LOGIN\r\n"
          : "502 Command not implemented\r\n";
        socket.write(reply);
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const close = async () => {
    openSockets.forEach((socket) => socket.destroy());
    await new Promise((resolve) => server.close(resolve));
  };

  return { port, receivedLines, close };
};

describe("buildResendSmtpTransport", () => {
  it("refuses to send before any login when the server offers no encryption", async () => {
    const { port, receivedLines, close } = await startServerWithoutEncryption();

    try {
      const { options } = buildResendSmtpTransport("re_abcdef123456");
      const transport = nodemailer.createTransport({ ...options, host: "127.0.0.1", port });

      const sendError = await transport
        .sendMail({ from: "sender@example.test", to: "recipient@example.test", text: "body" })
        .then(
          () => null,
          (error: unknown) => error,
        );

      const loginLines = receivedLines.filter((line) => line.startsWith("AUTH"));
      expect(loginLines).toEqual([]);
      expect(sendError).toMatchObject({ code: "ETLS" });
    } finally {
      await close();
    }
  });
});
