type RegistrationOfRow = {
  id: string;
  registrationStatus: "confirmed" | "cancelled" | "pending_payment";
  institutionSlug: string;
  competitionSlug: string;
  categoryId: string | null;
  cabangTitle: string | null;
};

/**
 * Where the arrow of a dashboard row leads. A registration the candidate holds opens on its own
 * page. A cancelled one opens the lomba's register address, where registering again starts.
 */
export const registrationRowOpenHrefOf = (reg: RegistrationOfRow): string => {
  if (reg.registrationStatus !== "cancelled") return `/candidate-dashboard/registrations/${reg.id}`;
  const registrationPath = `/competitions/${reg.institutionSlug}/${reg.competitionSlug}/registration/`;
  return reg.cabangTitle !== null
    ? `${registrationPath}?cabang=${reg.categoryId}`
    : registrationPath;
};
