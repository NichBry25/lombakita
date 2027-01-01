// @vitest-environment node

import { describe, expect, it } from "vitest";
import { resolveSiteOrigin } from "@/config/site-url";
import { getAccountPagesTool } from "@/server/mcp/get-account-pages-tool";

describe("get_account_pages", () => {
  it("answers with the absolute address of each page and the note for the contact page", async () => {
    const run = await getAccountPagesTool.run({});

    const answer = "answer" in run ? getAccountPagesTool.outputSchema.parse(run.answer) : null;
    const origin = resolveSiteOrigin();
    expect(origin).toMatch(/^https?:\/\//);
    expect(answer).toEqual({
      changePassword: `${origin}/auth/change-password`,
      disconnectApp: `${origin}/connected-apps`,
      profile: `${origin}/profile`,
      inbox: `${origin}/inbox`,
      savedCompetitions: `${origin}/saved`,
      organizerPages: `${origin}/recruiter-dashboard`,
      contact: `${origin}/kontak`,
      contactNote:
        "There is no page to change the email address or to close the account. The person asks " +
        "Lombakita on the contact page.",
    });
  });
});
