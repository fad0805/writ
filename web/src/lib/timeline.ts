import type { PostData } from "@/lib/api";

export const MAX_TL_POSTS = 300;
export const MAX_DELETED_IDS = 200;

// 서버의 like/unlike가 별(★) 리액션으로 처리되므로, 좋아요 토글 시
// liked/likes_count 뿐 아니라 reactions(my_reaction 포함)도 함께 반영한다.
export function applyLike(p: PostData, like: boolean): PostData {
  const reactions = { ...(p.reactions || {}) };
  const myReact = p.my_reaction;
  if (like) {
    if (myReact && myReact !== "★") {
      if ((reactions[myReact] || 0) <= 1) delete reactions[myReact];
      else reactions[myReact] -= 1;
    }
    reactions["★"] = (reactions["★"] || 0) + 1;
    return { ...p, liked: true, my_reaction: "★", reactions, likes_count: Math.max(0, (p.likes_count || 0) + 1) };
  }
  const emoji = myReact || "★";
  if ((reactions[emoji] || 0) <= 1) delete reactions[emoji];
  else reactions[emoji] -= 1;
  return { ...p, liked: false, my_reaction: null, reactions, likes_count: Math.max(0, (p.likes_count || 0) - 1) };
}

export function capPosts<T>(posts: T[], max = MAX_TL_POSTS): T[] {
  if (posts.length <= max) return posts;
  return posts.slice(0, max);
}

export function pruneDeletedIds(ids: Set<number>, max = MAX_DELETED_IDS): Set<number> {
  if (ids.size <= max) return ids;
  for (const id of ids) {
    if (ids.size <= max) break;
    ids.delete(id);
  }
  return ids;
}
// Mastodon FeedManager::REBLOG_FALLOFF 와 동일한 타임라인 최신 항목 수.
// 최근 이 개수 안에 같은 원글이 이미 있으면 새 부스트로 다시 끌어올리지 않는다.
export const REBLOG_FALLOFF = 80;

export function postTimelineKey(post: Pick<PostData, "id" | "boost_of_id">): number {
  return post.boost_of_id ?? post.id;
}

export function hasRecentTimelineDuplicate(
  posts: PostData[],
  incoming: Pick<PostData, "id" | "boost_of_id">,
  falloff = REBLOG_FALLOFF,
): boolean {
  const key = postTimelineKey(incoming);
  return posts.slice(0, falloff).some((p) => postTimelineKey(p) === key);
}
