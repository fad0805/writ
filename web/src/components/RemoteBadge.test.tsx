import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import RemoteBadge from "@/components/RemoteBadge";

describe("RemoteBadge", () => {
  it("links to the remote page without showing the host", () => {
    render(<RemoteBadge url="https://remote.test/series/1" />);
    const link = screen.getByRole("link", { name: /원본 보기/ });
    expect(link).toHaveClass("remote-link");
    expect(link).toHaveAttribute("href", "https://remote.test/series/1");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.queryByText(/remote\.test/)).toBeNull();
  });

  it("renders nothing without a url", () => {
    const { container } = render(<RemoteBadge url="" />);
    expect(container).toBeEmptyDOMElement();
  });
});
