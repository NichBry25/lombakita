// Google refuses its sign-in inside embedded webviews, which these apps open links in.
export const IN_APP_BROWSER_MARKERS: readonly string[] = [
  "Instagram",
  "FBAN",
  "FBAV",
  "musical_ly",
  "Bytedance",
];

export const isInAppBrowserUserAgent = (userAgent: string | null): boolean => {
  if (!userAgent) {
    return false;
  }
  return IN_APP_BROWSER_MARKERS.some((marker) => userAgent.includes(marker));
};
