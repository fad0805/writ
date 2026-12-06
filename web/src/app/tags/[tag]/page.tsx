"use client";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api, PostData, TagData } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import PostCard from "@/components/PostCard";
import Icon from "@/components/Icon";

const PAGE_SIZE = 20;

function TagContent() {
  const params = useParams<{ tag: string }>();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const rawParam = Array.isArray(params.tag) ? params.tag[0] : params.tag;
  const tagName = decodeURIComponent(rawParam || "");
  const author = searchParams.get("author") || "";

  const [tag, setTag] = useState<TagData | null>(null);
  const [posts, setPosts] = useState<PostData[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [notFoundKey, setNotFoundKey] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const offsetRef = useRef(0);

  const requestKey = `${tagName}\u0000${author}`;
  const loading = loadedKey !== requestKey;
  const notFound = notFoundKey === requestKey && !loading;

  useEffect(() => {
    let cancelled = false;
    offsetRef.current = 0;
    api
      .getTag(tagName, PAGE_SIZE, 0, author || undefined)
      .then((d) => {
        if (cancelled) return;
        setTag(d.tag);
        setPosts(d.posts);
        setTotal(d.total);
        setHasMore(d.has_more);
        offsetRef.current = d.posts.length;
        setNotFoundKey(null);
        setLoadedKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setTag(null);
        setPosts([]);
        setTotal(0);
        setHasMore(false);
        setNotFoundKey(requestKey);
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey, tagName, author]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const d = await api.getTag(tagName, PAGE_SIZE, offsetRef.current, author || undefined);
      setPosts((prev) => {
        const ids = new Set(prev.map((p) => p.id));
        return [...prev, ...d.posts.filter((p) => !ids.has(p.id))];
      });
      setHasMore(d.has_more);
      setTotal(d.total);
      offsetRef.current += d.posts.length;
    } catch {}
    setLoadingMore(false);
  }, [loadingMore, hasMore, tagName, author]);

  const toggleFollow = async () => {
    if (!user || !tag || followBusy) return;
    setFollowBusy(true);
    try {
      if (tag.following) {
        await api.unfollowTag(tag.name_raw);
      } else {
        await api.followTag(tag.name_raw);
      }
      setTag((prev) => (prev ? { ...prev, following: !prev.following } : prev));
      window.dispatchEvent(new Event("tagfollowchange"));
    } catch {}
    setFollowBusy(false);
  };

  const display = tag?.name || tagName;
  const authorHandle = author.replace(/^@/, "");

  return (
    <div className="tag-page-layout">
      <div className="page-header tag-page-header">
        <h2>
          <Icon name="tag" /> #{display}
        </h2>
        {user && tag && (
          <button
            className={`btn btn-small ${tag.following ? "btn-outline" : "btn-primary"}`}
            onClick={toggleFollow}
            disabled={followBusy}
          >
            <Icon name={tag.following ? "check" : "plus"} /> {tag.following ? "팔로잉" : "팔로우"}
          </button>
        )}
      </div>
      {authorHandle && (
        <div className="tag-page-filter">
          <Link href={`/tags/${encodeURIComponent(tagName)}`}>
            <Icon name="user" /> @{authorHandle}의 글만 보는 중 <Icon name="x" size={12} />
          </Link>
        </div>
      )}
      {loading ? (
        <p className="empty-state">로딩 중...</p>
      ) : notFound ? (
        <p className="empty-state">태그를 찾을 수 없습니다.</p>
      ) : posts.length === 0 ? (
        <p className="empty-state">이 태그가 달린 공개 게시글이 없습니다.</p>
      ) : (
        <>
          <p className="tag-page-count">{total}개의 게시글</p>
          {posts.map((p) => (
            <PostCard key={p.id} post={p} />
          ))}
          {hasMore && (
            <button className="btn btn-outline tag-page-more" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? "불러오는 중..." : "더 보기"}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function TagFallback() {
  return <div className="empty-state">로딩 중...</div>;
}

export default function TagPage() {
  return (
    <Suspense fallback={<TagFallback />}>
      <TagContent />
    </Suspense>
  );
}
