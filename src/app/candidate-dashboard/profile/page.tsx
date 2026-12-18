import { redirect } from "next/navigation";

// The candidate's private fields are the first card of the profile edit page.
export default function CandidateProfilePage() {
  redirect("/profile/edit#data-pribadi");
}
