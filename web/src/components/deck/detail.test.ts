import { describe, expect, it } from "vitest";
import {
  buildDeckUrl,
  parseDeckDetails,
  sameDetailTarget,
  serializeDeckDetails,
  type DeckDetailMap,
} from "@/components/deck/detail";

describe("deck detail URL state", () => {
  it("round-trips post and user details", () => {
    const details: DeckDetailMap = {
      home: {
        target: { type: "post", postId: 42 },
        originPostId: 42,
        focusedPostId: 42,
        focusActive: true,
      },
      social: {
        target: { type: "user", username: "writer@remote.test" },
        originPostId: null,
        focusedPostId: null,
        focusActive: true,
      },
    };

    expect(serializeDeckDetails(details)).toBe(
      "home:p:42,social:u:writer%40remote.test",
    );

    const url = buildDeckUrl(details, "social");
    expect(url).toBe(
      "/deck?details=home%3Ap%3A42%2Csocial%3Au%3Awriter%2540remote.test&focus=social",
    );

    const parsed = parseDeckDetails(url.slice(url.indexOf("?")));
    expect(parsed.focus).toBe("social");
    expect(parsed.details.home?.target).toEqual({ type: "post", postId: 42 });
    expect(parsed.details.social?.target).toEqual({
      type: "user",
      username: "writer@remote.test",
    });
  });

  it("omits focus when there are no open details", () => {
    expect(buildDeckUrl({}, "home")).toBe("/deck");
  });

  it("ignores malformed entries", () => {
    const parsed = parseDeckDetails(
      "?details=home:p:not-a-number,unknown:p:1,social:x:1,tag:u:",
    );
    expect(parsed.details).toEqual({});
    expect(parsed.focus).toBeNull();
  });

  it("compares detail targets", () => {
    expect(
      sameDetailTarget({ type: "post", postId: 1 }, { type: "post", postId: 1 }),
    ).toBe(true);
    expect(
      sameDetailTarget({ type: "post", postId: 1 }, { type: "post", postId: 2 }),
    ).toBe(false);
    expect(
      sameDetailTarget(
        { type: "user", username: "a" },
        { type: "user", username: "a" },
      ),
    ).toBe(true);
    expect(sameDetailTarget(null, { type: "post", postId: 1 })).toBe(false);
  });
});
