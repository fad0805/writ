import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderCustomEmojis, renderCustomEmojisWithOverrides, renderReaction } from "@/lib/emojis";
import type { CustomEmoji } from "@/lib/emojis";

const emojis: CustomEmoji[] = [
  { keyword: "heart", file_name: "heart.png", url: "https://cdn.example/heart.png", aliases: [] },
  { keyword: "blob_happy", file_name: "blob_happy.png", url: "/local/blob_happy.png", aliases: [] },
];

describe("renderCustomEmojis", () => {
  it("replaces :keyword: with an img tag", () => {
    const out = renderCustomEmojis("i :heart: you", emojis);
    expect(out).toContain('<img src="https://cdn.example/heart.png"');
    expect(out).toContain('alt=":heart:"');
    expect(out).toContain('class="custom-emoji"');
  });

  it("is case-insensitive for keywords", () => {
    const out = renderCustomEmojis("i :HEART: you", emojis);
    expect(out).toContain('src="https://cdn.example/heart.png"');
  });

  it("leaves unknown shortcodes untouched", () => {
    expect(renderCustomEmojis("i :unknown: you", emojis)).toBe("i :unknown: you");
  });

  it("returns input unchanged for empty emoji list", () => {
    expect(renderCustomEmojis("x :heart: y", [])).toBe("x :heart: y");
  });

  it("prefers the longest keyword match", () => {
    const out = renderCustomEmojis(":blob_happy:", emojis);
    expect(out).toContain("/local/blob_happy.png");
  });

  it("honors the size argument while preserving aspect ratio", () => {
    const out = renderCustomEmojis(":heart:", emojis, 16);
    expect(out).toContain('height="16"');
    expect(out).not.toContain('width="16"');
    expect(out).toContain('height:16px;width:auto;');
    expect(out).toContain('object-fit:contain');
  });

  it("uses 25px for post content by default and 18px for reactions", () => {
    expect(renderCustomEmojis(":heart:", emojis)).toContain('height:25px;width:auto;');
    expect(renderReaction(":heart:", emojis)).toContain('height:18px;width:auto;');
  });

  it("escapes unsafe URL characters", () => {
    const evil = { keyword: "evil", file_name: "evil.jpg", url: 'https://cdn.example/a".jpg', aliases: [] } as CustomEmoji;
    const out = renderCustomEmojis(":evil:", [evil]);
    expect(out).not.toContain('src="https://cdn.example/a".jpg"');
  });
});

describe("renderCustomEmojisWithOverrides", () => {
  it("uses the post-specific URL for a shared keyword", () => {
    const override = {
      keyword: "heart",
      file_name: "remote-heart.png",
      url: "https://remote.example/heart.png",
      aliases: [],
    } as CustomEmoji;
    const out = renderCustomEmojisWithOverrides(":heart:", emojis, [override]);
    expect(out).toContain('src="https://remote.example/heart.png"');
    expect(out).not.toContain('src="https://cdn.example/heart.png"');
  });

  it("renders an override keyword that is missing from the base list", () => {
    const extra = {
      keyword: "new_blob",
      file_name: "new_blob.png",
      url: "https://remote.example/new_blob.png",
      aliases: [],
    } as CustomEmoji;
    const out = renderCustomEmojisWithOverrides(":new_blob: :heart:", emojis, [extra]);
    expect(out).toContain('src="https://remote.example/new_blob.png"');
    expect(out).toContain('src="https://cdn.example/heart.png"');
  });
});

describe("renderReaction", () => {
  it("escapes HTML in the reaction text", () => {
    expect(renderReaction("<script>", emojis)).not.toContain("<script>");
    expect(renderReaction("<script>", emojis)).toContain("&lt;script&gt;");
  });
});

describe("getCustomEmojis after injectEmojis", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    delete window.__emojiCache;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("still loads local emojis when a remote emoji was injected first", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        emojis: [{ id: 1, keyword: "local_blob", file_name: "local_blob.png", url: "/emojis/local/local_blob.png", aliases: [], category: "기본" }],
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const mod = await import("@/lib/emojis");
    mod.injectEmojis([{ keyword: "remote_blob", file_name: "remote_blob.png", url: "https://remote.test/remote_blob.png", aliases: [] }]);

    const list = await mod.getCustomEmojis();
    expect(list.map((e) => e.keyword)).toEqual(["local_blob", "remote_blob"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await mod.getCustomEmojis();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("merges injected remote emojis into the localStorage cache instead of only returning them", async () => {
    localStorage.setItem("emoji_cache", JSON.stringify([
      { id: 2, keyword: "cached_local", file_name: "cached_local.png", url: "/emojis/local/cached_local.png", aliases: [], category: "기본" },
    ]));
    localStorage.setItem("emoji_cache_ts", String(Date.now() + 1000));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const mod = await import("@/lib/emojis");
    mod.injectEmojis([{ keyword: "remote_blob", file_name: "remote_blob.png", url: "https://remote.test/remote_blob.png", aliases: [] }]);

    const list = await mod.getCustomEmojis();
    expect(list.map((e) => e.keyword)).toEqual(["cached_local", "remote_blob"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
