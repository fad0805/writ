import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderHook } from "@testing-library/react";
import type { PostData } from "@/lib/api";
import { useDeckPostShortcuts } from "@/components/deck/useDeckPostShortcuts";

const h = vi.hoisted(() => ({
  push: vi.fn(),
  like: vi.fn(async () => ({ ok: true })),
  unlike: vi.fn(async () => ({ ok: true })),
  bookmark: vi.fn(async () => ({ ok: true })),
  unbookmark: vi.fn(async () => ({ ok: true })),
  boost: vi.fn(async () => ({ ok: true })),
  unboost: vi.fn(async () => ({ ok: true })),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: h.push }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      like: h.like,
      unlike: h.unlike,
      bookmark: h.bookmark,
      unbookmark: h.unbookmark,
      boost: h.boost,
      unboost: h.unboost,
    },
  };
});

function makePost(overrides: Partial<PostData> = {}): PostData {
  return {
    id: 1,
    content: "<p>본문</p>",
    author: { id: 1, username: "writer" },
    liked: false,
    bookmarked: false,
    boosted: false,
    boosts_count: 0,
    likes_count: 0,
    ...overrides,
  } as PostData;
}

function setup(post: PostData) {
  const updatePost = vi.fn();
  renderHook(() =>
    useDeckPostShortcuts({
      selectedPostId: post.id,
      getPost: (id) => (id === post.id ? post : undefined),
      updatePost,
    }),
  );
  return { updatePost };
}

describe("useDeckPostShortcuts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("likes the selected post with f", () => {
    const post = makePost();
    const { updatePost } = setup(post);

    fireEvent.keyDown(window, { key: "f" });

    expect(h.like).toHaveBeenCalledWith(1);
    expect(updatePost).toHaveBeenCalledTimes(1);
    const [id, updater] = updatePost.mock.calls[0];
    expect(id).toBe(1);
    expect(updater(post)).toMatchObject({
      liked: true,
      my_reaction: "★",
      likes_count: 1,
    });
  });

  it("bookmarks the selected post with d", () => {
    const post = makePost();
    const { updatePost } = setup(post);

    fireEvent.keyDown(window, { key: "d" });

    expect(h.bookmark).toHaveBeenCalledWith(1);
    const updater = updatePost.mock.calls[0][1];
    expect(updater(post).bookmarked).toBe(true);
  });

  it("boosts the selected post with b", () => {
    const post = makePost();
    const { updatePost } = setup(post);

    fireEvent.keyDown(window, { key: "b" });

    expect(h.boost).toHaveBeenCalledWith(1);
    const updater = updatePost.mock.calls[0][1];
    expect(updater(post)).toMatchObject({ boosted: true, boosts_count: 1 });
  });

  it("opens the selected post with Enter", () => {
    setup(makePost({ number: "12" }));

    fireEvent.keyDown(window, { key: "Enter" });

    expect(h.push).toHaveBeenCalledWith("/@writer/12");
  });

  it("opens media and toggles content warnings with e and x", () => {
    const post = makePost();
    setup(post);

    const card = document.createElement("div");
    card.className = "post-card selected";
    card.dataset.postId = "1";
    const details = document.createElement("details");
    details.className = "cw-box";
    card.appendChild(details);
    document.body.appendChild(card);

    const mediaHandler = vi.fn();
    const revealHandler = vi.fn();
    const replyHandler = vi.fn();
    window.addEventListener("writ:open-media", mediaHandler);
    window.addEventListener("writ:reveal-post", revealHandler);
    window.addEventListener("writ:reply-post", replyHandler);

    fireEvent.keyDown(window, { key: "e" });
    expect(mediaHandler).toHaveBeenCalled();
    expect((mediaHandler.mock.calls[0][0] as CustomEvent).detail).toEqual({
      postId: 1,
      onlySelected: true,
    });

    fireEvent.keyDown(window, { key: "x" });
    expect(details.open).toBe(true);
    expect(revealHandler).toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "r" });
    expect(replyHandler).toHaveBeenCalled();
    expect((replyHandler.mock.calls[0][0] as CustomEvent).detail).toEqual({
      postId: 1,
      onlySelected: true,
    });

    window.removeEventListener("writ:open-media", mediaHandler);
    window.removeEventListener("writ:reveal-post", revealHandler);
    window.removeEventListener("writ:reply-post", replyHandler);
  });

  it("ignores shortcuts while typing or when a modal is open", () => {
    const post = makePost();
    const { updatePost } = setup(post);

    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(window, { key: "f" });
    expect(updatePost).not.toHaveBeenCalled();

    input.blur();
    const modal = document.createElement("div");
    modal.className = "modal-overlay";
    document.body.appendChild(modal);
    fireEvent.keyDown(window, { key: "f" });
    expect(updatePost).not.toHaveBeenCalled();
  });
});
