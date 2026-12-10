import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import RemoteBadge from "@/components/RemoteBadge";

describe("RemoteBadge", () => {
  it("shows the remote host", () => {
    render(<RemoteBadge url="https://remote.test/series/1" />);
    expect(screen.getByText(/remote\.test/)).toHaveClass("remote-badge");
  });

  it("renders nothing without a url", () => {
    const { container } = render(<RemoteBadge url="" />);
    expect(container).toBeEmptyDOMElement();
  });
});
