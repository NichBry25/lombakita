import { resumeRead } from "@/server/user-profile/profile-file-http";

// The PDF read gives up after 30 seconds, so the function is allowed twice that.
export const maxDuration = 60;

// POST /api/v1/users/me/profile/uploads/resume/reading — read the stored resume and return the
// profile sections found in it. Writes nothing.
export const POST = (request: Request) => resumeRead(request);
