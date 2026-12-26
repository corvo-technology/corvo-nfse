// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomePage } from "@/components/home/home-page";
import { ReferralProgramProvider } from "@/components/referrals/program-context";
import { acceptCookies, rejectCookies } from "@/lib/consent";
import pt from "@/messages/pt.json";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/pt", useRouter: () => ({ push: vi.fn() }) }));

let notify: IntersectionObserverCallback;
const observed: Element[] = [];

beforeEach(() => {
  observed.length = 0;
  localStorage.clear();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { notify = callback; }
    observe(element: Element) { observed.push(element); }
    disconnect() {}
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const wrap = () =>
  render(
    <NextIntlClientProvider locale="pt" messages={pt}>
      <ReferralProgramProvider enabled={false}>
        <HomePage />
      </ReferralProgramProvider>
    </NextIntlClientProvider>,
  );

const see = (target: Element, isIntersecting: boolean, top = 0) =>
  act(() => notify([{ target, isIntersecting, boundingClientRect: { top } } as IntersectionObserverEntry], {} as IntersectionObserver));

describe("home signup bar", () => {
  const parts = () => {
    const bar = screen.getByTestId("signup-bar");
    const top = document.querySelector('[data-signup-bar="after"]')!;
    const end = document.querySelector('[data-signup-bar="until"]')!;
    const footer = document.querySelector("footer")!;
    return { bar, top, end, footer, shown: () => !bar.hasAttribute("inert") };
  };

  it("watches the top button, the closing button and the footer, and links like the other buttons", () => {
    wrap();
    const { bar, top, end, footer } = parts();
    expect(observed).toEqual([top, end, footer]);
    expect(bar.textContent).toBe("5 notas grátis, sem cartãoComeçar grátis");
    expect(bar.querySelector("a")!.getAttribute("href")).toBe(top.getAttribute("href"));
    expect(bar.querySelector("a")!.getAttribute("href")).toBe(end.getAttribute("href"));
  });

  it("shows after the top button leaves and hides at the closing button or the footer", () => {
    rejectCookies();
    wrap();
    const { bar, top, end, footer, shown } = parts();
    expect(shown()).toBe(false);
    expect(bar.className).toContain("invisible");
    see(top, false, 900); // below the screen: it has not left it yet
    expect(shown()).toBe(false);
    see(top, false, -60);
    expect(shown()).toBe(true);
    see(end, true);
    expect(shown()).toBe(false);
    see(footer, true);
    see(end, false);
    expect(shown()).toBe(false);
    see(footer, false);
    expect(shown()).toBe(true);
    see(top, true, 100);
    expect(shown()).toBe(false);
  });

  it("stays hidden while the cookie banner is open", () => {
    wrap();
    const { top, shown } = parts();
    see(top, false, -60);
    expect(shown()).toBe(false);
    act(() => acceptCookies());
    expect(shown()).toBe(true);
  });
});
