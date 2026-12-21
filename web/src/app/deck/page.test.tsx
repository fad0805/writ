import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
      onOpenPost,
    }: {
      kind: string;
      selectedPostId: number | null;
      onOpenPost?: (post: { id: number }) => void;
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
                "data-target-post-id": id,
                className: `post-card${id === selectedPostId ? " selected" : ""}`,
              },
              String(id),
              React.createElement("a", {
                href: `/@writer/abcd${id}`,
                className: "post-time",
                "data-testid": `time-${kind}-${id}`,
              }, "time"),
              React.createElement("button", {
                type: "button",
                "data-testid": `open-${kind}-${id}`,
                onClick: () => onOpenPost?.({ id }),
              }),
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

vi.mock("@/components/deck/DeckDetailColumn", async () => {
  const React = await import("react");
  return {
    default: ({
      kind,
      detail,
      onBack,
      onClearFocus,
    }: {
      kind: string;
      detail: { target: { type: string; postId?: number; username?: string } };
      onBack: () => void;
      onClearFocus: () => void;
    }) =>
      React.createElement(
        "section",
        {
          "data-column-kind": kind,
          "data-testid": `detail-${kind}`,
          className: "deck-column deck-column-detail",
        },
        React.createElement(
          "div",
          { className: "deck-column-detail-body" },
          React.createElement(
            "span",
            { "data-testid": "detail-target" },
            detail.target.type === "post"
              ? `post:${detail.target.postId}`
              : `user:${detail.target.username}`,
          ),
          React.createElement(
            "button",
            { type: "button", onClick: onBack },
            "detail-back",
          ),
          React.createElement(
            "button",
            { type: "button", onClick: onClearFocus },
            "detail-clear",
          ),
        ),
      ),
  };
});

describe("DeckPage keyboard shortcuts", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/deck");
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

  it("clears the selected post when a modal opens", async () => {
    render(<DeckPage />);

    await waitFor(() =>
      expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
    );

    fireEvent.keyDown(window, { key: "1" });
    await waitFor(() =>
      expect(screen.getByText("101")).toHaveClass("selected"),
    );

    let modal: HTMLDivElement | null = null;
    act(() => {
      modal = document.createElement("div");
      modal.className = "reply-modal-backdrop active";
      document.body.appendChild(modal);
    });
    await waitFor(() =>
      expect(screen.getByText("101")).not.toHaveClass("selected"),
    );
    act(() => { modal?.remove(); });

    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() =>
      expect(screen.getByText("101")).toHaveClass("selected"),
    );

    const help = document.createElement("div");
    help.className = "shortcut-help-backdrop";
    document.body.appendChild(help);
    act(() => { help.classList.add("active"); });
    await waitFor(() =>
      expect(screen.getByText("101")).not.toHaveClass("selected"),
    );
    help.remove();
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

  it("opens a post detail in the column and closes it with Backspace", async () => {
    render(<DeckPage />);

    await waitFor(() =>
      expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
    );

    fireEvent.click(screen.getByTestId("open-home-101"));
    await waitFor(() => expect(screen.getByTestId("detail-home")).toBeTruthy());
    expect(screen.getByTestId("detail-target")).toHaveTextContent("post:101");
    expect(
      screen.getByTestId("posts-home").closest(".deck-column-slot-list"),
    ).toHaveClass("is-covered");
    expect(new URLSearchParams(window.location.search).get("details")).toBe(
      "home:p:101",
    );

    fireEvent.keyDown(window, { key: "Backspace" });

    await waitFor(() => expect(screen.queryByTestId("detail-home")).toBeNull());
    expect(
      screen.getByTestId("posts-home").closest(".deck-column-slot-list"),
    ).not.toHaveClass("is-covered");
    expect(screen.getByText("101")).toHaveClass("selected");
    expect(new URLSearchParams(window.location.search).get("details")).toBeNull();
  });

  it("opens a post detail from the post time link", async () => {
    render(<DeckPage />);

    await waitFor(() =>
      expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
    );

    fireEvent.click(screen.getByTestId("time-home-101"));

    await waitFor(() => expect(screen.getByTestId("detail-home")).toBeTruthy());
    expect(screen.getByTestId("detail-target")).toHaveTextContent("post:101");
  });

  it("closes a user detail opened from the URL with Backspace", async () => {
    window.history.replaceState(
      null,
      "",
      "/deck?details=home%3Au%3Awriter&focus=home",
    );

    render(<DeckPage />);

    await waitFor(() => expect(screen.getByTestId("detail-home")).toBeTruthy());
    expect(screen.getByTestId("detail-target")).toHaveTextContent("user:writer");

    fireEvent.keyDown(window, { key: "Backspace" });

    await waitFor(() => expect(screen.queryByTestId("detail-home")).toBeNull());
    expect(new URLSearchParams(window.location.search).get("details")).toBeNull();
  });

  it("does not close a post detail with Backspace when nothing is focused", async () => {
    render(<DeckPage />);

    await waitFor(() =>
      expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
    );

    fireEvent.click(screen.getByTestId("open-home-101"));
    await waitFor(() => expect(screen.getByTestId("detail-home")).toBeTruthy());

    fireEvent.click(screen.getByText("detail-clear"));
    fireEvent.keyDown(window, { key: "Backspace" });

    await waitFor(() => expect(screen.getByTestId("detail-home")).toBeTruthy());

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("detail-home")).toBeNull());
  });

  it("keeps multiple detail columns open and closes only the active one", async () => {
    render(<DeckPage />);

    await waitFor(() =>
      expect(screen.queryAllByTestId(/^posts-/)).toHaveLength(2),
    );

    fireEvent.click(screen.getByTestId("open-home-101"));
    await waitFor(() => expect(screen.getByTestId("detail-home")).toBeTruthy());

    fireEvent.click(screen.getByTestId("open-social-201"));
    await waitFor(() => expect(screen.getByTestId("detail-social")).toBeTruthy());
    expect(screen.getByTestId("detail-home")).toBeTruthy();

    fireEvent.keyDown(window, { key: "Backspace" });

    await waitFor(() =>
      expect(screen.queryByTestId("detail-social")).toBeNull(),
    );
    expect(screen.getByTestId("detail-home")).toBeTruthy();
  });
});
