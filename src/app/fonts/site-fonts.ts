import localFont from "next/font/local";

// next/font/local gives every file of one call the same unicode-range, so each file has its own
// call. A font stack names the latin-ext variable before the latin one, because the latin variable
// ends in the adjusted fallback, which would otherwise take the latin-ext characters.
const dmSansLatin = localFont({
  src: "./dm-sans-latin.woff2",
  variable: "--font-dm-sans",
  weight: "400 700",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: "Arial",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
    },
  ],
});

const dmSansLatinExt = localFont({
  src: "./dm-sans-latin-ext.woff2",
  variable: "--font-dm-sans-ext",
  weight: "400 700",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+100-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+304,U+308,U+329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF",
    },
  ],
});

const youngSerifLatin = localFont({
  src: "./young-serif-latin.woff2",
  variable: "--font-young-serif",
  weight: "400",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: "Times New Roman",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
    },
  ],
});

const youngSerifLatinExt = localFont({
  src: "./young-serif-latin-ext.woff2",
  variable: "--font-young-serif-ext",
  weight: "400",
  style: "normal",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+100-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+304,U+308,U+329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF",
    },
  ],
});

export const siteFontVariableClasses = [
  dmSansLatin.variable,
  dmSansLatinExt.variable,
  youngSerifLatin.variable,
  youngSerifLatinExt.variable,
].join(" ");
