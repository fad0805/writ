"use client";
import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { api, NotificationData, User } from "@/lib/api";
import Icon from "@/components/Icon";
import DirectUserCard from "@/components/DirectUserCard";
import InfiniteScroll from "@/components/InfiniteScroll";
import NotificationItem from "@/components/NotificationItem";
import { getCustomEmojis, CustomEmoji } from "@/lib/emojis";

type DirectUserData = User & {
  latest_previews?: { text: string; is_me: boolean }[];
  latest_time?: string;
};

const FILTERS = [
  { value: "", label: "전체", icon: "bell" },
  { value: "mention", label: "멘션", icon: "mention" },
  { value: "like", label: "즐겨찾기", icon: "star_filled" },
  { value: "boost", label: "재게시", icon: "refresh" },
  { value: "follow", label: "팔로우", icon: "user_solid" },
  { value: "new_episode", label: "시리즈", icon: "book" },
  { value: "direct", label: "다이렉트", icon: "direct" },
];

export default function NotificationsPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!authLoading && !user) router.replace("/login");
  }, [user, authLoading, router]);

  const [notifs, setNotifs] = useState<NotificationData[]>([]);
  const [directGroups, setDirectGroups] = useState<DirectUserData[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const offsetRef = useRef(20);
  const [emojiMap, setEmojiMap] = useState<CustomEmoji[]>([]);
  const touchStartX = useRef(0);

  useEffect(() => {
    const h = (e: TouchEvent) => { touchStartX.current = e.touches[0].clientX; };
    document.addEventListener("touchstart", h, { passive: true });
    return () => document.removeEventListener("touchstart", h);
  }, []);

  useEffect(() => {
    const h = (e: TouchEvent) => {
      const dx = e.changedTouches[0].clientX - touchStartX.current;
      if (Math.abs(dx) > 100) {
        const idx = FILTERS.findIndex((f) => f.value === filter);
        if (dx > 0 && idx > 0) setFilter(FILTERS[idx - 1].value);
        else if (dx < 0 && idx < FILTERS.length - 1) setFilter(FILTERS[idx + 1].value);
      }
    };
    document.addEventListener("touchend", h, { passive: true });
    return () => document.removeEventListener("touchend", h);
  }, [filter]);

  useEffect(() => {
    let id: ReturnType<typeof setTimeout> | undefined;
    try {
      const saved = sessionStorage.getItem("notif_filter");
      if (saved) {
        sessionStorage.removeItem("notif_filter");
        id = setTimeout(() => setFilter(saved), 0);
      }
    } catch {}
    return () => { if (id) clearTimeout(id); };
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || !user) return;
    setLoadingMore(true);
    try {
      const myUser = user.id;
      const currentOffset = offsetRef.current;
      const data = await api.getNotifications(filter || undefined, 5, currentOffset);
      if (user.id === myUser) {
        setNotifs((prev) => { const merged = [...prev, ...data.notifications]; if (merged.length >= 200) setHasMore(false); return merged; });
        setHasMore(data.has_more);
        offsetRef.current = currentOffset + 5;
      }
    } catch {}
    setLoadingMore(false);
  }, [filter, hasMore, loadingMore, user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const myUser = user.id;
    (async () => {
      try {
        if (filter === "direct") {
          const res = await fetch("/api/notifications/direct-threads", { credentials: "include" });
          const data = await res.json();
          if (user.id !== myUser) return;
          if (!cancelled) { setDirectGroups(data.users || []); setNotifs([]); }
        } else {
          const data = await api.getNotifications(filter || undefined, 20, 0);
          if (user.id !== myUser) return;
          if (!cancelled) {
            setNotifs(data.notifications);
            setHasMore(data.has_more);
            offsetRef.current = 20;
            setDirectGroups([]);
          }
        }
      } catch {}
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [filter, user]);
  useEffect(() => { window.dispatchEvent(new Event("notificationsread")); }, []);
  useEffect(() => { getCustomEmojis().then(setEmojiMap); }, []);
  useEffect(() => {
    if (!user || filter === "direct") return;
    let timeout: ReturnType<typeof setTimeout>;
    const handler = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        api.getNotifications(undefined, 5, 0, false).then((data) => {
          setNotifs((prev) => {
            const existing = new Set(prev.map((n) => n.id));
            const newItems = data.notifications.filter((n) => !existing.has(n.id));
            if (newItems.length === 0) return prev;
            return [...newItems, ...prev];
          });
          setHasMore(data.has_more);
        }).catch(() => {});
      }, 300);
    };
    window.addEventListener("notifchange", handler);
    return () => { clearTimeout(timeout); window.removeEventListener("notifchange", handler); };
  }, [filter, user]);

  const handleApprove = useCallback(async (username: string) => {
    try {
      await fetch(`/api/users/${username}/approve-follow`, { method: "POST", credentials: "include" });
      setNotifs((prev) => prev.filter((n) => !(n.type === "follow_request" && n.from_user?.username === username)));
    } catch {}
  }, []);

  const handleReject = useCallback(async (username: string) => {
    try {
      await fetch(`/api/users/${username}/reject-follow`, { method: "POST", credentials: "include" });
      setNotifs((prev) => prev.filter((n) => !(n.type === "follow_request" && n.from_user?.username === username)));
    } catch {}
  }, []);

  const tabsRef = useRef<HTMLDivElement>(null);
  const updateTabMask = useCallback(() => {
    const el = tabsRef.current;
    if (!el) return;
    const atStart = el.scrollLeft <= 2;
    const atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2;
    const fadeSize = 20;
    const leftFade = atStart ? 0 : fadeSize;
    const rightFade = atEnd ? 0 : fadeSize;
    el.style.maskImage = `linear-gradient(to right, transparent ${leftFade}px, black ${leftFade}px, black calc(100% - ${rightFade}px), transparent calc(100% - ${rightFade}px))`;
    el.style.webkitMaskImage = el.style.maskImage;
  }, []);
  useEffect(() => {
    updateTabMask();
    window.addEventListener("resize", updateTabMask);
    return () => window.removeEventListener("resize", updateTabMask);
  }, [updateTabMask]);

  const handleMarkAllRead = useCallback(async () => {
    try {
      if (filter === "direct") {
        const res = await fetch("/api/notifications/direct-threads", { credentials: "include" });
        const data = await res.json();
        setDirectGroups(data.users || []);
      } else {
        const unreadIds = notifs.filter(n => !n.is_read).map(n => n.id);
        if (unreadIds.length === 0) return;
        await api.getNotifications(filter || undefined, 20, 0, true);
      }
      setNotifs((prev) => prev.map((n) => ({ ...n, is_read: true })));
      window.dispatchEvent(new Event("notificationsread"));
      window.dispatchEvent(new Event("notifchange"));
    } catch {}
  }, [filter, notifs]);

  if (authLoading) return <div className="empty-state">로딩 중...</div>;
  if (!user) return null;

  return (
    <>
      <div className="notif-header-row">
        <h2 className="notif-header-title">
          <Icon name="bell" /> 알림
        </h2>
        <button onClick={handleMarkAllRead} className="btn btn-small notif-mark-read" disabled={!notifs.some(n => !n.is_read)} style={{ opacity: notifs.some(n => !n.is_read) ? 1 : 0.4 }}>
          모두 읽음
        </button>
      </div>
      <div className="notif-tabs" ref={tabsRef} onScroll={updateTabMask}>
        {FILTERS.map((f) => (
          <button
            key={f.value}
            onClick={() => setFilter(f.value)}
            className={`notif-tab${f.value === filter ? " active" : ""}`}
          >
            <Icon name={f.icon} /> {f.label}
          </button>
        ))}
      </div>
      {loading ? (
        <p className="empty-state">로딩 중...</p>
      ) : filter === "direct" ? (
        directGroups.length === 0 ? (
          <p className="empty-state">다이렉트 메시지가 없습니다.</p>
        ) : directGroups.map((u) => (
          <DirectUserCard key={u.id} user={u} />
        ))
      ) : notifs.length === 0 ? (
        <p className="empty-state">알림이 없습니다.</p>
      ) : (
        <InfiniteScroll hasMore={hasMore} loadingMore={loadingMore} loadMore={loadMore}>
        {notifs.map((n) => (
          <NotificationItem
            key={n.id}
            n={n}
            emojiMap={emojiMap}
            onApprove={handleApprove}
            onReject={handleReject}
            onRemove={(id) => setNotifs((prev) => prev.filter((x) => x.id !== id))}
          />
        ))}
        </InfiniteScroll>
      )}
    </>
  );
}
