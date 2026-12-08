"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, PostData } from "@/lib/api";
import PostCard from "@/components/PostCard";
import DeckColumnFrame from "./DeckColumnFrame";
import DeckScrollBody from "./DeckScrollBody";
import type { DeckFrameBase, ListingKind } from "./config";
import { PAGE_SIZE } from "./config";
import { mergeNewFirst, mergeUniquePosts } from "./helpers";
import { useDeckPostShortcuts } from "./useDeckPostShortcuts";

export default function ListingColumn({
  kind,
  frame,
  globalRefresh,
  selectedPostId,
  onOpenPost,
}: {
  kind: ListingKind;
  frame: DeckFrameBase;
  globalRefresh: number;
  selectedPostId: number | null;
  onOpenPost?: (post: PostData) => void;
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
            selected={post.id === selectedPostId}
            onUpdate={handleUpdate}
            onDelete={handleDelete}
          />
        ))}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}
