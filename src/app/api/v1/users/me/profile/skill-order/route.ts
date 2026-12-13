import { saveSkillOrder } from "@/server/user-profile/profile-collection-http";

// PUT /api/v1/users/me/profile/skill-order
// Saves the whole order of the caller's skills. Body: { skillIds: string[] }, each of the caller's skills exactly once.
export const PUT = (request: Request) => saveSkillOrder(request);
