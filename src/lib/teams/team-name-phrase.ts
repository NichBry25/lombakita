/** A team name as it reads after "kapten": "tim Biru", and "Tim Biru" stays as typed. */
export const teamNamePhrase = (teamName: string): string => {
  const namesItselfATeam = teamName.trim().toLowerCase().startsWith("tim ");
  return namesItselfATeam ? teamName : `tim ${teamName}`;
};
