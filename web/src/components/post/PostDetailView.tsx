"use client";
import { useState, useEffect, useCallback, useRef, useMemo, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { api, type PostData } from "@/lib/api";
import PostCard from "@/components/PostCard";
import StreamStatusBanner from "@/components/StreamStatusBanner";
import { trackStream, untrackStream } from "@/lib/streamStatus";
import { useDeckPostShortcuts } from "@/components/deck/useDeckPostShortcuts";

interface PostDetailData extends PostData {
  total_replies: number;
  has_more_replies: boolean;
  has_more_ancestors: boolean;
}

function ThreadNode({
  post,
  depth = 0,
  compact,
  selectedPostId,
  onDelete,
}: {
  post: PostData;
  depth?: number;
  compact: boolean;
  selectedPostId: number | null;
  onDelete?: () => void;
}) {
  const indent = compact ? Math.min(depth, 4) * 10 : 20 + depth * 16;
  return (
    <div style={{ marginLeft: indent }}>
      <PostCard
        post={post}
        hideContext
        onDelete={onDelete}
        selected={compact && post.id === selectedPostId}
        detail
      />
    </div>
  );
}

function ThreadList({
  posts,
  parentId,
  depth = 0,
  compact,
  selectedPostId,
  onDelete,
}: {
  posts: PostData[];
  parentId: number;
  depth?: number;
  compact: boolean;
  selectedPostId: number | null;
  onDelete?: (id: number) => void;
}) {
  const children = posts
    .filter((p) => p.reply_context?.id === parentId && !p.is_deleted)
    .sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""));
  if (children.length === 0) return null;
  return (
    <>
      {children.map((child) => (
        <div key={child.id}>
          <ThreadNode
            post={child}
            depth={depth}
            compact={compact}
            selectedPostId={selectedPostId}
            onDelete={() => onDelete?.(child.id)}
          />
          <ThreadList
            posts={posts}
            parentId={child.id}
            depth={depth + 1}
            compact={compact}
            selectedPostId={selectedPostId}
            onDelete={onDelete}
          />
        </div>
      ))}
    </>
  );
}

export default function PostDetailView({
  postId,
  compact = false,
  selectedPostId = null,
  active = true,
  onOpenPost,
  onBack,
  scrollRootRef,
}: {
  postId: number;
  compact?: boolean;
  selectedPostId?: number | null;
  active?: boolean;
  onOpenPost?: (post: PostData) => void;
  onBack?: () => void;
  scrollRootRef?: RefObject<HTMLElement | null>;
}) {
  const router = useRouter();
  const [post, setPost] = useState<PostData | null>(null);
  const [ancestors, setAncestors] = useState<PostData[]>([]);
  const [hasMoreAncestors, setHasMoreAncestors] = useState(false);
  const [loadingAncestors, setLoadingAncestors] = useState(false);
  const [replies, setReplies] = useState<PostData[]>([]);
  const [totalReplies, setTotalReplies] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [showRestrictedWarning, setShowRestrictedWarning] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const offsetRef = useRef(0);
  const ancOffsetRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    offsetRef.current = 0;
    ancOffsetRef.current = 0;
    try {
      if (!Number.isFinite(postId)) return;
      const data = (await api.getPost(postId, 0, 50, 0, 20)) as PostDetailData;
      setPost(data);
      setAncestors([...(data.ancestors || [])].reverse());
      setHasMoreAncestors(data.has_more_ancestors || false);
      setReplies(data.replies || []);
      setTotalReplies(data.total_replies);
      setHasMore(data.has_more_replies);
      offsetRef.current = 50;
      if (data.author?.is_limited && !data.is_mine && !data.is_following_author) {
        setShowRestrictedWarning(true);
      }
    } catch {
      // The caller renders the not-found state.
    } finally {
      setLoading(false);
    }
  }, [postId]);

  useEffect(() => {
    let cancelled = false;
    offsetRef.current = 0;
    ancOffsetRef.current = 0;
    (async () => {
      setDeleted(false);
      setShowRestrictedWarning(false);
      setPost(null);
      setLoading(true);
      try {
        if (!Number.isFinite(postId)) return;
        const data = (await api.getPost(postId, 0, 50, 0, 20)) as PostDetailData;
        if (cancelled) return;
        setPost(data);
        setAncestors([...(data.ancestors || [])].reverse());
        setHasMoreAncestors(data.has_more_ancestors || false);
        setReplies(data.replies || []);
        setTotalReplies(data.total_replies);
        setHasMore(data.has_more_replies);
        offsetRef.current = 50;
        if (data.author?.is_limited && !data.is_mine && !data.is_following_author) {
          setShowRestrictedWarning(true);
        }
      } catch {
        if (!cancelled) setPost(null);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [postId]);

  useEffect(() => {
    if (!post?.id) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource(`/api/posts/${post.id}/stream`);
    } catch {
      return;
    }
    trackStream(es);
    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "update" && msg.id && msg.reactions) {
          setPost((prev) =>
            prev && (prev.id === msg.id || prev.boost_of_id === msg.id)
              ? { ...prev, reactions: msg.reactions, likes_count: msg.likes_count }
              : prev,
          );
          setReplies((prev) =>
            prev.map((r) =>
              r.id === msg.id || r.boost_of_id === msg.id
                ? { ...r, reactions: msg.reactions, likes_count: msg.likes_count }
                : r,
            ),
          );
        }
      } catch {
        // Ignore malformed stream events.
      }
    };
    es.onerror = () => {};
    return () => {
      es?.close();
      untrackStream(es);
    };
  }, [post?.id]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || !post) return;
    setLoadingMore(true);
    try {
      const data = await api.getPost(post.id, offsetRef.current, 20, ancOffsetRef.current);
      offsetRef.current += 20;
      setReplies((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        const fresh = (data.replies || []).filter((r) => !seen.has(r.id));
        return [...prev, ...fresh].sort((a, b) =>
          (a.created_at || "").localeCompare(b.created_at || ""),
        );
      });
      setHasMore(data.has_more_replies);
    } catch {
      // Next scroll retries.
    }
    setLoadingMore(false);
  }, [post, loadingMore, hasMore]);

  const loadMoreAncestors = useCallback(async () => {
    if (loadingAncestors || !hasMoreAncestors || !post) return;
    setLoadingAncestors(true);
    ancOffsetRef.current += 20;
    try {
      const data = await api.getPost(post.id, offsetRef.current, 20, ancOffsetRef.current, 20);
      setAncestors((prev) => [...([...(data.ancestors || [])].reverse()), ...prev]);
      setHasMoreAncestors(data.has_more_ancestors || false);
    } catch {
      // Next scroll retries.
    }
    setLoadingAncestors(false);
  }, [post, loadingAncestors, hasMoreAncestors]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) loadMore();
      },
      { root: scrollRootRef?.current ?? null, rootMargin: "200px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [loadMore, scrollRootRef]);

  useEffect(() => {
    const el = topSentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) loadMoreAncestors();
      },
      { root: scrollRootRef?.current ?? null, rootMargin: "200px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [loadMoreAncestors, scrollRootRef]);

  useEffect(() => {
    if (!post?.id) return;
    requestAnimationFrame(() => {
      const el = currentRef.current;
      if (!el) return;
      const body = scrollRootRef?.current;
      if (compact && body) {
        const rect = el.getBoundingClientRect();
        const bodyRect = body.getBoundingClientRect();
        body.scrollTop += rect.top - bodyRect.top - 8;
      } else {
        el.scrollIntoView({ behavior: "auto", block: "center" });
      }
    });
  }, [post?.id, compact, scrollRootRef]);

  const allPosts = useMemo(
    () => [...ancestors, ...(post ? [post] : []), ...replies],
    [ancestors, post, replies],
  );

  const updatePost = useCallback((id: number, updater: (value: PostData) => PostData) => {
    setPost((prev) => (prev && prev.id === id ? updater(prev) : prev));
    setAncestors((prev) => prev.map((p) => (p.id === id ? updater(p) : p)));
    setReplies((prev) => prev.map((p) => (p.id === id ? updater(p) : p)));
  }, []);

  useDeckPostShortcuts({
    selectedPostId: compact && active ? selectedPostId : null,
    getPost: (id) => allPosts.find((p) => p.id === id),
    updatePost,
    onOpen: onOpenPost,
  });

  if (loading) return <div className={`empty-state${compact ? " deck-detail-state" : ""}`}>로딩 중...</div>;
  if (deleted) return <div className={`empty-state${compact ? " deck-detail-state" : ""}`}>삭제된 게시글입니다.</div>;
  if (!post) return <div className={`empty-state${compact ? " deck-detail-state" : ""}`}>게시글을 찾을 수 없습니다.</div>;

  if (showRestrictedWarning && post.author?.is_limited) {
    return (
      <div className={`card deck-detail-restricted${compact ? " compact" : ""}`}>
        <div style={{ fontSize: 40, marginBottom: 12 }}>⚠️</div>
        <h3 style={{ marginBottom: 8 }}>제한된 사용자의 게시글</h3>
        <p style={{ color: "var(--text-secondary)", marginBottom: 20, fontSize: 14, lineHeight: 1.6 }}>
          이 게시글의 작성자 <strong>{post.author.display_name || post.author.username}</strong> 님은
          관리자에 의해 제한된 계정입니다. 게시글에 부적절한 내용이 포함되어 있을 수 있습니다.
        </p>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
          <button
            className="btn btn-outline"
            onClick={() => (onBack ? onBack() : router.back())}
          >
            돌아가기
          </button>
          <button className="btn btn-primary" onClick={() => setShowRestrictedWarning(false)}>
            계속 보기
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`post-detail-view${compact ? " post-detail-compact" : ""}`}>
      {!compact && <StreamStatusBanner />}
      {loadingAncestors && <p className="empty-state">위쪽 불러오는 중...</p>}
      {hasMoreAncestors && <div ref={topSentinelRef} className="sentinel" style={{ height: 1 }} />}
      {ancestors
        .filter((a) => !a.is_deleted)
        .map((a) => (
          <div key={a.id} className="thread-child">
            <PostCard
              post={a}
              hideContext
              selected={compact && a.id === selectedPostId}
              onDelete={() => setAncestors((prev) => prev.filter((x) => x.id !== a.id))}
              detail
            />
          </div>
        ))}
      <div ref={currentRef}>
        <PostCard
          post={post}
          current={!compact}
          remoteOriginalNewTab={compact}
          hideContext
          selected={compact && post.id === selectedPostId}
          detail
          onUpdate={load}
          onReply={(newPost) => {
            if (newPost) {
              setReplies((prev) => [...prev, newPost]);
              setTotalReplies((prev) => prev + 1);
            }
          }}
          onDelete={() => setDeleted(true)}
        />
      </div>
      <div className="thread-list">
        <h4>답글 {totalReplies}개</h4>
        <ThreadList
          posts={replies}
          parentId={post.id}
          depth={0}
          compact={compact}
          selectedPostId={selectedPostId}
          onDelete={(id) => {
            setReplies((prev) => prev.filter((r) => r.id !== id));
            setTotalReplies((prev) => prev - 1);
          }}
        />
        <div ref={sentinelRef} className="sentinel" />
        {loadingMore && <p className="empty-state">불러오는 중...</p>}
      </div>
    </div>
  );
}
