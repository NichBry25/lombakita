// The address that opens one poster whole in a new tab, through the route that checks the viewer
// may see it.
export const posterViewPathOf = (competitionId: string, imageId: string): string =>
  `/api/v1/competitions/${competitionId}/poster/${imageId}`;
