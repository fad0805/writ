"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, PostData } from "@/lib/api";
import PostCard from "@/components/PostCard";
import { hasRecentTimelineDuplicate } from "@/lib/timeline";
import { injectEmojis } from "@/lib/emojis";
import { onTimelineStream } from "@/lib/timelineStream";
import DeckColumnFrame from "./DeckColumnFrame";
import DeckScrollBody from "./DeckScrollBody";
import type { DeckFrameBase } from "./config";
import { PAGE_SIZE } from "./config";
import {
  mergeStreamUpdate,
  mergeUniquePosts,
  normalizeIncomingBoost,
  type StreamPostData,
} from "./helpers";
import { useDeckPostShortcuts } from "./useDeckPostShortcuts";

export default function ListColumn({
  listId,
  frame,
  globalRefresh,
  viewerId,
  selectedPostId,
  onOpenPost,
}: {
  listId: number;
  frame: DeckFrameBase;
  globalRefresh: number;
  viewerId: number | null;
  selectedPostId: number | null;
  onOpenPost?: (post: PostData) => void;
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
  const requestKey = `list:${listId}|${reloadKey}|${globalRefresh}`;
  const loading = loadedKey !== requestKey;
  const error = errorKey === requestKey && !loading;

  useEffect(() => {
    let cancelled = false;
    generationRef.current = requestKey;
    api
      .listTimeline(listId, PAGE_SIZE)
      .then((data) => {
        if (cancelled) return;
        if (data._emojis) injectEmojis(data._emojis);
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
  }, [requestKey, listId]);

  useEffect(() => {
    const deleted = new Set<number>();
    return onTimelineStream("list", (raw) => {
      try {
        const data = JSON.parse(raw) as StreamPostData;
        if (data._emojis) injectEmojis(data._emojis);
        if (typeof data.id !== "number") return;

        if (data.type === "delete") {
          deleted.add(data.id);
          setPosts((prev) => prev.filter((post) => post.id !== data.id));
          return;
        }
        if (data.type === "update") {
          setPosts((prev) =>
            prev.map((post) => {
              if (post.id === data.id) return mergeStreamUpdate(post, data);
              if (post.boost_of_id === data.id) {
                return { ...mergeStreamUpdate(post, data), id: post.id };
              }
              return post;
            }),
          );
          return;
        }
        if (data.type === "profile_update") {
          if (data.avatar && data.user_id != null) {
            const avatar = data.avatar;
            const userId = data.user_id;
            setPosts((prev) =>
              prev.map((post) =>
                post.author?.id === userId
                  ? { ...post, author: { ...post.author, avatar } }
                  : post,
              ),
            );
          }
          return;
        }
        if (deleted.has(data.id)) return;
        const post = normalizeIncomingBoost(data, viewerId);
        setPosts((prev) =>
          prev.some((existing) => existing.id === post.id) || hasRecentTimelineDuplicate(prev, post)
            ? prev
            : [post, ...prev].slice(0, 200),
        );
      } catch {
        // Ignore malformed stream events.
      }
    }, listId);
  }, [listId, viewerId]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const generation = generationRef.current;
    try {
      const data = await api.listTimeline(listId, PAGE_SIZE, cursor);
      if (generation !== generationRef.current) return;
      if (data._emojis) injectEmojis(data._emojis);
      setPosts((prev) => mergeUniquePosts(prev, data.posts));
      setCursor(data.cursor ?? null);
      setHasMore(data.has_more);
    } catch {
      // 다음 스크롤에서 재시도
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [cursor, hasMore, listId]);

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

  useDeckPostShortcuts({
    selectedPostId,
    getPost: (id) => posts.find((post) => post.id === id),
    updatePost: (id, updater) =>
      setPosts((prev) => prev.map((post) => (post.id === id ? updater(post) : post))),
    onOpen: onOpenPost,
  });

  return (
    <DeckColumnFrame frame={{ ...frame, count: posts.length }} onRefresh={refresh}>
      <DeckScrollBody
        loading={loading}
        error={error}
        isEmpty={posts.length === 0}
        emptyText="이 리스트에 표시할 게시글이 없습니다."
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
