// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoadmapBoard, launchMonth, type BoardItem } from "@/components/roadmap/roadmap-board";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

const item = (over: Partial<BoardItem> & Pick<BoardItem, "id" | "status">): BoardItem => ({
  titlePt: `Titulo ${over.id}`, descriptionPt: `Descricao ${over.id}`, titleEn: null, descriptionEn: null, likes: 0, launchedAt: null, likedByMe: false, ...over,
});

const ITEMS: BoardItem[] = [
  item({ id: "i1", status: "idea", likes: 5 }),
  item({ id: "i2", status: "idea", likes: 2, likedByMe: true }),
  item({ id: "p1", status: "planned", likes: 1 }),
  item({ id: "w1", status: "in_progress" }),
  item({ id: "l1", status: "launched", likes: 9, likedByMe: true, launchedAt: "2026-12-01T00:00:00.000Z" }),
];

function setup(props: Partial<React.ComponentProps<typeof RoadmapBoard>> = {}, locale: "en" | "pt" = "en") {
  const messages = locale === "en" ? en : pt;
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <RoadmapBoard items={ITEMS} interactive onToggleLike={vi.fn()} {...props} />
    </NextIntlClientProvider>,
  );
}
afterEach(cleanup);

const column = (name: string) => screen.getByRole("region", { name });

describe("RoadmapBoard", () => {
  it("shows the four columns in order, each with its count", () => {
    setup();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual([en.Roadmap.columns.idea, en.Roadmap.columns.planned, en.Roadmap.columns.in_progress, en.Roadmap.columns.launched]);
    expect(within(column(en.Roadmap.columns.idea)).getByText("2", { selector: "span[aria-label]" })).toBeTruthy();
    expect(within(column(en.Roadmap.columns.planned)).getByText("1", { selector: "span[aria-label]" })).toBeTruthy();
  });

  it("keeps the order the API sent inside a column", () => {
    setup({ items: [ITEMS[1], ITEMS[0]] });
    const titles = within(column(en.Roadmap.columns.idea)).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual(["Titulo i2", "Titulo i1"]);
  });

  it("fills the heart only where likedByMe is true", () => {
    setup();
    const liked = screen.getByRole("button", { name: "Remove your like: Titulo i2" });
    const notLiked = screen.getByRole("button", { name: "Like: Titulo i1" });
    expect(liked.getAttribute("aria-pressed")).toBe("true");
    expect(liked.querySelector("svg")?.getAttribute("fill")).toBe("currentColor");
    expect(notLiked.getAttribute("aria-pressed")).toBe("false");
    expect(notLiked.querySelector("svg")?.getAttribute("fill")).toBe("none");
  });

  it("a click on an open item asks to toggle that item", () => {
    const onToggleLike = vi.fn();
    setup({ onToggleLike });
    fireEvent.click(screen.getByRole("button", { name: "Like: Titulo p1" }));
    expect(onToggleLike).toHaveBeenCalledTimes(1);
    expect(onToggleLike.mock.calls[0][0]).toMatchObject({ id: "p1" });
  });

  it("a launched item does not answer a click and shows the month it came out", () => {
    const onToggleLike = vi.fn();
    setup({ onToggleLike });
    const launched = within(column(en.Roadmap.columns.launched));
    expect(launched.queryByRole("button")).toBeNull();
    expect(launched.getByText("Launched in Dec 2026")).toBeTruthy();
    expect(launched.getByText("9")).toBeTruthy();
    expect(onToggleLike).not.toHaveBeenCalled();
  });

  it("read only (public site): no heart is a button", () => {
    setup({ interactive: false });
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.getByText("Titulo i1")).toBeTruthy();
  });

  it("disables the heart of an item whose like is being saved", () => {
    setup({ busyIds: new Set(["i1"]) });
    expect((screen.getByRole("button", { name: "Like: Titulo i1" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("uses the English text only when the locale is English and it exists", () => {
    const withEn = [item({ id: "e1", status: "idea", titleEn: "English title", descriptionEn: "English text" }), item({ id: "e2", status: "idea", titleEn: null, descriptionEn: null })];
    setup({ items: withEn }, "en");
    expect(screen.getByText("English title")).toBeTruthy();
    expect(screen.getByText("Titulo e2")).toBeTruthy();
    cleanup();
    setup({ items: withEn }, "pt");
    expect(screen.getByText("Titulo e1")).toBeTruthy();
    expect(screen.queryByText("English title")).toBeNull();
  });

  it("renders text as plain text: markup and links are not interpreted", () => {
    setup({ items: [item({ id: "x", status: "idea", titlePt: "<b>negrito</b>", descriptionPt: "[link](https://example.com) <a href='https://example.com'>x</a>" })] });
    expect(screen.getByText("<b>negrito</b>")).toBeTruthy();
    expect(document.querySelector("article b")).toBeNull();
    expect(document.querySelector("article a")).toBeNull();
  });

  it("formats the launch month in Portuguese too", () => {
    expect(launchMonth("2026-12-01T00:00:00.000Z", "pt")).toBe("dez 2026");
    setup({}, "pt");
    expect(screen.getByText("Lançado em dez 2026")).toBeTruthy();
  });
});
