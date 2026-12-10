import { describe, expect, it } from "vitest";
import { actorUrlFromHandle } from "@/lib/api";

describe("actorUrlFromHandle", () => {
  it("uses http for localhost with a port", () => {
    expect(actorUrlFromHandle("@test@localhost:3000")).toBe(
      "http://localhost:3000/users/test",
    );
  });

  it("uses https for normal domains", () => {
    expect(actorUrlFromHandle("alice@example.com")).toBe(
      "https://example.com/users/alice",
    );
  });

  it("rejects non-handle text", () => {
    expect(actorUrlFromHandle("hello world")).toBeNull();
  });
});
