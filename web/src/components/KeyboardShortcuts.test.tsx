import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import KeyboardShortcuts from "@/components/KeyboardShortcuts";

const h = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  pathname: "/deck",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: h.back, push: h.push }),
  usePathname: () => h.pathname,
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: 1 }, loading: false }),
}));

describe("KeyboardShortcuts Backspace", () => {
  beforeEach(() => {
    h.back.mockClear();
    h.push.mockClear();
    h.pathname = "/deck";
  });

  it("lets the deck own Backspace", () => {
    render(<KeyboardShortcuts />);

    fireEvent.keyDown(document, { key: "Backspace" });

    expect(h.back).not.toHaveBeenCalled();
  });

  it("goes back with Backspace outside the deck", () => {
    h.pathname = "/timeline/home";
    render(<KeyboardShortcuts />);

    fireEvent.keyDown(document, { key: "Backspace" });

    expect(h.back).toHaveBeenCalledTimes(1);
  });
});
