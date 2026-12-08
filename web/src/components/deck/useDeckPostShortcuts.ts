"use client";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { api, type PostData } from "@/lib/api";
import { applyLike } from "@/lib/timeline";

export function isShortcutBlocked(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return true;
  const active = document.activeElement;
  const tag = (active?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (
    active instanceof HTMLElement &&
    (active.isContentEditable ||
      active.closest(".ProseMirror, .episode-editor") !== null)
  ) {
    return true;
  }
  const target = event.target instanceof HTMLElement ? event.target : null;
  const targetTag = (target?.tagName || "").toLowerCase();
  if (targetTag === "input" || targetTag === "textarea" || targetTag === "select") {
    return true;
  }
  if (
    target &&
    (target.isContentEditable ||
      target.closest(".ProseMirror, .episode-editor") !== null)
  ) {
    return true;
  }
  return (
    document.querySelector(
      ".modal-overlay, .reply-modal-backdrop.active, .shortcut-help-backdrop.active",
    ) !== null
  );
}

export function useDeckPostShortcuts({
  selectedPostId,
  getPost,
  updatePost,
  onOpen,
}: {
  selectedPostId: number | null;
  getPost: (id: number) => PostData | undefined;
  updatePost: (id: number, updater: (post: PostData) => PostData) => void;
  onOpen?: (post: PostData) => void;
}) {
  const router = useRouter();
  const accessRef = useRef({ getPost, updatePost, onOpen });

  useEffect(() => {
    accessRef.current = { getPost, updatePost, onOpen };
  });

  useEffect(() => {
    if (selectedPostId === null) return;
    const handler = (event: KeyboardEvent) => {
      if (isShortcutBlocked(event)) return;
      const post = accessRef.current.getPost(selectedPostId);
      if (!post) return;
      const update = accessRef.current.updatePost;
      const targetId = post.boost_of_id || post.id;

      if (event.key === "f") {
        event.preventDefault();
        const next = !post.liked;
        update(post.id, (p) => applyLike(p, next));
        (next ? api.like(targetId) : api.unlike(targetId)).catch(() => {
          update(post.id, (p) => applyLike(p, !next));
        });
        return;
      }

      if (event.key === "d") {
        event.preventDefault();
        const next = !post.bookmarked;
        update(post.id, (p) => ({ ...p, bookmarked: next }));
        (next ? api.bookmark(targetId) : api.unbookmark(targetId)).catch(() => {
          update(post.id, (p) => ({ ...p, bookmarked: !next }));
        });
        return;
      }

      if (event.key === "b") {
        event.preventDefault();
        if (
          !post.boosted &&
          (post.visibility === "mention" ||
            (!post.is_mine && post.visibility === "followers"))
        ) {
          return;
        }
        const next = !post.boosted;
        update(post.id, (p) => ({
          ...p,
          boosted: next,
          boosts_count: Math.max(0, (p.boosts_count || 0) + (next ? 1 : -1)),
        }));
        (next ? api.boost(targetId) : api.unboost(targetId)).catch(() => {
          update(post.id, (p) => ({
            ...p,
            boosted: !next,
            boosts_count: Math.max(0, (p.boosts_count || 0) + (next ? -1 : 1)),
          }));
        });
        return;
      }

      if (event.key === "r") {
        event.preventDefault();
        window.dispatchEvent(
          new CustomEvent("writ:reply-post", {
            detail: { postId: post.id, onlySelected: true },
          }),
        );
        return;
      }

      if (event.key === "Enter") {
        event.preventDefault();
        const open = accessRef.current.onOpen;
        if (open) {
          open(post);
          return;
        }
        router.push(
          post.boost_of_id
            ? `/post/${post.boost_of_id}`
            : post.number
              ? `/@${post.author.username}/${post.number}`
              : `/post/${post.id}`,
        );
        return;
      }

      if (event.key === "x") {
        event.preventDefault();
        const el = document.querySelector<HTMLElement>(
          `.post-card.selected[data-post-id="${post.id}"]`,
        );
        if (el) {
          const boxes = el.querySelectorAll("details.cw-box");
          const anyOpen = Array.from(boxes).some(
            (box) => (box as HTMLDetailsElement).open,
          );
          boxes.forEach((box) => {
            (box as HTMLDetailsElement).open = !anyOpen;
          });
        }
        window.dispatchEvent(
          new CustomEvent("writ:reveal-post", {
            detail: { postId: post.id, onlySelected: true },
          }),
        );
        return;
      }

      if (event.key === "e") {
        event.preventDefault();
        window.dispatchEvent(
          new CustomEvent("writ:open-media", {
            detail: { postId: post.id, onlySelected: true },
          }),
        );
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedPostId, router]);
}
