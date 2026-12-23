import { REPO_URL } from "@/lib/repo";

/** Shown whenever GitHub does not give a usable answer. */
export const FALLBACK_STARS = 576;

const API_URL = REPO_URL.replace("https://github.com/", "https://api.github.com/repos/");

/**
 * Stars of the repository, read on the server without a key and cached for a day. Never throws:
 * a failure, a strange answer or more than 3 seconds gives the fallback.
 */
export async function fetchGithubStars(): Promise<number> {
  try {
    const response = await fetch(API_URL, {
      headers: { accept: "application/vnd.github+json", "user-agent": "corvo-web" },
      next: { revalidate: 86_400 },
      signal: AbortSignal.timeout(3_000),
    } as RequestInit);
    if (!response.ok) return FALLBACK_STARS;
    const { stargazers_count: stars } = (await response.json()) as { stargazers_count?: unknown };
    return typeof stars === "number" && Number.isSafeInteger(stars) && stars > 0 ? stars : FALLBACK_STARS;
  } catch {
    return FALLBACK_STARS;
  }
}
