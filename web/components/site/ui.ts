/**
 * Classes shared by the new site pages. The `site-ui` class (app/globals.css) scopes the site's
 * colors to these pages, header and footer without touching the dashboard.
 */
const BUTTON =
  "inline-flex min-h-12 items-center justify-center rounded-[6px] px-5.5 py-2 text-center text-[15px] font-semibold transition-[opacity,background-color,transform] active:scale-[0.98]";

export const BUTTON_GREEN = `${BUTTON} bg-accent text-[#06120d] hover:opacity-90`;
export const BUTTON_OUTLINE = `${BUTTON} border border-[#3a3a3a] text-text hover:bg-white/[0.05]`;
/** For paper and green backgrounds. */
export const BUTTON_INK = `${BUTTON} bg-ink text-white hover:opacity-90`;
export const BUTTON_INK_OUTLINE = `${BUTTON} border border-ink/30 text-ink hover:bg-ink/[0.06]`;

export const CONTAINER = "mx-auto w-full max-w-[1120px]";
export const H1 = "text-balance text-[clamp(42px,6vw,80px)] font-semibold leading-none tracking-[-0.04em]";
export const H2 = "text-balance text-[clamp(32px,4.2vw,54px)] font-semibold leading-[1.04] tracking-[-0.035em]";
export const LEAD = "text-pretty text-[18px] leading-[1.55]";

export const SIGNUP_HREF = "/login?mode=signup";
export const LOGIN_HREF = "/login?mode=login";
