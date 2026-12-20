// The group links of a hosted cabang: how many a cabang holds, how long a description runs, the
// field name a cabang save records when its links change, and how a notice writes them.

export const MAX_GROUP_LINKS_PER_CABANG = 5;

export const MAX_GROUP_LINK_DESCRIPTION_LENGTH = 80;

export const GROUP_LINKS_FIELD = "groupLinks";

export type GroupLink = { url: string; description: string | null };

/** One link as a notice writes it: "description: address", or the address alone. */
export const groupLinkLine = (link: GroupLink): string =>
  link.description === null ? link.url : `${link.description}: ${link.url}`;

/** The links of a cabang on one line of an inbox notice, in their order, parted by " · ". */
export const groupLinksInboxText = (links: readonly GroupLink[]): string =>
  links.map(groupLinkLine).join(" · ");
