"use client";
import { useEffect, useRef, type MouseEvent, type RefObject } from "react";
import type { PostData } from "@/lib/api";
import Icon from "@/components/Icon";
import PostDetailView from "@/components/post/PostDetailView";
import ProfileView from "@/components/profile/ProfileView";
import { ScrollRootContext } from "@/components/ScrollRootContext";
import type { ColumnKind } from "./config";
import type { DeckDetailState } from "./detail";

export default function DeckDetailColumn({
  kind,
  sourceLabel,
  detail,
  active,
  onBack,
  onOpenPost,
  onClearFocus,
}: {
  kind: ColumnKind;
  sourceLabel: string;
  detail: DeckDetailState;
  active: boolean;
  onBack: () => void;
  onOpenPost: (post: PostData) => void;
  onClearFocus: () => void;
}) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const title =
    detail.target.type === "post" ? "게시글" : `@${detail.target.username}`;

  useEffect(() => {
    if (!active) return;
    const body = bodyRef.current;
    if (!body) return;
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && body.contains(activeElement)) {
      return;
    }
    body.focus({ preventScroll: true });
  }, [active]);

  const handleBodyClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (
      target.closest(
        ".post-card, .empty-state, .deck-detail-restricted, a, button, input, textarea, select, details, summary, .profile-header, .profile-header-banner, .modal-overlay, .reply-modal-backdrop, .shortcut-help-backdrop, h1, h2, h3, h4, h5, h6",
      )
    ) {
      return;
    }
    onClearFocus();
  };

  return (
    <section
      className={`deck-column deck-column-detail${active ? " is-active" : ""}`}
      data-column-kind={kind}
      aria-label={`${sourceLabel} 상세`}
    >
      <header className="deck-column-header deck-detail-header">
        <button
          type="button"
          className="deck-detail-back"
          onClick={onBack}
          title="뒤로 (Backspace)"
          aria-label={`${sourceLabel} 목록으로 돌아가기`}
        >
          <Icon name="chevron_left" size={16} />
          <span className="deck-detail-back-label">{sourceLabel}</span>
        </button>
        <span className="deck-detail-title">{title}</span>
      </header>
      <div
        ref={bodyRef}
        className="deck-column-detail-body"
        tabIndex={-1}
        onClick={handleBodyClick}
      >
        <ScrollRootContext.Provider
          value={bodyRef as RefObject<HTMLElement | null>}
        >
          {detail.target.type === "post" ? (
            <PostDetailView
              key={`post:${detail.target.postId}`}
              postId={detail.target.postId}
              compact
              active={active}
              selectedPostId={active ? detail.focusedPostId : null}
              onOpenPost={onOpenPost}
              onBack={onBack}
              scrollRootRef={bodyRef as RefObject<HTMLElement | null>}
            />
          ) : (
            <ProfileView
              key={`user:${detail.target.username}`}
              username={detail.target.username}
              selectedPostId={active ? detail.focusedPostId : null}
              onOpenPost={onOpenPost}
            />
          )}
        </ScrollRootContext.Provider>
      </div>
    </section>
  );
}
