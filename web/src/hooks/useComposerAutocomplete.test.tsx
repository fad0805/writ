import { useRef, useState } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useComposerAutocomplete } from "@/hooks/useComposerAutocomplete";
import type { CustomEmoji } from "@/lib/emojis";

const emojis: CustomEmoji[] = [
  { id: 1, keyword: "blob_happy", file_name: "blob_happy.png", url: "/emojis/blob_happy.png", aliases: ["happy"], category: "기본" },
  { id: 2, keyword: "blob_sad", file_name: "blob_sad.png", url: "/emojis/blob_sad.png", aliases: [], category: "기본" },
  { id: 3, keyword: "remote_emoji", file_name: "remote.png", url: "https://remote.test/remote.png", aliases: [], category: "remote" },
];

vi.mock("@/lib/emojis", () => ({
  getCustomEmojis: vi.fn(async () => emojis),
}));

function useHarness(initial = "") {
  const [content, setContent] = useState(initial);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const autocomplete = useComposerAutocomplete({ content, setContent, taRef });
  return { content, autocomplete };
}

describe("useComposerAutocomplete emoji trigger", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not show emoji suggestions for a bare colon", async () => {
    const { result } = renderHook(() => useHarness());
    act(() => {
      result.current.autocomplete.emoji.detect(":", 1);
    });
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current.autocomplete.emoji.results).toEqual([]);
  });

  it("shows local custom emojis once a character follows the colon", async () => {
    const { result } = renderHook(() => useHarness());
    act(() => {
      result.current.autocomplete.emoji.detect(":b", 2);
    });
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current.autocomplete.emoji.results.map((e) => e.keyword)).toEqual(["blob_happy", "blob_sad"]);
  });

  it("filters custom emojis by the query after the colon", async () => {
    const { result } = renderHook(() => useHarness());
    act(() => {
      result.current.autocomplete.emoji.detect(":blob_s", 7);
    });
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current.autocomplete.emoji.results.map((e) => e.keyword)).toEqual(["blob_sad"]);
  });

  it("inserts the selected emoji after typing a query", async () => {
    const { result } = renderHook(() => useHarness(":b"));
    act(() => {
      result.current.autocomplete.emoji.detect(":b", 2);
    });
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    act(() => {
      result.current.autocomplete.insertEmoji(result.current.autocomplete.emoji.results[0]);
    });
    expect(result.current.content).toBe(":blob_happy: ");
  });
});
