"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type NotificationData, type PostData } from "@/lib/api";
import NotificationItem from "@/components/NotificationItem";
import { useEmojiList } from "@/lib/emojis";
import { onNotificationStream } from "@/lib/notificationStream";
import DeckColumnFrame from "./DeckColumnFrame";
import DeckScrollBody from "./DeckScrollBody";
import type { DeckFrameBase } from "./config";
import { PAGE_SIZE } from "./config";
import { mergeNewFirst } from "./helpers";
import { useDeckPostShortcuts } from "./useDeckPostShortcuts";

export default function NotificationsColumn({
  frame,
  globalRefresh,
  selectedPostId,
  onOpenPost,
}: {
  frame: DeckFrameBase;
  globalRefresh: number;
  selectedPostId: number | null;
  onOpenPost?: (post: PostData) => void;
}) {
  const emojis = useEmojiList();
  const [notifs, setNotifs] = useState<NotificationData[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const loadingMoreRef = useRef(false);
  const generationRef = useRef("");
  const requestKey = `notifications|${reloadKey}|${globalRefresh}`;
  const loading = loadedKey !== requestKey;
  const error = errorKey === requestKey && !loading;

  // 덱의 알림 칼럼은 항상 펼쳐져 있으므로, 여기에 노출된 알림은 본 것으로 취급한다.
  // 읽음 처리와 함께 사이드바/모바일 내비의 새 알림 표시도 즉시 지운다.
  const markVisibleAsRead = useCallback(() => {
    if (typeof window === "undefined") return;
    (window as unknown as { __unreadNotifs?: number }).__unreadNotifs = 0;
    window.dispatchEvent(new Event("notificationsread"));
  }, []);

  useEffect(() => {
    let cancelled = false;
    generationRef.current = requestKey;
    api
      .getNotifications(undefined, PAGE_SIZE, 0, true)
      .then((data) => {
        if (cancelled) return;
        setNotifs(data.notifications);
        setOffset(data.notifications.length);
        setHasMore(data.has_more);
        setErrorKey(null);
        setLoadedKey(requestKey);
        markVisibleAsRead();
      })
      .catch(() => {
        if (cancelled) return;
        setNotifs([]);
        setOffset(0);
        setHasMore(false);
        setErrorKey(requestKey);
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey, markVisibleAsRead]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const generation = generationRef.current;
    try {
      const data = await api.getNotifications(undefined, PAGE_SIZE, offset, false);
      if (generation !== generationRef.current) return;
      setNotifs((prev) => {
        const seen = new Set(prev.map((n) => n.id));
        return [...prev, ...data.notifications.filter((n) => !seen.has(n.id))];
      });
      setOffset((prev) => prev + data.notifications.length);
      setHasMore(data.has_more);
    } catch {
      // 다음 스크롤에서 재시도
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, offset]);

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);

  const sync = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    try {
      const data = await api.getNotifications(undefined, PAGE_SIZE, 0, true);
      setNotifs((prev) => mergeNewFirst(prev, data.notifications));
      markVisibleAsRead();
    } catch {
      // 다음 이벤트에서 재시도
    }
  }, [markVisibleAsRead]);

  const handleApprove = useCallback(async (username: string) => {
    try {
      await fetch(`/api/users/${encodeURIComponent(username)}/approve-follow`, { method: "POST", credentials: "include" });
      setNotifs((prev) => prev.filter((n) => !(n.type === "follow_request" && n.from_user?.username === username)));
    } catch {}
  }, []);

  const handleReject = useCallback(async (username: string) => {
    try {
      await fetch(`/api/users/${encodeURIComponent(username)}/reject-follow`, { method: "POST", credentials: "include" });
      setNotifs((prev) => prev.filter((n) => !(n.type === "follow_request" && n.from_user?.username === username)));
    } catch {}
  }, []);

  const handleRemove = useCallback((id: number) => {
    setNotifs((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const posts = notifs.flatMap((n) => (n.post ? [n.post] : []));

  useDeckPostShortcuts({
    selectedPostId,
    getPost: (id) => posts.find((post) => post.id === id),
    updatePost: (id, updater) =>
      setNotifs((prev) =>
        prev.map((n) =>
          n.post && n.post.id === id ? { ...n, post: updater(n.post) } : n,
        ),
      ),
    onOpen: onOpenPost,
  });

  useEffect(() => {
    (window as unknown as { __deckNotifVisible?: boolean }).__deckNotifVisible = true;
    window.dispatchEvent(new CustomEvent("decknotifvisible", { detail: true }));
    return () => {
      (window as unknown as { __deckNotifVisible?: boolean }).__deckNotifVisible = false;
      window.dispatchEvent(new CustomEvent("decknotifvisible", { detail: false }));
    };
  }, []);

  useEffect(() => onNotificationStream(() => { void sync(); }), [sync]);

  return (
    <DeckColumnFrame frame={{ ...frame, count: notifs.length }} onRefresh={refresh}>
      <DeckScrollBody
        loading={loading}
        error={error}
        isEmpty={notifs.length === 0}
        emptyText="알림이 없습니다."
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
        onRetry={refresh}
      >
        {notifs.map((n) => (
          <NotificationItem
            key={n.id}
            n={n}
            emojiMap={emojis}
            onApprove={handleApprove}
            onReject={handleReject}
            onRemove={handleRemove}
            selectedPostId={selectedPostId}
          />
        ))}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}
