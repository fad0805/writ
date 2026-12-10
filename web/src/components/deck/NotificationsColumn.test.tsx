import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import type { NotificationData } from "@/lib/api";
import type { DeckFrameBase } from "@/components/deck/config";
import { PAGE_SIZE } from "@/components/deck/config";
import NotificationsColumn from "@/components/deck/NotificationsColumn";

const getNotifications = vi.fn();
let streamHandler: ((raw: string) => void) | null = null;

vi.mock("@/lib/api", () => ({
  api: {
    getNotifications: (...args: unknown[]) => getNotifications(...args),
  },
}));

vi.mock("@/lib/emojis", () => ({
  useEmojiList: () => [],
}));

vi.mock("@/lib/notificationStream", () => ({
  onNotificationStream: (cb: (raw: string) => void) => {
    streamHandler = cb;
    return () => {
      streamHandler = null;
    };
  },
}));

vi.mock("@/components/deck/DeckColumnFrame", async () => {
  const React = await import("react");
  return {
    default: ({ children }: { children: React.ReactNode }) =>
      React.createElement("section", null, children),
  };
});

vi.mock("@/components/deck/DeckScrollBody", async () => {
  const React = await import("react");
  return {
    default: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", null, children),
  };
});

vi.mock("@/components/deck/useDeckPostShortcuts", () => ({
  useDeckPostShortcuts: () => {},
}));

vi.mock("@/components/NotificationItem", async () => {
  const React = await import("react");
  return {
    default: ({ n }: { n: NotificationData }) =>
      React.createElement("div", { "data-testid": "notification" }, String(n.id)),
  };
});

const frame: DeckFrameBase = {
  kind: "notifications",
  label: "알림",
  icon: "bell_solid",
  draggingKind: null,
  onDragStart: () => {},
  onDragEnd: () => {},
  onDropColumn: () => {},
  canMoveLeft: false,
  canMoveRight: false,
  onMoveLeft: () => {},
  onMoveRight: () => {},
  onRemove: () => {},
};

function makeNotification(id: number): NotificationData {
  return {
    id,
    type: "follow",
    created_at: "2026-01-01T00:00:00",
    is_read: false,
    from_user: null,
    post: null,
    metadata: {},
  } as NotificationData;
}

describe("NotificationsColumn", () => {
  beforeEach(() => {
    getNotifications.mockReset();
    streamHandler = null;
    (window as unknown as { __unreadNotifs?: number }).__unreadNotifs = 3;
  });

  afterEach(() => {
    delete (window as unknown as { __unreadNotifs?: number }).__unreadNotifs;
  });

  it("marks shown notifications as read and clears the unread mark", async () => {
    getNotifications.mockResolvedValue({
      notifications: [makeNotification(1)],
      has_more: false,
      total: 1,
    });
    const onRead = vi.fn();
    window.addEventListener("notificationsread", onRead);

    render(
      <NotificationsColumn
        frame={frame}
        globalRefresh={0}
        selectedPostId={null}
      />,
    );

    await waitFor(() => {
      expect(getNotifications).toHaveBeenCalledWith(undefined, PAGE_SIZE, 0, true);
      expect(onRead).toHaveBeenCalled();
    });
    expect((window as unknown as { __unreadNotifs?: number }).__unreadNotifs).toBe(0);

    window.removeEventListener("notificationsread", onRead);
  });

  it("marks newly arrived notifications as read on stream sync", async () => {
    getNotifications.mockResolvedValue({
      notifications: [makeNotification(1)],
      has_more: false,
      total: 1,
    });
    const onRead = vi.fn();
    window.addEventListener("notificationsread", onRead);

    render(
      <NotificationsColumn
        frame={frame}
        globalRefresh={0}
        selectedPostId={null}
      />,
    );
    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));

    onRead.mockClear();
    (window as unknown as { __unreadNotifs?: number }).__unreadNotifs = 2;
    getNotifications.mockResolvedValue({
      notifications: [makeNotification(2), makeNotification(1)],
      has_more: false,
      total: 2,
    });
    streamHandler?.(JSON.stringify({ event: "notif", unread: 2 }));

    await waitFor(() => {
      expect(getNotifications).toHaveBeenLastCalledWith(undefined, PAGE_SIZE, 0, true);
      expect(onRead).toHaveBeenCalledTimes(1);
    });
    expect((window as unknown as { __unreadNotifs?: number }).__unreadNotifs).toBe(0);

    window.removeEventListener("notificationsread", onRead);
  });
});
