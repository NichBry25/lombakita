import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/get-account-pages-tool");

import { z } from "zod";
import { accountPageUrls } from "@/server/mcp/account-pages";
import type { McpTool } from "@/server/mcp/mcp-tools";

const inputSchema = z.strictObject({});

const outputSchema = z.strictObject({
  changePassword: z.string(),
  disconnectApp: z.string(),
  profile: z.string(),
  inbox: z.string(),
  savedCompetitions: z.string(),
  organizerPages: z.string(),
  contact: z.string(),
  contactNote: z.string(),
});

type PagesInput = z.infer<typeof inputSchema>;

const CONTACT_NOTE =
  "There is no page to change the email address or to close the account. The person asks " +
  "Lombakita on the contact page.";

export const getAccountPagesTool: McpTool<PagesInput> = {
  name: "get_account_pages",
  title: "Halaman akun",
  description:
    "Get the links of the pages for a Lombakita account. Call it whenever the person wants to " +
    "change their password, name, profile or email address, disconnect this app, close or " +
    "delete their account, or reach their inbox, and you have no link yet. No tool makes these " +
    "changes: say first that nothing has been changed, then give the link. Read only, no " +
    "account needed. Never ask for a password or a code in the chat.",
  inputSchema,
  inputJsonSchema: z.toJSONSchema(inputSchema, { io: "input" }),
  outputSchema,
  isAnswerCopied: false,
  requiredScope: null,
  async run() {
    return { answer: { ...accountPageUrls(), contactNote: CONTACT_NOTE } };
  },
};
