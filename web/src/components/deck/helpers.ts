import type { PostData } from "@/lib/api";

export function mergeUniquePosts(prev: PostData[], incoming: PostData[]): PostData[] {
  const seen = new Set(prev.map((p) => p.id));
  return [...prev, ...incoming.filter((p) => !seen.has(p.id))];
}

export function mergeNewFirst<T extends { id: number }>(prev: T[], incoming: T[]): T[] {
  const fresh = new Map(incoming.map((item) => [item.id, item]));
  const updated = prev.map((item) => fresh.get(item.id) ?? item);
  const existing = new Set(prev.map((item) => item.id));
  return [...incoming.filter((item) => !existing.has(item.id)), ...updated];
}

export interface StreamPostData extends PostData {
  type?: "delete" | "update" | "profile_update";
  user_id?: number;
  avatar?: string;
}

export function mergeStreamUpdate(existing: PostData, incoming: PostData): PostData {
  return {
    ...existing,
    ...incoming,
    liked: existing.liked,
    bookmarked: existing.bookmarked,
    boosted: existing.boosted,
    my_vote: existing.my_vote,
    my_reaction: existing.my_reaction,
    is_mine: existing.is_mine,
    is_following_author: existing.is_following_author,
  };
}

export function normalizeIncomingBoost(post: PostData, viewerId: number | null): PostData {
  if (!post.boost_of_id) return post;
  const boostedBy = post.boosted_by || [];
  return {
    ...post,
    boosted: post.boosted || (viewerId != null && boostedBy.some((u) => u.id === viewerId)),
    is_mine: viewerId != null && post.author ? post.author.id === viewerId : post.is_mine,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function postMatchesTag(post: PostData, tag: string): boolean {
  const name = tag.replace(/^#+/, "").trim();
  if (!name) return false;
  const pattern = new RegExp(`#${escapeRegExp(name)}(?![\\w가-힣])`, "i");
  return pattern.test(post.content || "");
}

export function postMatchesQuery(post: PostData, query: string): boolean {
  const value = query.trim();
  if (!value) return false;
  if (value.startsWith("#")) return postMatchesTag(post, value);
  const text = (post.content || "").replace(/<[^>]*>/g, " ").toLowerCase();
  return text.includes(value.toLowerCase());
}
