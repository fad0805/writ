import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PostData } from "@/lib/api";
import { RewriteProvider, useRewrite } from "./RewriteProvider";

vi.mock("./PostForm", () => ({
  default: ({ initialContent }: { initialContent?: string }) => (
    <textarea
      className="textarea-ta"
      aria-label="rewrite-content"
      defaultValue={initialContent}
    />
  ),
}));

const post = {
  id: 1,
  number: "1",
  content: "<p>hello</p>",
  author: { id: 1, username: "me", display_name: "me", avatar: "" },
  visibility: "public",
  summary: "",
  created_at: null,
  ap_id: "",
  likes_count: 0,
  boosts_count: 0,
  replies_count: 0,
  liked: false,
  boosted: false,
  bookmarked: false,
  is_mine: true,
  reply_context: null,
  media_attachments: [],
} as unknown as PostData;

function Trigger() {
  const rewrite = useRewrite();
  return (
    <button
      type="button"
      onClick={() =>
        rewrite?.openRewrite({ post, initialContent: "다시 쓸 내용" })
      }
    >
      open
    </button>
  );
}

describe("RewriteProvider", () => {
  it("opens the rewrite modal outside of the card that requested it", async () => {
    render(
      <RewriteProvider>
        <Trigger />
      </RewriteProvider>,
    );

    fireEvent.click(screen.getByText("open"));

    expect(await screen.findByText("지우고 다시 쓰기")).toBeInTheDocument();
    const textarea = screen.getByLabelText("rewrite-content");
    expect(textarea).toHaveValue("다시 쓸 내용");
    await waitFor(() => expect(textarea).toHaveFocus());
  });
});
