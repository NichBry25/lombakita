import { resumeRead } from "@/server/user-profile/profile-file-http";

// A PDF read may wait 20 seconds for its turn and then take 10, so the function is allowed twice
// their sum.
export const maxDuration = 60;

// POST /api/v1/users/me/profile/uploads/resume/reading — read the stored resume and return the
// profile sections found in it. Writes nothing.
export const POST = (request: Request) => resumeRead(request);
