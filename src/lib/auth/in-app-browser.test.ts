import { describe, expect, it } from "vitest";
import { IN_APP_BROWSER_MARKERS, isInAppBrowserUserAgent } from "@/lib/auth/in-app-browser";

const INSTAGRAM_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21A329 Instagram 300.0.0.29.110 (iPhone14,5)";
const FACEBOOK_NAME_ONLY_USER_AGENT =
  "Mozilla/5.0 (iPhone) Mobile/21A329 [FBAN/FBIOS;FBDV/iPhone14,5]";
const FACEBOOK_VERSION_ONLY_USER_AGENT = "Mozilla/5.0 (iPhone) Mobile/21A329 [FBAV/440.0.0.30.113]";
const TIKTOK_MUSICAL_LY_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 musical_ly_30.1.0 JsSdk/1.0";
const TIKTOK_BYTEDANCE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21A329 BytedanceWebview/d8a21c6";
const CHROME_ANDROID_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const SAFARI_IPHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

describe("isInAppBrowserUserAgent", () => {
  it("recognises the in-app browsers that Google refuses", () => {
    expect(isInAppBrowserUserAgent(INSTAGRAM_USER_AGENT)).toBe(true);
    expect(isInAppBrowserUserAgent(FACEBOOK_NAME_ONLY_USER_AGENT)).toBe(true);
    expect(isInAppBrowserUserAgent(FACEBOOK_VERSION_ONLY_USER_AGENT)).toBe(true);
    expect(isInAppBrowserUserAgent(TIKTOK_MUSICAL_LY_USER_AGENT)).toBe(true);
    expect(isInAppBrowserUserAgent(TIKTOK_BYTEDANCE_USER_AGENT)).toBe(true);
  });

  it("leaves phone and desktop browsers alone", () => {
    expect(isInAppBrowserUserAgent(CHROME_ANDROID_USER_AGENT)).toBe(false);
    expect(isInAppBrowserUserAgent(SAFARI_IPHONE_USER_AGENT)).toBe(false);
    expect(isInAppBrowserUserAgent("")).toBe(false);
    expect(isInAppBrowserUserAgent(null)).toBe(false);
  });

  it("lists exactly the five markers", () => {
    expect(IN_APP_BROWSER_MARKERS).toEqual([
      "Instagram",
      "FBAN",
      "FBAV",
      "musical_ly",
      "Bytedance",
    ]);
  });
});
