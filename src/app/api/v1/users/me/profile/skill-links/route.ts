import { addSkillLink, removeSkillLink } from "@/server/user-profile/profile-collection-http";

// POST /api/v1/users/me/profile/skill-links
// Links one of the caller's skills to one of their experiences or certifications. Body: { skillId, kind, itemId }.
export const POST = (request: Request) => addSkillLink(request);

// DELETE /api/v1/users/me/profile/skill-links
// Removes that link. Same body.
export const DELETE = (request: Request) => removeSkillLink(request);
