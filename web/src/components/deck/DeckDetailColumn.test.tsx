import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import DeckDetailColumn from "@/components/deck/DeckDetailColumn";
import type { DeckDetailState, DeckDetailTarget } from "@/components/deck/detail";

vi.mock("@/components/Icon", () => ({ default: () => null }));

vi.mock("@/components/post/PostDetailView", async () => {
  const React = await import("react");
  return {
    default: ({
      postId,
      selectedPostId,
      active,
    }: {
      postId: number;
      selectedPostId: number | null;
      active: boolean;
    }) =>
      React.createElement(
        "div",
        { "data-testid": "post-detail" },
        `${postId}:${selectedPostId}:${active}`,
      ),
  };
});

vi.mock("@/components/profile/ProfileView", async () => {
  const React = await import("react");
  return {
    default: ({
      username,
      selectedPostId,
    }: {
      username: string;
      selectedPostId: number | null;
    }) =>
      React.createElement(
        "div",
        { "data-testid": "profile-detail" },
        `${username}:${selectedPostId}`,
      ),
  };
});

function makeDetail(target: DeckDetailTarget): DeckDetailState {
  return {
    target,
    originPostId: null,
    focusedPostId: target.type === "post" ? target.postId : 42,
    focusActive: true,
  };
}

describe("DeckDetailColumn", () => {
  it("renders a post detail and reports back/clear", () => {
    const onBack = vi.fn();
    const onOpenPost = vi.fn();
    const onClearFocus = vi.fn();
    const { container } = render(
      <DeckDetailColumn
        kind="home"
        sourceLabel="홈"
        detail={makeDetail({ type: "post", postId: 7 })}
        active
        onBack={onBack}
        onOpenPost={onOpenPost}
        onClearFocus={onClearFocus}
      />,
    );

    expect(screen.getByTestId("post-detail")).toHaveTextContent("7:7:true");
    fireEvent.click(screen.getByTitle("뒤로 (Backspace)"));
    expect(onBack).toHaveBeenCalledTimes(1);

    const body = container.querySelector(".deck-column-detail-body")!;
    fireEvent.click(body);
    expect(onClearFocus).toHaveBeenCalledTimes(1);
  });

  it("renders a user detail", () => {
    render(
      <DeckDetailColumn
        kind="home"
        sourceLabel="홈"
        detail={makeDetail({ type: "user", username: "writer" })}
        active
        onBack={vi.fn()}
        onOpenPost={vi.fn()}
        onClearFocus={vi.fn()}
      />,
    );

    expect(screen.getByTestId("profile-detail")).toHaveTextContent("writer:42");
    expect(screen.queryByTestId("post-detail")).toBeNull();
  });
});
