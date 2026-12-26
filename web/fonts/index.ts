import localFont from "next/font/local";

/**
 * Instrument Sans and JetBrains Mono for the public pages and the dashboard, served by the site itself (no request to
 * Google, at build or in the browser). Variable weight, latin and latin-ext subsets, licensed under
 * the SIL OFL 1.1 (the license files are next to the woff2). Only the latin Instrument Sans is preloaded.
 * next/font only accepts literal values, so the latin-ext unicode-range is written out twice.
 */
const sans = localFont({
  src: "./instrument-sans-latin-wght-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-instrument",
  adjustFontFallback: "Arial",
});

const sansExt = localFont({
  src: "./instrument-sans-latin-ext-wght-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-instrument-ext",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF" }],
});

const mono = localFont({
  src: "./jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  display: "swap",
  variable: "--font-jetbrains",
  preload: false,
  adjustFontFallback: false,
});

const monoExt = localFont({
  src: "./jetbrains-mono-latin-ext-wght-normal.woff2",
  weight: "100 800",
  display: "swap",
  variable: "--font-jetbrains-ext",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF" }],
});

/** Classes for <html>: `public-fonts` (app/globals.css) puts these families first in the font stacks. */
export const publicFonts = `public-fonts ${sans.variable} ${sansExt.variable} ${mono.variable} ${monoExt.variable}`;
