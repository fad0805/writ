"use client";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FaBookmark, FaRegBookmark } from "react-icons/fa6";
import { PostData, User } from "@/lib/api";
import Icon from "./Icon";
import EmojiPicker from "./EmojiPicker";
import ShareButton from "@/components/ShareButton";

export default React.memo(function PostActions({ post, currentUser, liked, likesCount, myReaction, boosted, boostsCount, bookmarked, pinned, showMoreActions, remoteUrl, onReply, onToggleLike, onToggleBoost, onToggleBookmark, onReact, onToggleMore, onTogglePin, onEdit, onRewrite, onDelete, onReport }: {
  post: PostData;
  currentUser: User | null;
  liked: boolean;
  likesCount: number;
  myReaction: string | null;
  boosted: boolean;
  boostsCount: number;
  bookmarked: boolean;
  pinned: boolean;
  showMoreActions: boolean;
  remoteUrl: string;
  onReply: () => void;
  onToggleLike: () => void;
  onToggleBoost: () => void;
  onToggleBookmark: () => void;
  onReact: (emoji: string) => void;
  onToggleMore: () => void;
  onTogglePin: () => void;
  onEdit: () => void;
  onRewrite: () => void;
  onDelete: () => void;
  onReport: () => void;
}) {
  const moreRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);

  const updateMenuPos = useCallback(() => {
    if (!buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const menuRect = dropdownRef.current?.getBoundingClientRect();
    const menuHeight = menuRect && menuRect.height > 0 ? menuRect.height : 200;
    const menuWidth = menuRect && menuRect.width > 0 ? menuRect.width : 180;
    const gap = 4;
    const edge = 8;
    const spaceAbove = rect.top - gap - edge;
    const spaceBelow = window.innerHeight - rect.bottom - gap - edge;
    const openBelow = spaceAbove < menuHeight && spaceAbove < spaceBelow;
    const rawTop = openBelow ? rect.bottom + gap : rect.top - gap - menuHeight;
    const top = Math.max(edge, Math.min(rawTop, window.innerHeight - menuHeight - edge));
    const left = Math.max(edge, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - edge));
    setMenuPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!showMoreActions) {
      setMenuPos(null);
      return;
    }
    updateMenuPos();
    const frame = requestAnimationFrame(updateMenuPos);
    window.addEventListener("scroll", updateMenuPos, true);
    window.addEventListener("resize", updateMenuPos);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", updateMenuPos, true);
      window.removeEventListener("resize", updateMenuPos);
    };
  }, [showMoreActions, updateMenuPos]);

  useEffect(() => {
    if (!showMoreActions) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (moreRef.current?.contains(target) || dropdownRef.current?.contains(target)) return;
      onToggleMore();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onToggleMore();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [showMoreActions, onToggleMore]);

  const canBoost = !boosted && (post.visibility === "mention" || (!post.is_mine && post.visibility === "followers"));
  const moreActionsVisible = post.is_mine || currentUser?.is_admin || (currentUser && !post.is_mine);

  return (
    <div className="post-actions" onClick={(e) => e.stopPropagation()}>
      <button onClick={onReply} className="action-btn">
        <Icon name="reply" /> {typeof post.replies_count === "number" ? post.replies_count : 0}
      </button>
      <form className="inline-form" onSubmit={(e) => e.preventDefault()}>
        <button type="button" onClick={onToggleBoost} disabled={canBoost} className={`action-btn ${boosted ? "boosted" : ""}`}>
          <Icon name="refresh" /> {typeof boostsCount === "number" ? boostsCount : 0}
        </button>
      </form>
      {currentUser?.enable_reactions !== false ? (
        <span onClick={(e) => e.stopPropagation()} className="relative-wrap" style={{ marginBottom: -2 }}>
          <EmojiPicker onEmoji={onReact} />
        </span>
      ) : (
        <form className="inline-form" onSubmit={(e) => e.preventDefault()}>
          <button type="button" onClick={onToggleLike} className={`action-btn ${liked ? "liked" : ""}`}>
            <Icon name={myReaction && liked ? "star_filled" : liked ? "star_filled" : "star"} /> {typeof likesCount === "number" ? likesCount : 0}
          </button>
        </form>
      )}
      <button onClick={(e) => { e.stopPropagation(); onToggleBookmark(); }} className={`action-btn${bookmarked ? " bookmarked" : ""}`} style={{ color: bookmarked ? "#5b7db5" : undefined }}>
        {bookmarked ? <FaBookmark size={18} /> : <FaRegBookmark size={18} />}
      </button>
      {moreActionsVisible && (
        <div className="post-actions-more" ref={moreRef} onClick={(e) => e.stopPropagation()}>
          <button ref={buttonRef} onClick={onToggleMore} className="action-btn post-actions-more-btn">
            <Icon name="more_horizontal" />
          </button>
          {showMoreActions && menuPos && typeof document !== "undefined" && createPortal(
            <div
              ref={dropdownRef}
              className="post-actions-dropdown post-actions-dropdown-portal"
              style={{ top: menuPos.top, left: menuPos.left }}
              onClick={(e) => e.stopPropagation()}
            >
              <ShareButton url={post.author?.username?.includes('@') && remoteUrl ? remoteUrl : (post.number ? `/@${post.author.username}/${post.number}` : `/post/${post.id}`)} className="post-actions-dropdown-item" />
              {post.is_mine && post.visibility !== "mention" && (
                <button onClick={() => { onToggleMore(); onTogglePin(); }} className="post-actions-dropdown-item">
                  <Icon name={pinned ? "pin_filled" : "pin"} /> {pinned ? "고정 해제" : "고정"}
                </button>
              )}
              {post.is_mine && (
                <button onClick={() => { onToggleMore(); onEdit(); }} className="post-actions-dropdown-item">
                  <Icon name="edit" /> 수정
                </button>
              )}
              {post.is_mine && (
                <button onClick={() => { onToggleMore(); onRewrite(); }} className="post-actions-dropdown-item">
                  <Icon name="trash" /> 지우고 다시 쓰기
                </button>
              )}
              {(post.is_mine || currentUser?.is_admin) && (
                <button onClick={() => { onToggleMore(); onDelete(); }} className="post-actions-dropdown-item post-actions-dropdown-danger">
                  <Icon name="trash" /> 삭제
                </button>
              )}
              {currentUser && !post.is_mine && (
                <button onClick={() => { onToggleMore(); onReport(); }} className="post-actions-dropdown-item">
                  <Icon name="flag" /> 신고
                </button>
              )}
            </div>,
            document.body
          )}
        </div>
      )}
    </div>
  );
});
