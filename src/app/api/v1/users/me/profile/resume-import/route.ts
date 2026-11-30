import { resumeImport } from "@/server/user-profile/profile-file-http";

// POST /api/v1/users/me/profile/resume-import — replace the given profile sections with the items
// the candidate kept from the CV reading.
export const POST = (request: Request) => resumeImport(request);
