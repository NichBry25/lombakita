import { NextResponse } from "next/server";
import { withApiRole } from "@/server/auth/api-guard";
import { listDocumentRequestsForCandidate } from "@/server/registration-documents/registration-document-service";

// Every document request the calling candidate may act on, newest first: the requests on their own
// registrations, and the once-per-team requests of their live team. Any other request is never
// reachable here.
export const GET = withApiRole(["candidate"], async (_request, session) => {
  const requests = await listDocumentRequestsForCandidate(session.user.id);
  return NextResponse.json({ requests });
});
