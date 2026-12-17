"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { api, type DeckLayoutColumn, type ListData, type PostData } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import PostCard from "@/components/PostCard";
import InfiniteScroll from "@/components/InfiniteScroll";
import Icon from "@/components/Icon";
import ListMembersModal from "@/components/ListMembersModal";
import { injectEmojis } from "@/lib/emojis";
import { onTimelineStream } from "@/lib/timelineStream";
import { mergeStreamUpdate, normalizeIncomingBoost, type StreamPostData } from "@/components/deck/helpers";
import { hasRecentTimelineDuplicate } from "@/lib/timeline";

const LIMIT = 20;

export default function ListTimelinePage() {
  const params = useParams();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const listId = Number(params.id);

  const [list, setList] = useState<ListData | null>(null);
  const [posts, setPosts] = useState<PostData[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [showMembers, setShowMembers] = useState(false);

  const loadList = useCallback(async () => {
    const data = await api.getLists();
    setList(data.lists.find((item) => item.id === listId) || null);
  }, [listId]);

  const loadPosts = useCallback(async () => {
    try {
      const data = await api.listTimeline(listId, LIMIT);
      if (data._emojis) injectEmojis(data._emojis);
      setPosts(data.posts);
      setCursor(data.cursor ?? null);
      setHasMore(data.has_more);
    } catch {
      setError("리스트를 불러오지 못했습니다. 삭제되었거나 접근할 수 없는 리스트입니다.");
      setPosts([]);
      setHasMore(false);
    } finally {
      setLoading(false);
    }
  }, [listId]);

  useEffect(() => {
    if (authLoading || !user || !Number.isFinite(listId)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadList();
    void loadPosts();
  }, [authLoading, user, listId, loadList, loadPosts]);

  const refreshPosts = useCallback(() => {
    setLoading(true);
    setError("");
    void loadPosts();
  }, [loadPosts]);

  useEffect(() => {
    if (!user || !Number.isFinite(listId)) return;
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
        const post = normalizeIncomingBoost(data, user.id);
        setPosts((prev) =>
          prev.some((existing) => existing.id === post.id) || hasRecentTimelineDuplicate(prev, post)
            ? prev
            : [post, ...prev].slice(0, 200),
        );
      } catch {
        // Ignore malformed stream events.
      }
    }, listId);
  }, [listId, user]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const data = await api.listTimeline(listId, LIMIT, cursor);
      if (data._emojis) injectEmojis(data._emojis);
      setPosts((prev) => [...prev, ...data.posts]);
      setCursor(data.cursor ?? null);
      setHasMore(data.has_more);
    } catch {
      // 다음 스크롤에서 재시도
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, hasMore, listId, loadingMore]);

  const updatePost = useCallback((updated?: PostData) => {
    if (!updated) {
      refreshPosts();
      return;
    }
    setPosts((prev) => prev.map((post) => (post.id === updated.id ? updated : post)));
  }, [refreshPosts]);

  const removePost = useCallback((post: PostData) => {
    setPosts((prev) => prev.filter((item) => item.id !== post.id));
  }, []);

  const addToDeck = async () => {
    if (!list) return;
    try {
      const layout = await api.getDeckLayout();
      const columns: DeckLayoutColumn[] = layout.columns || [];
      if (!columns.some((column) => column.kind === "list" && column.listId === list.id)) {
        columns.push({
          kind: "list",
          id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `list-${list.id}-${Date.now()}`,
          listId: list.id,
          listTitle: list.title,
        });
        await api.saveDeckLayout(columns);
      }
      router.push("/deck");
    } catch {
      setError("덱에 리스트 칼럼을 추가하지 못했습니다.");
    }
  };

  if (!authLoading && !user) {
    return <p className="empty-state">로그인이 필요합니다.</p>;
  }

  if (!Number.isFinite(listId)) {
    return <p className="empty-state">리스트를 찾을 수 없습니다.</p>;
  }

  return (
    <>
      <div className="page-header list-timeline-header">
        <h2>
          <Link href="/lists" className="list-back-link" aria-label="리스트 목록으로">
            <Icon name="chevron_left" />
          </Link>
          <Icon name="list" /> {list ? list.title : "리스트"}
        </h2>
        <div className="list-timeline-actions">
          {list && (
            <button className="btn btn-small btn-outline" onClick={() => setShowMembers(true)}>
              <Icon name="users" /> 멤버 편집 ({list.member_count})
            </button>
          )}
          {list && user?.deck_mode && (
            <button className="btn btn-small btn-outline" onClick={() => void addToDeck()}>
              <Icon name="deck" /> 덱에 추가
            </button>
          )}
          <button className="btn btn-small btn-outline" onClick={refreshPosts}>
            <Icon name="refresh" /> 새로고침
          </button>
        </div>
      </div>

      {error && <p className="empty-state">{error}</p>}
      {loading ? (
        <p className="empty-state">불러오는 중...</p>
      ) : posts.length === 0 && !error ? (
        <p className="empty-state">
          이 리스트에 표시할 게시글이 없습니다.{" "}
          {list && (
            <button className="btn btn-small btn-outline" onClick={() => setShowMembers(true)}>
              멤버 추가
            </button>
          )}
        </p>
      ) : (
        <InfiniteScroll hasMore={hasMore} loadingMore={loadingMore} loadMore={loadMore}>
          {posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              onUpdate={updatePost}
              onDelete={removePost}
            />
          ))}
        </InfiniteScroll>
      )}

      {showMembers && list && (
        <ListMembersModal
          list={list}
          onClose={() => setShowMembers(false)}
          onChanged={() => {
            void loadList();
            refreshPosts();
          }}
        />
      )}
    </>
  );
}
