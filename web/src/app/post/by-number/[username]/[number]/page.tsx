"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import Head from "next/head";
import PostDetailView from "@/components/post/PostDetailView";

export default function PostByNumberPage() {
  const params = useParams();
  const username = Array.isArray(params.username) ? params.username[0] : params.username;
  const number = Array.isArray(params.number) ? params.number[0] : params.number;
  const [postId, setPostId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!username || !number) return;
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    (async () => {
      try {
        const res = await fetch(
          `/api/by-number/${encodeURIComponent(username)}/${encodeURIComponent(number)}`,
          { credentials: "include" },
        );
        if (!res.ok) {
          if (!cancelled) setNotFound(true);
          return;
        }
        const post = await res.json();
        if (!post?.id) {
          if (!cancelled) setNotFound(true);
          return;
        }
        if (!cancelled) setPostId(Number(post.id));
      } catch {
        if (!cancelled) setNotFound(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [username, number]);

  if (loading) return <div className="empty-state">로딩 중...</div>;
  if (notFound || postId == null) {
    return <div className="empty-state">게시글을 찾을 수 없습니다.</div>;
  }

  return (
    <>
      <Head>
        <link
          rel="alternate"
          type="application/activity+json"
          href={`/@${username}/${number}`}
        />
      </Head>
      <PostDetailView postId={postId} />
    </>
  );
}
