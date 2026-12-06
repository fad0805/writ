"use client";
import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  api,
  NotificationData,
  PostData,
  SearchResults,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import PostCard from "@/components/PostCard";
import Icon from "@/components/Icon";
import Avatar from "@/components/Avatar";
import { formatRelative } from "@/lib/postContent";
import { injectEmojis } from "@/lib/emojis";
import { onNotificationStream } from "@/lib/notificationStream";
import { onTimelineStream } from "@/lib/timelineStream";
import { storageGet, storageSet } from "@/lib/storage";
import { useMediaQuery } from "@/lib/useMediaQuery";

const COLUMN_DEFS = [
  { kind: "home", label: "홈", icon: "home" },
  { kind: "social", label: "소셜", icon: "users" },
  { kind: "local", label: "로컬", icon: "buildings" },
  { kind: "federated", label: "연합", icon: "globe" },
  { kind: "notifications", label: "알림", icon: "bell_solid" },
  { kind: "search", label: "검색", icon: "search" },
  { kind: "tag", label: "태그", icon: "tag" },
  { kind: "bookmarks", label: "북마크", icon: "bookmark_solid" },
  { kind: "favorites", label: "즐겨찾기", icon: "star_filled" },
] as const;

type ColumnKind = (typeof COLUMN_DEFS)[number]["kind"];
type TimelineKind = "home" | "social" | "local" | "federated";
type ListingKind = "bookmarks" | "favorites";

interface DeckColumnConfig {
  kind: ColumnKind;
  tag?: string;
}

const DEFAULT_COLUMNS: DeckColumnConfig[] = [
  { kind: "home" },
  { kind: "social" },
  { kind: "local" },
  { kind: "federated" },
];
const STORAGE_KEY = "writ:deck:columns:v2";
const LEGACY_STORAGE_KEY = "writ:deck:columns:v1";
const PAGE_SIZE = 20;

const NOTIF_ICONS: Record<string, string> = {
  follow: "user_solid",
  follow_request: "user_solid",
  like: "star_filled",
  boost: "refresh",
  reply: "mention",
  mention: "mention",
  post: "bell_solid",
  moderation: "shield_filled",
  new_episode: "book",
  poll_ended: "chart",
  archive: "archive",
};

const NOTIF_TEXT: Record<string, string> = {
  follow: "님이 회원님을 팔로우했습니다",
  follow_request: "님이 팔로우를 요청했습니다",
  like: "님이 회원님의 글을 즐겨찾기했습니다",
  boost: "님이 회원님의 글을 부스트했습니다",
  reply: "님이 답글을 남겼습니다",
  mention: "님이 회원님을 언급했습니다",
  post: "님이 새 글을 작성했습니다",
  new_episode: "님이 새 에피소드를 작성했습니다",
  moderation: "중재 조치가 적용되었습니다",
  poll_ended: "참여한 투표가 끝났습니다",
  archive: "아카이브가 준비되었습니다",
};

function isTimelineKind(value: unknown): value is TimelineKind {
  return value === "home" || value === "social" || value === "local" || value === "federated";
}

function isColumnKind(value: unknown): value is ColumnKind {
  return typeof value === "string" && COLUMN_DEFS.some((def) => def.kind === value);
}

function loadColumns(): DeckColumnConfig[] {
  const raw = storageGet(STORAGE_KEY);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid: DeckColumnConfig[] = [];
        for (const item of parsed) {
          if (typeof item === "string") {
            if (isColumnKind(item)) valid.push({ kind: item });
          } else if (item && typeof item === "object" && "kind" in item) {
            const kind = (item as { kind: unknown }).kind;
            if (!isColumnKind(kind)) continue;
            const tagValue = (item as { tag?: unknown }).tag;
            if (kind === "tag" && typeof tagValue === "string") {
              valid.push({ kind, tag: tagValue });
            } else {
              valid.push({ kind });
            }
          }
        }
        if (valid.length || parsed.length === 0) return valid;
      }
    } catch {
      // fall through to legacy/default
    }
  }

  const legacy = storageGet(LEGACY_STORAGE_KEY);
  if (legacy) {
    try {
      const parsed: unknown = JSON.parse(legacy);
      if (Array.isArray(parsed)) {
        const valid = parsed
          .filter(isTimelineKind)
          .map((kind): DeckColumnConfig => ({ kind }));
        if (valid.length) return valid;
      }
    } catch {
      // fall through to default
    }
  }

  return DEFAULT_COLUMNS;
}

function mergeUniquePosts(prev: PostData[], incoming: PostData[]): PostData[] {
  const seen = new Set(prev.map((p) => p.id));
  return [...prev, ...incoming.filter((p) => !seen.has(p.id))];
}

function mergeNewFirst<T extends { id: number }>(prev: T[], incoming: T[]): T[] {
  const fresh = new Map(incoming.map((item) => [item.id, item]));
  const updated = prev.map((item) => fresh.get(item.id) ?? item);
  const existing = new Set(prev.map((item) => item.id));
  return [...incoming.filter((item) => !existing.has(item.id)), ...updated];
}

interface StreamPostData extends PostData {
  type?: "delete" | "update" | "profile_update";
  user_id?: number;
  avatar?: string;
}

function mergeStreamUpdate(existing: PostData, incoming: PostData): PostData {
  return {
    ...existing,
    ...incoming,
    liked: existing.liked,
    bookmarked: existing.bookmarked,
    boosted: existing.boosted,
    my_vote: existing.my_vote,
    my_reaction: existing.my_reaction,
    is_mine: existing.is_mine,
    is_following_author: existing.is_following_author,
  };
}

function normalizeIncomingBoost(post: PostData, viewerId: number | null): PostData {
  if (!post.boost_of_id) return post;
  const boostedBy = post.boosted_by || [];
  return {
    ...post,
    boosted: post.boosted || (viewerId != null && boostedBy.some((u) => u.id === viewerId)),
    is_mine: viewerId != null && post.author ? post.author.id === viewerId : post.is_mine,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function postMatchesTag(post: PostData, tag: string): boolean {
  const name = tag.replace(/^#+/, "").trim();
  if (!name) return false;
  const pattern = new RegExp(`#${escapeRegExp(name)}(?![\\w가-힣])`, "i");
  return pattern.test(post.content || "");
}

function postMatchesQuery(post: PostData, query: string): boolean {
  const value = query.trim();
  if (!value) return false;
  if (value.startsWith("#")) return postMatchesTag(post, value);
  const text = (post.content || "").replace(/<[^>]*>/g, " ").toLowerCase();
  return text.includes(value.toLowerCase());
}

interface DeckFrameBase {
  kind: ColumnKind;
  label: string;
  icon: string;
  draggingKind: ColumnKind | null;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDropColumn: () => void;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onRemove: () => void;
}

function DeckColumnFrame({
  frame,
  onRefresh,
  children,
}: {
  frame: DeckFrameBase & { count?: number };
  onRefresh: () => void;
  children: ReactNode;
}) {
  const [dragOver, setDragOver] = useState(false);
  const isDragging = frame.draggingKind === frame.kind;
  const dragActive = frame.draggingKind !== null;

  return (
    <section
      className={`deck-column${isDragging ? " is-dragging" : ""}${dragOver ? " is-drag-over" : ""}`}
      aria-label={`${frame.label} 칼럼`}
      data-column-kind={frame.kind}
      onDragOver={(event) => {
        if (!dragActive || isDragging) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }}
      onDragEnter={() => {
        if (dragActive && !isDragging) setDragOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setDragOver(false);
        }
      }}
      onDrop={(event) => {
        if (!dragActive || isDragging) return;
        event.preventDefault();
        setDragOver(false);
        frame.onDropColumn();
      }}
    >
      <header className="deck-column-header">
        <div className="deck-column-title">
          <span
            className="deck-drag-handle"
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", frame.kind);
              frame.onDragStart();
            }}
            onDragEnd={frame.onDragEnd}
            title="드래그해서 순서 변경"
          >
            <Icon name="drag" size={14} />
          </span>
          <Icon name={frame.icon} />
          <span>{frame.label}</span>
          {frame.count !== undefined && (
            <span className="deck-column-count">{frame.count}</span>
          )}
        </div>
        <div className="deck-column-actions">
          <button
            type="button"
            className="action-btn"
            onClick={frame.onMoveLeft}
            disabled={!frame.canMoveLeft}
            title="왼쪽으로 이동"
            aria-label={`${frame.label} 칼럼을 왼쪽으로 이동`}
          >
            <Icon name="chevron_left" size={14} />
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={frame.onMoveRight}
            disabled={!frame.canMoveRight}
            title="오른쪽으로 이동"
            aria-label={`${frame.label} 칼럼을 오른쪽으로 이동`}
          >
            <Icon name="chevron_right" size={14} />
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={onRefresh}
            title="새로고침"
            aria-label={`${frame.label} 새로고침`}
          >
            <Icon name="refresh" size={14} />
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={frame.onRemove}
            title="칼럼 닫기"
            aria-label={`${frame.label} 칼럼 닫기`}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </header>
      {children}
    </section>
  );
}

function DeckScrollBody({
  loading,
  error,
  isEmpty,
  emptyText,
  hasMore,
  loadingMore,
  onLoadMore,
  onRetry,
  showEnd = true,
  children,
}: {
  loading: boolean;
  error: boolean;
  isEmpty: boolean;
  emptyText: string;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  showEnd?: boolean;
  children: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(loadingMore);

  useEffect(() => {
    loadingRef.current = loadingMore;
  }, [loadingMore]);

  useEffect(() => {
    if (loading && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [loading]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || loadingRef.current || !hasMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 320) {
      loadingRef.current = true;
      onLoadMore();
    }
  };

  return (
    <div className="deck-column-posts" ref={scrollRef} onScroll={handleScroll}>
      {loading ? (
        <p className="empty-state deck-column-state">불러오는 중...</p>
      ) : error ? (
        <div className="empty-state deck-column-state">
          <p>불러오지 못했습니다.</p>
          <button type="button" className="btn btn-small btn-outline" onClick={onRetry}>
            다시 시도
          </button>
        </div>
      ) : isEmpty ? (
        <p className="empty-state deck-column-state">{emptyText}</p>
      ) : (
        <>
          {children}
          {loadingMore && <p className="empty-state deck-column-state">불러오는 중...</p>}
          {!loadingMore && !hasMore && showEnd && <p className="deck-column-end">끝</p>}
        </>
      )}
    </div>
  );
}

function TimelineColumn({
  kind,
  frame,
  globalRefresh,
  viewerId,
}: {
  kind: TimelineKind;
  frame: DeckFrameBase;
  globalRefresh: number;
  viewerId: number | null;
}) {
  const [posts, setPosts] = useState<PostData[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const loadingMoreRef = useRef(false);
  const generationRef = useRef("");
  const requestKey = `${kind}|${reloadKey}|${globalRefresh}`;
  const loading = loadedKey !== requestKey;
  const error = errorKey === requestKey && !loading;

  useEffect(() => {
    let cancelled = false;
    generationRef.current = requestKey;
    api
      .timeline(kind, PAGE_SIZE)
      .then((data) => {
        if (cancelled) return;
        setPosts(data.posts);
        setCursor(data.cursor ?? null);
        setHasMore(data.has_more);
        setErrorKey(null);
        setLoadedKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setPosts([]);
        setCursor(null);
        setHasMore(false);
        setErrorKey(requestKey);
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey, kind]);

  useEffect(() => {
    const deleted = new Set<number>();
    return onTimelineStream(kind, (raw) => {
      try {
        const data = JSON.parse(raw) as StreamPostData;
        if (data._emojis) injectEmojis(data._emojis);
        if (typeof data.id !== "number") return;

        if (data.type === "delete") {
          deleted.add(data.id);
          setPosts((prev) => prev.filter((p) => p.id !== data.id));
          return;
        }
        if (data.type === "update") {
          setPosts((prev) =>
            prev.map((p) => {
              if (p.id === data.id) return mergeStreamUpdate(p, data);
              if (p.boost_of_id === data.id) {
                return { ...mergeStreamUpdate(p, data), id: p.id };
              }
              return p;
            }),
          );
          return;
        }
        if (data.type === "profile_update") {
          if (data.avatar && data.user_id != null) {
            const avatar = data.avatar;
            const userId = data.user_id;
            setPosts((prev) =>
              prev.map((p) =>
                p.author?.id === userId
                  ? { ...p, author: { ...p.author, avatar } }
                  : p,
              ),
            );
          }
          return;
        }
        if (deleted.has(data.id)) return;
        const post = normalizeIncomingBoost(data, viewerId);
        setPosts((prev) =>
          prev.some((p) => p.id === post.id)
            ? prev
            : [post, ...prev].slice(0, 200),
        );
      } catch {
        // Ignore malformed stream events.
      }
    });
  }, [kind, viewerId]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const generation = generationRef.current;
    try {
      const data = await api.timeline(kind, PAGE_SIZE, cursor);
      if (generation !== generationRef.current) return;
      setPosts((prev) => mergeUniquePosts(prev, data.posts));
      setCursor(data.cursor ?? null);
      setHasMore(data.has_more);
    } catch {
      // 다음 스크롤에서 재시도
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [cursor, hasMore, kind]);

  const handleUpdate = useCallback((post: PostData, updated?: PostData) => {
    if (updated) {
      setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } else {
      setReloadKey((k) => k + 1);
    }
  }, []);

  const handleDelete = useCallback((post: PostData) => {
    setPosts((prev) => prev.filter((p) => p.id !== post.id));
  }, []);

  const refresh = () => setReloadKey((k) => k + 1);

  return (
    <DeckColumnFrame frame={{ ...frame, count: posts.length }} onRefresh={refresh}>
      <DeckScrollBody
        loading={loading}
        error={error}
        isEmpty={posts.length === 0}
        emptyText="게시글이 없습니다."
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
        onRetry={refresh}
      >
        {posts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            onUpdate={handleUpdate}
            onDelete={handleDelete}
          />
        ))}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}

function ListingColumn({
  kind,
  frame,
  globalRefresh,
}: {
  kind: ListingKind;
  frame: DeckFrameBase;
  globalRefresh: number;
}) {
  const [posts, setPosts] = useState<PostData[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const loadingMoreRef = useRef(false);
  const generationRef = useRef("");
  const requestKey = `${kind}|${reloadKey}|${globalRefresh}`;
  const loading = loadedKey !== requestKey;
  const error = errorKey === requestKey && !loading;

  useEffect(() => {
    let cancelled = false;
    generationRef.current = requestKey;
    const fetcher = kind === "bookmarks" ? api.getBookmarks : api.getFavorites;
    fetcher(PAGE_SIZE, 0)
      .then((data) => {
        if (cancelled) return;
        setPosts(data.posts);
        setOffset(data.posts.length);
        setHasMore(data.has_more);
        setErrorKey(null);
        setLoadedKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setPosts([]);
        setOffset(0);
        setHasMore(false);
        setErrorKey(requestKey);
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey, kind]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const generation = generationRef.current;
    const fetcher = kind === "bookmarks" ? api.getBookmarks : api.getFavorites;
    try {
      const data = await fetcher(PAGE_SIZE, offset);
      if (generation !== generationRef.current) return;
      setPosts((prev) => mergeUniquePosts(prev, data.posts));
      setOffset((prev) => prev + data.posts.length);
      setHasMore(data.has_more);
    } catch {
      // 다음 스크롤에서 재시도
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, kind, offset]);

  const handleUpdate = useCallback((post: PostData, updated?: PostData) => {
    if (updated) {
      setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } else {
      setReloadKey((k) => k + 1);
    }
  }, []);

  const handleDelete = useCallback((post: PostData) => {
    setPosts((prev) => prev.filter((p) => p.id !== post.id));
  }, []);

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);

  const sync = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    try {
      const fetcher = kind === "bookmarks" ? api.getBookmarks : api.getFavorites;
      const data = await fetcher(PAGE_SIZE, 0);
      setPosts((prev) => mergeNewFirst(prev, data.posts));
    } catch {
      // 다음 동기화에서 재시도
    }
  }, [kind]);

  useEffect(() => {
    const id = setInterval(() => { void sync(); }, 30000);
    return () => clearInterval(id);
  }, [sync]);

  const emptyText =
    kind === "bookmarks" ? "북마크한 게시글이 없습니다." : "즐겨찾기한 게시글이 없습니다.";

  return (
    <DeckColumnFrame frame={{ ...frame, count: posts.length }} onRefresh={refresh}>
      <DeckScrollBody
        loading={loading}
        error={error}
        isEmpty={posts.length === 0}
        emptyText={emptyText}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
        onRetry={refresh}
      >
        {posts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            onUpdate={handleUpdate}
            onDelete={handleDelete}
          />
        ))}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}

function NotificationsColumn({
  frame,
  globalRefresh,
}: {
  frame: DeckFrameBase;
  globalRefresh: number;
}) {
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

  useEffect(() => {
    let cancelled = false;
    generationRef.current = requestKey;
    api
      .getNotifications(undefined, PAGE_SIZE, 0, false)
      .then((data) => {
        if (cancelled) return;
        setNotifs(data.notifications);
        setOffset(data.notifications.length);
        setHasMore(data.has_more);
        setErrorKey(null);
        setLoadedKey(requestKey);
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
  }, [requestKey]);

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
      const data = await api.getNotifications(undefined, PAGE_SIZE, 0, false);
      setNotifs((prev) => mergeNewFirst(prev, data.notifications));
    } catch {
      // 다음 이벤트에서 재시도
    }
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
          <NotificationRow key={n.id} n={n} />
        ))}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}

function notificationHref(n: NotificationData): string | null {
  if (
    n.type === "moderation" &&
    n.metadata?.type === "report" &&
    typeof n.metadata.report_id === "number"
  ) {
    return `/admin/reports/${n.metadata.report_id}`;
  }
  if (
    n.type === "new_episode" &&
    typeof n.metadata?.novel_id === "number" &&
    typeof n.metadata?.episode_id === "number"
  ) {
    return `/series/${n.metadata.novel_id}/episodes/${n.metadata.episode_id}`;
  }
  if (n.type === "archive") return "/users/settings/data";
  if (n.post) {
    if (n.post.is_dm && n.from_user) return `/direct/${n.from_user.id}`;
    return n.post.number
      ? `/@${n.post.author.username}/${n.post.number}`
      : `/post/${n.post.id}`;
  }
  if (n.from_user) return `/@${n.from_user.username}`;
  return null;
}

function NotificationRow({ n }: { n: NotificationData }) {
  const user = n.from_user;
  const name = user?.display_name || user?.username || "";
  const text = NOTIF_TEXT[n.type] || "새 알림이 있습니다";
  const href = notificationHref(n);
  const showAvatar =
    !!user &&
    ["like", "boost", "follow", "follow_request", "mention", "post", "new_episode", "poll_ended"].includes(n.type);

  const content = (
    <>
      <span className="deck-notif-icon">
        {showAvatar && user ? (
          <Avatar
            user={user}
            className="sidebar-avatar rounded-[8px]"
            style={{ width: 32, height: 32, minWidth: 32 }}
          />
        ) : (
          <Icon name={NOTIF_ICONS[n.type] || "bell"} size={18} />
        )}
      </span>
      <span className="deck-notif-body">
        <span>
          {name && <strong>{name}</strong>} {text}
        </span>
        <span className="deck-notif-time">
          {n.created_at ? formatRelative(n.created_at) : ""}
        </span>
      </span>
    </>
  );

  return href ? (
    <Link href={href} className="deck-notif-item">
      {content}
    </Link>
  ) : (
    <div className="deck-notif-item">{content}</div>
  );
}

function SearchColumn({
  frame,
  globalRefresh,
}: {
  frame: DeckFrameBase;
  globalRefresh: number;
}) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestKey = `${query}|${reloadKey}|${globalRefresh}`;
  const loading = query !== "" && loadedKey !== requestKey;
  const error = errorKey === requestKey && !loading;

  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    api
      .search(query)
      .then((data) => {
        if (cancelled) return;
        setResults(data);
        setErrorKey(null);
        setLoadedKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setResults(null);
        setErrorKey(requestKey);
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [query, requestKey]);

  const refresh = useCallback(() => {
    if (!query) return;
    setReloadKey((k) => k + 1);
  }, [query]);

  const sync = useCallback(async () => {
    if (!query || typeof document === "undefined" || document.visibilityState === "hidden") return;
    try {
      const data = await api.search(query);
      setResults(data);
    } catch {
      // 다음 동기화에서 재시도
    }
  }, [query]);

  useEffect(() => {
    const id = setInterval(() => { void sync(); }, 30000);
    return () => clearInterval(id);
  }, [sync]);

  useEffect(() => {
    if (!query) return;
    return onTimelineStream("federated", (raw) => {
      try {
        const data = JSON.parse(raw) as StreamPostData;
        if (data._emojis) injectEmojis(data._emojis);
        if (typeof data.id !== "number") return;
        if (data.type === "delete") {
          setResults((prev) =>
            prev
              ? { ...prev, posts: prev.posts.filter((p) => p.id !== data.id) }
              : prev,
          );
          return;
        }
        if (data.type === "update") {
          setResults((prev) =>
            prev
              ? {
                  ...prev,
                  posts: prev.posts.map((p) =>
                    p.id === data.id ? mergeStreamUpdate(p, data) : p,
                  ),
                }
              : prev,
          );
          return;
        }
        if (data.type) return;
        if (!postMatchesQuery(data, query)) return;
        setResults((prev) => {
          if (!prev || prev.posts.some((p) => p.id === data.id)) return prev;
          return { ...prev, posts: [data, ...prev.posts].slice(0, 50) };
        });
      } catch {
        // Ignore malformed stream events.
      }
    });
  }, [query]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next = input.trim();
    if (!next) return;
    setQuery(next);
    setReloadKey((k) => k + 1);
  };

  const totalResults = results
    ? results.posts.length + results.users.length + results.novels.length
    : 0;

  return (
    <DeckColumnFrame frame={{ ...frame, count: totalResults }} onRefresh={refresh}>
      <form className="deck-column-tools" onSubmit={submit}>
        <input
          type="text"
          className="cw-input deck-column-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="검색어 또는 #태그"
          aria-label="검색어"
        />
        <button type="submit" className="btn btn-small btn-primary" aria-label="검색">
          <Icon name="search" size={14} />
        </button>
      </form>
      <DeckScrollBody
        loading={loading}
        error={error}
        isEmpty={!query || totalResults === 0}
        emptyText={query ? "검색 결과가 없습니다." : "검색어를 입력하세요."}
        hasMore={false}
        loadingMore={false}
        onLoadMore={() => {}}
        onRetry={refresh}
        showEnd={false}
      >
        {results && (
          <>
            {results.users.length > 0 && (
              <div className="deck-search-section">
                <div className="deck-search-heading">사용자</div>
                {results.users.map((u) => (
                  <Link key={u.id} href={`/@${u.username}`} className="deck-search-user">
                    <Avatar
                      user={u}
                      className="sidebar-avatar rounded-[8px]"
                      style={{ width: 28, height: 28, minWidth: 28 }}
                    />
                    <span>
                      <strong>{u.display_name || u.username}</strong>
                      <span>@{u.username}</span>
                    </span>
                  </Link>
                ))}
              </div>
            )}
            {results.novels.length > 0 && (
              <div className="deck-search-section">
                <div className="deck-search-heading">시리즈</div>
                {results.novels.map((n) => (
                  <Link
                    key={n.id}
                    href={
                      n.number && n.author?.username
                        ? `/series/@${n.author.username}/${n.number}`
                        : `/series/${n.id}`
                    }
                    className="deck-search-novel"
                  >
                    <strong>{n.title}</strong>
                    <span>by {n.author?.display_name || n.author?.username || ""}</span>
                  </Link>
                ))}
              </div>
            )}
            {results.posts.length > 0 && (
              <div className="deck-search-section">
                <div className="deck-search-heading">게시글</div>
                {results.posts.map((p) => (
                  <PostCard key={p.id} post={p} />
                ))}
              </div>
            )}
          </>
        )}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}

function TagColumn({
  tag,
  frame,
  globalRefresh,
  onTagChange,
}: {
  tag?: string;
  frame: DeckFrameBase;
  globalRefresh: number;
  onTagChange: (tag: string) => void;
}) {
  const normalizedTag = (tag || "").trim();
  const [input, setInput] = useState(normalizedTag);
  const [posts, setPosts] = useState<PostData[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const loadingMoreRef = useRef(false);
  const generationRef = useRef("");
  const requestKey = `${normalizedTag}|${reloadKey}|${globalRefresh}`;
  const loading = !!normalizedTag && loadedKey !== requestKey;
  const error = errorKey === requestKey && !loading;

  useEffect(() => {
    if (!normalizedTag) return;
    let cancelled = false;
    generationRef.current = requestKey;
    api
      .getTag(normalizedTag, PAGE_SIZE, 0)
      .then((data) => {
        if (cancelled) return;
        setPosts(data.posts);
        setTotal(data.total);
        setOffset(data.posts.length);
        setHasMore(data.has_more);
        setErrorKey(null);
        setLoadedKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setPosts([]);
        setTotal(0);
        setOffset(0);
        setHasMore(false);
        setErrorKey(requestKey);
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [normalizedTag, requestKey]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || !normalizedTag) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const generation = generationRef.current;
    try {
      const data = await api.getTag(normalizedTag, PAGE_SIZE, offset);
      if (generation !== generationRef.current) return;
      setPosts((prev) => mergeUniquePosts(prev, data.posts));
      setTotal(data.total);
      setOffset((prev) => prev + data.posts.length);
      setHasMore(data.has_more);
    } catch {
      // 다음 스크롤에서 재시도
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, normalizedTag, offset]);

  const handleUpdate = useCallback((post: PostData, updated?: PostData) => {
    if (updated) {
      setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } else {
      setReloadKey((k) => k + 1);
    }
  }, []);

  const handleDelete = useCallback((post: PostData) => {
    setPosts((prev) => prev.filter((p) => p.id !== post.id));
  }, []);

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);

  const sync = useCallback(async () => {
    if (!normalizedTag || typeof document === "undefined" || document.visibilityState === "hidden") return;
    try {
      const data = await api.getTag(normalizedTag, PAGE_SIZE, 0);
      setPosts((prev) => mergeNewFirst(prev, data.posts));
      setTotal(data.total);
    } catch {
      // 다음 동기화에서 재시도
    }
  }, [normalizedTag]);

  useEffect(() => {
    const id = setInterval(() => { void sync(); }, 30000);
    return () => clearInterval(id);
  }, [sync]);

  useEffect(() => {
    if (!normalizedTag) return;
    return onTimelineStream("federated", (raw) => {
      try {
        const data = JSON.parse(raw) as StreamPostData;
        if (data._emojis) injectEmojis(data._emojis);
        if (typeof data.id !== "number") return;
        if (data.type === "delete") {
          setPosts((prev) => prev.filter((p) => p.id !== data.id));
          return;
        }
        if (data.type === "update") {
          setPosts((prev) =>
            prev.map((p) => (p.id === data.id ? mergeStreamUpdate(p, data) : p)),
          );
          return;
        }
        if (data.type) return;
        if (!postMatchesTag(data, normalizedTag)) return;
        setPosts((prev) =>
          prev.some((p) => p.id === data.id)
            ? prev
            : [data, ...prev].slice(0, 200),
        );
      } catch {
        // Ignore malformed stream events.
      }
    });
  }, [normalizedTag]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next = input.trim().replace(/^#+/, "");
    if (!next) return;
    if (next === normalizedTag) {
      setReloadKey((k) => k + 1);
    } else {
      onTagChange(next);
    }
  };

  return (
    <DeckColumnFrame
      frame={{
        ...frame,
        label: normalizedTag ? `#${normalizedTag}` : "태그",
        count: normalizedTag && !loading ? total : undefined,
      }}
      onRefresh={refresh}
    >
      <form className="deck-column-tools" onSubmit={submit}>
        <input
          type="text"
          className="cw-input deck-column-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="태그 입력"
          aria-label="태그"
        />
        <button type="submit" className="btn btn-small btn-primary" aria-label="태그 열기">
          <Icon name="tag" size={14} />
        </button>
      </form>
      <DeckScrollBody
        loading={loading}
        error={error}
        isEmpty={!normalizedTag || posts.length === 0}
        emptyText={
          normalizedTag ? "이 태그가 달린 공개 게시글이 없습니다." : "태그를 입력하세요."
        }
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
        onRetry={refresh}
      >
        {posts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            onUpdate={handleUpdate}
            onDelete={handleDelete}
          />
        ))}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}

export default function DeckPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const isDesktop = useMediaQuery("(min-width: 769px)");
  const [columns, setColumns] = useState<DeckColumnConfig[]>(DEFAULT_COLUMNS);
  const [globalRefresh, setGlobalRefresh] = useState(0);
  const [draggingKind, setDraggingKind] = useState<ColumnKind | null>(null);
  const [showControls, setShowControls] = useState(false);
  const controlsRef = useRef<HTMLDivElement>(null);
  const deckRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollRef = useRef<ColumnKind | null>(null);
  const autoScrollRef = useRef<{ dir: number; raf: number } | null>(null);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRef.current) {
      cancelAnimationFrame(autoScrollRef.current.raf);
      autoScrollRef.current = null;
    }
  }, []);

  const startAutoScroll = useCallback(
    (dir: number) => {
      if (autoScrollRef.current) {
        autoScrollRef.current.dir = dir;
        return;
      }
      const tick = () => {
        const deck = deckRef.current;
        const state = autoScrollRef.current;
        if (!deck || !state) return;
        const max = deck.scrollWidth - deck.clientWidth;
        if (
          (state.dir < 0 && deck.scrollLeft <= 0) ||
          (state.dir > 0 && deck.scrollLeft >= max)
        ) {
          stopAutoScroll();
          return;
        }
        deck.scrollLeft += state.dir * 10;
        state.raf = requestAnimationFrame(tick);
      };
      autoScrollRef.current = { dir, raf: requestAnimationFrame(tick) };
    },
    [stopAutoScroll],
  );

  useEffect(() => {
    if (!draggingKind) stopAutoScroll();
  }, [draggingKind, stopAutoScroll]);

  useEffect(() => () => stopAutoScroll(), [stopAutoScroll]);
  const redirectToSingle = !authLoading && !!user && (!user.deck_mode || isDesktop === false);

  useEffect(() => {
    if (redirectToSingle) router.replace("/timeline/home");
  }, [redirectToSingle, router]);

  useEffect(() => {
    const id = setTimeout(() => setColumns(loadColumns()), 0);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!showControls) return;
    const onDown = (event: MouseEvent) => {
      if (controlsRef.current && !controlsRef.current.contains(event.target as Node)) {
        setShowControls(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showControls]);

  useEffect(() => {
    const kind = pendingScrollRef.current;
    if (!kind) return;
    pendingScrollRef.current = null;
    const deck = deckRef.current;
    if (!deck) return;
    const target = deck.querySelector<HTMLElement>(
      `[data-column-kind="${kind}"]`,
    );
    target?.scrollIntoView({
      behavior: "smooth",
      inline: "nearest",
      block: "nearest",
    });
  }, [columns]);

  const saveColumns = (next: DeckColumnConfig[]) => {
    setColumns(next);
    storageSet(STORAGE_KEY, JSON.stringify(next));
  };

  const toggleColumn = (kind: ColumnKind) => {
    const exists = columns.some((c) => c.kind === kind);
    const next = exists
      ? columns.filter((c) => c.kind !== kind)
      : [...columns, { kind }];
    saveColumns(next);
  };

  const moveColumn = (kind: ColumnKind, delta: number) => {
    const index = columns.findIndex((c) => c.kind === kind);
    const nextIndex = index + delta;
    if (index < 0 || nextIndex < 0 || nextIndex >= columns.length) return;
    const next = [...columns];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    pendingScrollRef.current = kind;
    saveColumns(next);
  };

  const reorderColumn = (from: ColumnKind, to: ColumnKind) => {
    if (from === to) return;
    const fromIndex = columns.findIndex((c) => c.kind === from);
    const toIndex = columns.findIndex((c) => c.kind === to);
    if (fromIndex < 0 || toIndex < 0) return;
    const next = [...columns];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    pendingScrollRef.current = from;
    saveColumns(next);
  };

  const setTagForColumn = (tag: string) => {
    saveColumns(
      columns.map((c) => (c.kind === "tag" ? { ...c, tag } : c)),
    );
  };

  return (
    <div className="deck-page">
      {redirectToSingle ? (
        <p className="empty-state">단일 칼럼으로 전환 중...</p>
      ) : authLoading ? (
        <p className="empty-state">로딩 중...</p>
      ) : !user ? (
        <div className="empty-state deck-login">
          <p>덱 모드를 사용하려면 로그인이 필요합니다.</p>
          <Link href="/login" className="btn btn-primary">로그인</Link>
        </div>
      ) : columns.length === 0 ? (
        <p className="empty-state">설정 버튼에서 칼럼을 추가하세요.</p>
      ) : (
        <div
          className="deck-columns"
          ref={deckRef}
          onDragOver={(event) => {
            if (!draggingKind) return;
            event.preventDefault();
            const deck = deckRef.current;
            if (!deck) return;
            const rect = deck.getBoundingClientRect();
            const edge = 80;
            if (event.clientX < rect.left + edge) {
              startAutoScroll(-1);
            } else if (event.clientX > rect.right - edge) {
              startAutoScroll(1);
            } else {
              stopAutoScroll();
            }
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              stopAutoScroll();
            }
          }}
          onDrop={stopAutoScroll}
        >
          {columns.map((config, index) => {
            const def = COLUMN_DEFS.find((d) => d.kind === config.kind)!;
            const frame: DeckFrameBase = {
              kind: config.kind,
              label: def.label,
              icon: def.icon,
              draggingKind,
              onDragStart: () => setDraggingKind(config.kind),
              onDragEnd: () => setDraggingKind(null),
              onDropColumn: () => {
                if (draggingKind && draggingKind !== config.kind) {
                  reorderColumn(draggingKind, config.kind);
                }
                setDraggingKind(null);
              },
              canMoveLeft: index > 0,
              canMoveRight: index < columns.length - 1,
              onMoveLeft: () => moveColumn(config.kind, -1),
              onMoveRight: () => moveColumn(config.kind, 1),
              onRemove: () => toggleColumn(config.kind),
            };

            if (isTimelineKind(config.kind)) {
              return (
                <TimelineColumn
                  key={config.kind}
                  kind={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  viewerId={user?.id ?? null}
                />
              );
            }
            if (config.kind === "bookmarks" || config.kind === "favorites") {
              return (
                <ListingColumn
                  key={config.kind}
                  kind={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                />
              );
            }
            if (config.kind === "notifications") {
              return (
                <NotificationsColumn
                  key={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                />
              );
            }
            if (config.kind === "search") {
              return (
                <SearchColumn
                  key={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                />
              );
            }
            return (
              <TagColumn
                key={`tag:${config.tag || ""}`}
                tag={config.tag}
                frame={frame}
                globalRefresh={globalRefresh}
                onTagChange={setTagForColumn}
              />
            );
          })}
        </div>
      )}
      {!authLoading && user && !redirectToSingle && (
        <div className="deck-controls" ref={controlsRef}>
          <button
            type="button"
            className="btn btn-primary deck-controls-toggle"
            onClick={() => setShowControls((v) => !v)}
            aria-expanded={showControls}
            aria-label="칼럼 설정"
            title="칼럼 설정"
          >
            <Icon name="settings" size={18} />
          </button>
          {showControls && (
            <div className="deck-controls-popover">
              <div className="deck-controls-title">타임라인 칼럼</div>
              <div className="deck-controls-list">
                {COLUMN_DEFS.map((def) => {
                  const active = columns.some((c) => c.kind === def.kind);
                  return (
                    <button
                      key={def.kind}
                      type="button"
                      className={`btn btn-small ${active ? "btn-primary" : "btn-outline"}`}
                      onClick={() => toggleColumn(def.kind)}
                      title={active ? `${def.label} 칼럼 닫기` : `${def.label} 칼럼 열기`}
                    >
                      <Icon name={def.icon} size={14} />
                      {def.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="btn btn-small btn-outline"
                onClick={() => setGlobalRefresh((n) => n + 1)}
                disabled={columns.length === 0}
              >
                <Icon name="refresh" size={14} /> 모두 새로고침
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
