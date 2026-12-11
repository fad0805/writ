import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import MediaViewer from "@/components/MediaViewer";

const media = [
  { url: "/uploads/a.png", type: "image" },
  { url: "/uploads/b.png", type: "image" },
];

describe("MediaViewer keyboard", () => {
  it("prevents arrow keys from scrolling the page while navigating media", () => {
    const onIndexChange = vi.fn();
    render(
      <MediaViewer
        media={media}
        index={0}
        onIndexChange={onIndexChange}
        onClose={vi.fn()}
      />,
    );

    const notPrevented = fireEvent.keyDown(window, { key: "ArrowRight" });

    expect(notPrevented).toBe(false);
    expect(onIndexChange).toHaveBeenCalledWith(1);
  });

  it("still prevents arrow key scrolling at the first media", () => {
    const onIndexChange = vi.fn();
    render(
      <MediaViewer
        media={media}
        index={0}
        onIndexChange={onIndexChange}
        onClose={vi.fn()}
      />,
    );

    const notPrevented = fireEvent.keyDown(window, { key: "ArrowLeft" });

    expect(notPrevented).toBe(false);
    expect(onIndexChange).not.toHaveBeenCalled();
  });
});
