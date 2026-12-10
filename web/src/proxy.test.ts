import { describe, expect, it } from "vitest";
import { isSeriesActorPath } from "@/proxy";

describe("isSeriesActorPath", () => {
  it("matches AP series actor and collection URLs", () => {
    expect(isSeriesActorPath("/series/123e4567-e89b-12d3-a456-426614174000")).toBe(true);
    expect(isSeriesActorPath("/series/123e4567-e89b-12d3-a456-426614174000/inbox")).toBe(true);
    expect(isSeriesActorPath("/series/123e4567-e89b-12d3-a456-426614174000/episodes/abc")).toBe(true);
  });

  it("does not match human-facing numeric URLs", () => {
    expect(isSeriesActorPath("/series/123")).toBe(false);
    expect(isSeriesActorPath("/series/123/episodes/4")).toBe(false);
  });
});
