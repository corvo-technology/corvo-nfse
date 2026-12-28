import type { MetadataRoute } from "next";
import { ABOUT_PATH, ABOUT_UPDATED_AT } from "@/lib/about";
import { LIVE_INTEGRATIONS } from "@/lib/integrations-catalog";
import { DOC_SLUGS } from "@/lib/docs/registry";
import { BLOG_LOCALE, POSTS } from "@/lib/blog/registry";
import { BLOG_PATH, postPath } from "@/lib/blog/seo";
import { fetchDeploymentConfig } from "@/lib/deployment-config";
import { IMPLEMENTATION_PATH } from "@/lib/implementation";
import { REFERRAL_PATH, REFERRAL_TERMS_PATH } from "@/lib/referral-pages";
import { fetchReferralRules } from "@/lib/referral-rules";
import { ROADMAP_PATH } from "@/lib/roadmap";
import { DEFAULT_SEO_LOCALE, SEO_LOCALES, type SeoLocale, pageUrl } from "@/lib/seo";

type Frequency = "weekly" | "monthly" | "yearly";
interface SitemapPage {
  path: string;
  changeFrequency: Frequency;
  priority: number;
  /** ISO date of the last real content change. Update it when the page changes. */
  lastModified: string;
  /** Languages the page exists in. Omitted means every language. */
  locales?: readonly SeoLocale[];
}

/** Last content change per group of pages. */
export const LAST_MODIFIED = {
  marketing: "2026-12-22",
  products: "2026-11-27",
  docs: "2026-10-27",
  legal: "2026-10-27",
} as const;

/** Paths (without locale) that exist in every language. */
export const PAGES: SitemapPage[] = [
  { path: "", changeFrequency: "weekly", priority: 1, lastModified: LAST_MODIFIED.marketing },
  { path: "/start", changeFrequency: "monthly", priority: 0.9, lastModified: LAST_MODIFIED.marketing },
  { path: "/pricing", changeFrequency: "monthly", priority: 0.8, lastModified: "2026-12-15" },
  { path: "/integrations", changeFrequency: "monthly", priority: 0.8, lastModified: LAST_MODIFIED.products },
  ...LIVE_INTEGRATIONS.map((platform) => ({
    path: `/integrations/${platform.id}`,
    changeFrequency: "monthly" as const,
    priority: 0.7,
    lastModified: "2026-12-15",
  })),
  { path: "/online-sales", changeFrequency: "monthly", priority: 0.8, lastModified: "2026-12-23" },
  { path: "/developers", changeFrequency: "monthly", priority: 0.8, lastModified: "2026-12-23" },
  { path: "/nfs-e", changeFrequency: "monthly", priority: 0.8, lastModified: "2026-12-16" },
  { path: "/nf-e",changeFrequency: "monthly", priority: 0.7, lastModified: LAST_MODIFIED.products },
  { path: "/nfc-e", changeFrequency: "monthly", priority: 0.7, lastModified: LAST_MODIFIED.products },
  { path: "/ai", changeFrequency: "monthly", priority: 0.7, lastModified: "2026-12-23" },
  { path: "/accountants", changeFrequency: "monthly", priority: 0.7, lastModified: "2026-12-23" },
  { path: "/faq", changeFrequency: "monthly", priority: 0.8, lastModified: "2026-12-16" },
  { path: ABOUT_PATH, changeFrequency: "monthly", priority: 0.7, lastModified: ABOUT_UPDATED_AT },
  { path: "/open-source", changeFrequency: "monthly", priority: 0.7, lastModified: "2026-12-16" },
  { path: "/docs", changeFrequency: "weekly", priority: 0.9, lastModified: LAST_MODIFIED.docs },
  { path: "/api-docs", changeFrequency: "weekly", priority: 0.9, lastModified: LAST_MODIFIED.docs },
  ...DOC_SLUGS.map((slug) => ({
    path: `/docs/${slug}`,
    changeFrequency: "weekly" as const,
    priority: 0.8,
    lastModified: LAST_MODIFIED.docs,
  })),
  { path: "/security", changeFrequency: "monthly", priority: 0.4, lastModified: LAST_MODIFIED.marketing },
  { path: "/brand", changeFrequency: "yearly", priority: 0.2, lastModified: LAST_MODIFIED.marketing },
  { path: "/terms", changeFrequency: "yearly", priority: 0.2, lastModified: LAST_MODIFIED.legal },
  { path: "/privacy", changeFrequency: "yearly", priority: 0.2, lastModified: "2026-12-28" },
  { path: "/dpa", changeFrequency: "yearly", priority: 0.2, lastModified: LAST_MODIFIED.legal },
];

/** The public roadmap exists only in the cloud (a self-hosted instance answers 404 there), so only then it is listed. */
export const ROADMAP_PAGE: SitemapPage = { path: ROADMAP_PATH, changeFrequency: "weekly", priority: 0.6, lastModified: "2026-12-17" };

/** Cloud only, like the roadmap. */
export const IMPLEMENTATION_PAGE: SitemapPage = { path: IMPLEMENTATION_PATH, changeFrequency: "monthly", priority: 0.7, lastModified: "2026-12-28" };

/** Like the roadmap, only the cloud has a status page: its measurements are the cloud's. */
export const STATUS_PAGE: SitemapPage = { path: "/status", changeFrequency: "weekly", priority: 0.3, lastModified: "2026-12-28" };

/** Listed only while the referral program is on (both pages answer 404 otherwise). */
export const REFERRAL_PAGES: SitemapPage[] = [
  { path: REFERRAL_PATH, changeFrequency: "monthly", priority: 0.6, lastModified: "2026-12-23" },
  { path: REFERRAL_TERMS_PATH, changeFrequency: "yearly", priority: 0.2, lastModified: "2026-12-23" },
];

/**
 * The blog index and every post, in Portuguese only. `lastModified` is the date the content
 * really changed (`updatedAt`), and the index moves with its newest post.
 */
export function blogPages(): SitemapPage[] {
  const locales = [BLOG_LOCALE] as const;
  const newest = POSTS.reduce((max, post) => (post.updatedAt > max ? post.updatedAt : max), "1970-01-01");
  return [
    { path: BLOG_PATH, changeFrequency: "weekly", priority: 0.8, lastModified: newest, locales },
    ...POSTS.map((post) => ({
      path: postPath(post.slug),
      changeFrequency: "monthly" as const,
      priority: 0.7,
      lastModified: post.updatedAt,
      locales,
    })),
  ];
}

/** Built per request: a build without the API would leave the referral pages out. */
export const dynamic = "force-dynamic";

/** One entry per language the page exists in, each listing its translations (hreflang). */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const cloud = (await fetchDeploymentConfig()).deploymentMode === "cloud";
  const referral = cloud && (await fetchReferralRules()) !== null;
  return [...PAGES, ...(cloud ? [ROADMAP_PAGE, STATUS_PAGE, IMPLEMENTATION_PAGE] : []), ...(referral ? REFERRAL_PAGES : []), ...blogPages()].flatMap(({ path, changeFrequency, priority, lastModified, locales = SEO_LOCALES }) =>
    locales.map((locale) => ({
      url: pageUrl(locale, path),
      lastModified,
      changeFrequency,
      priority,
      alternates: {
        languages: {
          ...Object.fromEntries(locales.map((value) => [value, pageUrl(value, path)])),
          "x-default": pageUrl(locales.length === 1 ? locales[0] : DEFAULT_SEO_LOCALE, path),
        },
      },
    })),
  );
}
