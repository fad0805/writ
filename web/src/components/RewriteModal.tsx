"use client";
import { useEffect } from "react";
import { PostData } from "@/lib/api";
import ReplyModal from "./ReplyModal";
import PostForm from "./PostForm";

export default function RewriteModal({ post, initialContent, initialSummary, initialVisibility, initialMedia, onClose, onDone, beforeSubmit }: {
  post: PostData;
  initialContent?: string;
  initialSummary: string;
  initialVisibility?: string;
  initialMedia: { url: string; type: string; alt?: string }[];
  onClose: () => void;
  onDone?: (newPost?: PostData) => void;
  beforeSubmit?: () => Promise<void> | void;
}) {
  useEffect(() => {
    // 답글 리라이트는 ReplyModal이 자체적으로 포커스를 잡는다.
    if (post.reply_context) return;
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    // 모달이 동적으로 로드돼 textarea가 늦게 붙을 수 있어 잠깐 재시도한다.
    const id = window.setInterval(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(".reply-modal .textarea-ta");
      if (!ta) return;
      ta.focus();
      ta.selectionStart = ta.selectionEnd = ta.value.length;
      window.clearInterval(id);
    }, 50);
    return () => {
      window.removeEventListener("keydown", handler);
      window.clearInterval(id);
    };
  }, [post.reply_context, onClose]);

  if (post.reply_context) {
    return (
      <ReplyModal post={{
        id: post.reply_context.id,
        number: post.reply_context.number,
        content: post.reply_context.content,
        author: post.reply_context.author,
        visibility: post.reply_context.visibility,
        summary: "",
        created_at: null,
        ap_id: "",
        likes_count: 0,
        boosts_count: 0,
        replies_count: 0,
        liked: false,
        boosted: false,
        bookmarked: false,
        is_mine: false,
        reply_context: null,
        media_attachments: [],
      }} initialContent={initialContent} initialSummary={initialSummary} initialMedia={initialMedia} onClose={onClose} onDone={(newPost) => { onClose(); onDone?.(newPost); }} beforeSubmit={beforeSubmit} />
    );
  }
  return (
    <div className="reply-modal-backdrop active" onClick={onClose}>
      <div className="reply-modal modal-form" onClick={(e) => e.stopPropagation()}>
        <button className="reply-modal-close" onClick={onClose}>×</button>
        <h3>지우고 다시 쓰기</h3>
        <PostForm onDone={(newPost) => { onClose(); onDone?.(newPost); }} initialContent={initialContent} initialSummary={initialSummary} initialVisibility={initialVisibility} initialMedia={initialMedia} beforeSubmit={beforeSubmit} />
      </div>
    </div>
  );
}
