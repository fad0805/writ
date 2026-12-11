"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, type PostData, type SearchResults } from "@/lib/api";
import PostCard from "@/components/PostCard";
import Avatar from "@/components/Avatar";
import Icon from "@/components/Icon";
import RemoteBadge from "@/components/RemoteBadge";
import { injectEmojis } from "@/lib/emojis";
import { onTimelineStream } from "@/lib/timelineStream";
import DeckColumnFrame from "./DeckColumnFrame";
import DeckScrollBody from "./DeckScrollBody";
import type { DeckFrameBase } from "./config";
import {
  mergeStreamUpdate,
  postMatchesQuery,
  type StreamPostData,
} from "./helpers";
import { useDeckPostShortcuts } from "./useDeckPostShortcuts";

export default function SearchColumn({
  frame,
  globalRefresh,
  selectedPostId,
  onOpenPost,
  initialQuery = "",
  onQueryChange,
}: {
  frame: DeckFrameBase;
  globalRefresh: number;
  selectedPostId: number | null;
  onOpenPost?: (post: PostData) => void;
  initialQuery?: string;
  onQueryChange?: (query: string) => void;
}) {
  const router = useRouter();
  const [input, setInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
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

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = input.trim();
    if (!next) return;
    setQuery(next);
    setReloadKey((k) => k + 1);
    onQueryChange?.(next);
  };

  const totalResults = results
    ? results.posts.length + results.users.length + results.novels.length
    : 0;

  useDeckPostShortcuts({
    selectedPostId,
    getPost: (id) => results?.posts.find((post) => post.id === id),
    updatePost: (id, updater) =>
      setResults((prev) =>
        prev
          ? {
              ...prev,
              posts: prev.posts.map((post) =>
                post.id === id ? updater(post) : post,
              ),
            }
          : prev,
      ),
    onOpen: onOpenPost,
  });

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
                  <div
                    key={n.id}
                    role="link"
                    tabIndex={0}
                    onClick={() => router.push(
                      n.number && n.author?.username
                        ? `/series/@${n.author.username}/${n.number}`
                        : `/series/${n.id}`
                    )}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        router.push(
                          n.number && n.author?.username
                            ? `/series/@${n.author.username}/${n.number}`
                            : `/series/${n.id}`
                        );
                      }
                    }}
                    className="deck-search-novel cursor-pointer"
                  >
                    <strong>{n.title} {n.is_remote && <RemoteBadge url={n.remote_url || n.ap_id} />}</strong>
                    <span>by {n.author?.display_name || n.author?.username || ""}</span>
                  </div>
                ))}
              </div>
            )}
            {results.posts.length > 0 && (
              <div className="deck-search-section">
                <div className="deck-search-heading">게시글</div>
                {results.posts.map((p) => (
                  <PostCard key={p.id} post={p} selected={p.id === selectedPostId} />
                ))}
              </div>
            )}
          </>
        )}
      </DeckScrollBody>
    </DeckColumnFrame>
  );
}
