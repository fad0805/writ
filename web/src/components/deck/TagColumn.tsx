"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, type PostData } from "@/lib/api";
import PostCard from "@/components/PostCard";
import Icon from "@/components/Icon";
import { injectEmojis } from "@/lib/emojis";
import { onTimelineStream } from "@/lib/timelineStream";
import DeckColumnFrame from "./DeckColumnFrame";
import DeckScrollBody from "./DeckScrollBody";
import type { DeckFrameBase } from "./config";
import { PAGE_SIZE } from "./config";
import {
  mergeNewFirst,
  mergeStreamUpdate,
  mergeUniquePosts,
  postMatchesTag,
  type StreamPostData,
} from "./helpers";
import { useDeckPostShortcuts } from "./useDeckPostShortcuts";

export default function TagColumn({
  tag,
  frame,
  globalRefresh,
  onTagChange,
  selectedPostId,
  onOpenPost,
}: {
  tag?: string;
  frame: DeckFrameBase;
  globalRefresh: number;
  onTagChange: (tag: string) => void;
  selectedPostId: number | null;
  onOpenPost?: (post: PostData) => void;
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

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = input.trim().replace(/^#+/, "");
    if (!next) return;
    if (next === normalizedTag) {
      setReloadKey((k) => k + 1);
    } else {
      onTagChange(next);
    }
  };

  useDeckPostShortcuts({
    selectedPostId,
    getPost: (id) => posts.find((post) => post.id === id),
    updatePost: (id, updater) =>
      setPosts((prev) => prev.map((post) => (post.id === id ? updater(post) : post))),
    onOpen: onOpenPost,
  });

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
            selected={post.id === selectedPostId}
            onUpdate={handleUpdate}
            onDelete={handleDelete}
          />
        ))}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}
