"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, TagData } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import Icon from "@/components/Icon";

export default function FollowedTagsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [tags, setTags] = useState<TagData[]>([]);
  const [loadedUserId, setLoadedUserId] = useState<number | null>(null);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const loading = user ? loadedUserId !== user.id : false;

  const searchTag = (event: React.FormEvent) => {
    event.preventDefault();
    const tag = query.trim().replace(/^#+/, "");
    if (!tag) return;
    router.push(`/tags/${encodeURIComponent(tag)}`);
  };

  useEffect(() => {
    if (authLoading || !user) return;
    let cancelled = false;
    api
      .getFollowedTags("post")
      .then((d) => {
        if (cancelled) return;
        setTags(d.tags);
        setLoadedUserId(user.id);
      })
      .catch(() => {
        if (cancelled) return;
        setTags([]);
        setLoadedUserId(user.id);
      });
    return () => {
      cancelled = true;
    };
  }, [authLoading, user]);

  const unfollow = async (tag: TagData) => {
    if (busyName) return;
    setBusyName(tag.name_raw);
    try {
      await api.unfollowTag(tag.name_raw);
      setTags((prev) => prev.filter((t) => t.name_raw !== tag.name_raw));
      window.dispatchEvent(new Event("tagfollowchange"));
    } catch {}
    setBusyName(null);
  };

  return (
    <div className="tag-page-layout">
      <div className="page-header tag-follow-header">
        <h2><Icon name="tag" /> 팔로우 태그</h2>
        <form className="tag-follow-search" onSubmit={searchTag}>
          <Icon name="search" size={14} />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="태그 검색"
            aria-label="태그 검색"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="검색어 지우기">
              <Icon name="x" size={12} />
            </button>
          )}
        </form>
      </div>
      {authLoading || loading ? (
        <p className="empty-state">로딩 중...</p>
      ) : !user ? (
        <p className="empty-state">로그인하면 팔로우한 태그를 볼 수 있습니다.</p>
      ) : tags.length === 0 ? (
        <p className="empty-state">팔로우한 태그가 없습니다.</p>
      ) : (
        <ul className="tag-follow-list">
          {tags.map((tag) => (
            <li key={tag.id} className="tag-follow-item">
              <Link href={`/tags/${encodeURIComponent(tag.name_raw)}`} className="tag-follow-link">
                <span className="tag-follow-name">#{tag.name}</span>
              </Link>
              <button
                className="btn btn-small btn-outline"
                onClick={() => unfollow(tag)}
                disabled={busyName === tag.name_raw}
              >
                <Icon name="check" /> 팔로잉
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
