import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PostForm from "@/components/PostForm";
import type { CustomEmoji } from "@/lib/emojis";

const emojis: CustomEmoji[] = [
  { id: 1, keyword: "blob_happy", file_name: "blob_happy.png", url: "/emojis/blob_happy.png", aliases: ["happy"], category: "기본" },
  { id: 2, keyword: "blob_sad", file_name: "blob_sad.png", url: "/emojis/blob_sad.png", aliases: [], category: "기본" },
];

vi.mock("@/lib/emojis", () => ({
  getCustomEmojis: vi.fn(async () => emojis),
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

describe("PostForm emoji autocomplete", () => {
  it("does not show custom emoji suggestions for a bare colon", async () => {
    const user = userEvent.setup();
    render(<PostForm />);
    const ta = screen.getByPlaceholderText("무얼 쓰고 계신가요?");
    await user.type(ta, ":");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(screen.queryByAltText("blob_happy")).not.toBeInTheDocument();
  });

  it("shows custom emoji suggestions when typing a colon and one letter", async () => {
    const user = userEvent.setup();
    render(<PostForm />);
    const ta = screen.getByPlaceholderText("무얼 쓰고 계신가요?");
    await user.type(ta, ":b");
    await waitFor(() => {
      expect(screen.getByAltText("blob_happy")).toBeInTheDocument();
    });
  });
});
