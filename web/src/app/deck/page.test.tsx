import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import DeckPage from "@/app/deck/page";

const h = vi.hoisted(() => ({
  posts: {
    home: [101, 102],
    social: [201, 202],
    local: [301],
    federated: [401],
    notifications: [] as number[],
    search: [501],
    tag: [601],
    bookmarks: [701],
    favorites: [801],
  } as Record<string, number[]>,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock("next/link", async () => {
  const React = await import("react");
  return {
    default: ({ children, href }: { children: React.ReactNode; href: string }) =>
      React.createElement("a", { href }, children),
  };
});

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: 1, deck_mode: true },
    loading: false,
    refresh: vi.fn(),
  }),
}));

vi.mock("@/lib/useMediaQuery", () => ({
  useMediaQuery: () => true,
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getDeckLayout: vi.fn(async () => ({
        configured: true,
        columns: [{ kind: "home" }, { kind: "social" }],
      })),
      saveDeckLayout: vi.fn(async () => ({ columns: [] })),
    },
  };
});

vi.mock("@/components/Icon", () => ({ default: () => null }));

vi.mock("@/components/deck/TimelineColumn", async () => {
  const React = await import("react");
  return {
    default: ({
      kind,
      selectedPostId,
    }: {
      kind: string;
      selectedPostId: number | null;
    }) =>
      React.createElement(
        "section",
        {
          "data-column-kind": kind,
          className: "deck-column",
        },
        React.createElement(
          "div",
          { className: "deck-column-posts", "data-testid": `posts-${kind}` },
          (h.posts[kind] ?? []).map((id) =>
            React.createElement(
              "div",
              {
                key: id,
                "data-post-id": id,
                className: `post-card${id === selectedPostId ? " selected" : ""}`,
              },
              String(id),
            ),
          ),
        ),
      ),
  };
});

vi.mock("@/components/deck/ListingColumn", async () => {
  const React = await import("react");
  return {
    default: ({
      kind,
      selectedPostId,
    }: {
      kind: string;
      selectedPostId: number | null;
    }) =>
      React.createElement(
        "section",
        {
          "data-column-kind": kind,
          className: "deck-column",
        },
        React.createElement(
          "div",
          { className: "deck-column-posts", "data-testid": `posts-${kind}` },
          (h.posts[kind] ?? []).map((id) =>
            React.createElement(
              "div",
              {
                key: id,
                "data-post-id": id,
                className: `post-card${id === selectedPostId ? " selected" : ""}`,
              },
              String(id),
            ),
          ),
        ),
      ),
  };
});

vi.mock("@/components/deck/SearchColumn", async () => {
  const React = await import("react");
  return {
    default: ({
      frame,
      selectedPostId,
    }: {
      frame: { kind: string };
      selectedPostId: number | null;
    }) =>
      React.createElement(
        "section",
        {
          "data-column-kind": frame.kind,
          className: "deck-column",
        },
        React.createElement(
          "div",
          { className: "deck-column-posts", "data-testid": `posts-${frame.kind}` },
          (h.posts[frame.kind] ?? []).map((id) =>
            React.createElement(
              "div",
              {
                key: id,
                "data-post-id": id,
                className: `post-card${id === selectedPostId ? " selected" : ""}`,
              },
              String(id),
            ),
          ),
        ),
      ),
  };
});

vi.mock("@/components/deck/TagColumn", async () => {
  const React = await import("react");
  return {
    default: ({
      frame,
      selectedPostId,
    }: {
      frame: { kind: string };
      selectedPostId: number | null;
    }) =>
      React.createElement(
        "section",
        {
          "data-column-kind": frame.kind,
          className: "deck-column",
        },
        React.createElement(
          "div",
          { className: "deck-column-posts", "data-testid": `posts-${frame.kind}` },
          (h.posts[frame.kind] ?? []).map((id) =>
            React.createElement(
              "div",
              {
                key: id,
                "data-post-id": id,
                className: `post-card${id === selectedPostId ? " selected" : ""}`,
              },
              String(id),
            ),
          ),
        ),
      ),
  };
});

vi.mock("@/components/deck/NotificationsColumn", async () => {
  const React = await import("react");
  return {
    default: ({ frame }: { frame: { kind: string } }) =>
      React.createElement(
        "section",
        {
          "data-column-kind": frame.kind,
          className: "deck-column",
        },
        React.createElement("div", {
          className: "deck-column-posts",
          "data-testid": `posts-${frame.kind}`,
        }),
      ),
  };
});

describe("DeckPage keyboard shortcuts", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollTo = vi.fn();
  });

  it("selects columns and their top posts with number keys", async () => {
    render(<DeckPage />);

    await waitFor(() =>
      expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
    );

    fireEvent.keyDown(window, { key: "1" });
    await waitFor(() =>
      expect(screen.getByText("101")).toHaveClass("selected"),
    );
    expect(screen.getByText("201")).not.toHaveClass("selected");

    fireEvent.keyDown(window, { key: "2" });
    await waitFor(() =>
      expect(screen.getByText("201")).toHaveClass("selected"),
    );
    expect(screen.getByText("101")).not.toHaveClass("selected");
  });

  it("moves to the first post of the selected column with '.'", async () => {
    render(<DeckPage />);

    await waitFor(() =>
      expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
    );

    fireEvent.keyDown(window, { key: "2" });
    await waitFor(() =>
      expect(screen.getByText("201")).toHaveClass("selected"),
    );

    const scrollTo = vi.mocked(HTMLElement.prototype.scrollTo);
    scrollTo.mockClear();
    fireEvent.keyDown(window, { key: "." });

    await waitFor(() =>
      expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" }),
    );
    expect(screen.getByText("201")).toHaveClass("selected");
  });

  it.each(["j", "k"])(
    "selects the first column with '%s' when nothing is selected",
    async (key) => {
      render(<DeckPage />);

      await waitFor(() =>
        expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
      );

      fireEvent.keyDown(window, { key });

      await waitFor(() =>
        expect(screen.getByText("101")).toHaveClass("selected"),
      );
    },
  );

  it("clears the selected post with Escape", async () => {
    render(<DeckPage />);

    await waitFor(() =>
      expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
    );

    fireEvent.keyDown(window, { key: "1" });
    await waitFor(() =>
      expect(screen.getByText("101")).toHaveClass("selected"),
    );

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(screen.getByText("101")).not.toHaveClass("selected"),
    );
  });

  it("moves between posts in the selected column with j/k", async () => {
    render(<DeckPage />);

    await waitFor(() =>
      expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
    );

    fireEvent.keyDown(window, { key: "1" });
    await waitFor(() =>
      expect(screen.getByText("101")).toHaveClass("selected"),
    );

    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() =>
      expect(screen.getByText("102")).toHaveClass("selected"),
    );

    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() =>
      expect(screen.getByText("102")).toHaveClass("selected"),
    );

    fireEvent.keyDown(window, { key: "k" });
    await waitFor(() =>
      expect(screen.getByText("101")).toHaveClass("selected"),
    );

    fireEvent.keyDown(window, { key: "k" });
    await waitFor(() =>
      expect(screen.getByText("101")).toHaveClass("selected"),
    );
  });
});
