"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, type NotificationData } from "@/lib/api";
import Avatar from "@/components/Avatar";
import Icon from "@/components/Icon";
import { formatRelative } from "@/lib/postContent";
import { renderCustomEmojis, renderReaction, useEmojiList, withReactionEmojis, type CustomEmoji } from "@/lib/emojis";
import { domainFromHandle } from "@/lib/reactions";
import { sanitizeName } from "@/lib/sanitize";
import { onNotificationStream } from "@/lib/notificationStream";
import DeckColumnFrame from "./DeckColumnFrame";
import DeckScrollBody from "./DeckScrollBody";
import type { DeckFrameBase } from "./config";
import { PAGE_SIZE } from "./config";
import { mergeNewFirst } from "./helpers";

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

function notificationText(n: NotificationData, emojis: CustomEmoji[]) {
  if (n.type === "like" && n.metadata?.reaction) {
    const html = sanitizeName(
      renderReaction(
        n.metadata.reaction,
        withReactionEmojis(
          emojis,
          n.post?._reaction_emojis,
          domainFromHandle(n.from_user?.username),
        ),
      ),
    );
    return (
      <>
        님이 <span dangerouslySetInnerHTML={{ __html: html }} /> 리액션했습니다
      </>
    );
  }
  return NOTIF_TEXT[n.type] || "새 알림이 있습니다";
}

function NotificationRow({ n, emojis }: { n: NotificationData; emojis: CustomEmoji[] }) {
  const user = n.from_user;
  const name = user?.display_name || user?.username || "";
  const nameHtml = name
    ? sanitizeName(renderCustomEmojis(name, emojis, 14))
    : "";
  const text = notificationText(n, emojis);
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
          {name && <strong dangerouslySetInnerHTML={{ __html: nameHtml }} />} {text}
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

export default function NotificationsColumn({
  frame,
  globalRefresh,
}: {
  frame: DeckFrameBase;
  globalRefresh: number;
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
          <NotificationRow key={n.id} n={n} emojis={emojis} />
        ))}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}
