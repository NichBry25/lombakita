import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/account-pages");

import { absoluteSiteUrl } from "@/config/site-url";

export const accountPageUrls = () => ({
  changePassword: absoluteSiteUrl("/auth/change-password"),
  disconnectApp: absoluteSiteUrl("/connected-apps"),
  profile: absoluteSiteUrl("/profile"),
  inbox: absoluteSiteUrl("/inbox"),
  savedCompetitions: absoluteSiteUrl("/saved"),
  organizerPages: absoluteSiteUrl("/recruiter-dashboard"),
  contact: absoluteSiteUrl("/kontak"),
});
