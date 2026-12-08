"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type NotificationData } from "@/lib/api";
import PostCard from "@/components/PostCard";
import Icon from "@/components/Icon";
import Avatar from "@/components/Avatar";
import {
  renderCustomEmojis,
  renderReaction,
  withReactionEmojis,
  type CustomEmoji,
} from "@/lib/emojis";
import { domainFromHandle } from "@/lib/reactions";
import { sanitizeName } from "@/lib/sanitize";

const NOTIF_ICONS: Record<string, string> = {
  follow: "user_solid",
  follow_request: "user_solid",
  like: "star_filled",
  boost: "refresh",
  reply: "mention",
  mention: "mention",
  post: "bell_solid",
  moderation: "shield_filled",
  new_episode: "book",
  poll_ended: "chart",
  archive: "archive",
};

const TYPE_NAMES: Record<string, string> = { post: "게시글", novel: "시리즈", episode: "에피소드" };
const ACTION_NAMES: Record<string, string> = { warning: "경고", freeze: "동결", sensitive: "민감 처리", limit: "제한", suspend: "정지", unsuspend: "정지 해제" };

const mergeEmojis = (base: CustomEmoji[], extra?: CustomEmoji[]): CustomEmoji[] => {
  const map = new Map((base || []).map((e) => [e.keyword, e]));
  for (const e of extra || []) {
    if (e && e.keyword && e.url && !map.has(e.keyword)) map.set(e.keyword, e);
  }
  return Array.from(map.values());
};

const typeText = (t: string, meta?: NotificationData["metadata"], emojiMap?: CustomEmoji[], reactionEmojis?: Record<string, string>, reactionDomain = "") => {
  if (t === "follow") return "님이 회원님을 팔로우했습니다";
  if (t === "follow_request") return "님이 회원님을 팔로우 요청했습니다";
  if (t === "like") {
    const reaction = meta?.reaction;
    if (reaction) {
      const rendered = sanitizeName(renderReaction(reaction, withReactionEmojis(emojiMap || [], reactionEmojis, reactionDomain)));
      return <span>님이 <span dangerouslySetInnerHTML={{ __html: rendered }} /> 리액션했습니다</span>;
    }
    return "님이 회원님의 글을 즐겨찾기했습니다";
  }
  if (t === "boost") return "님이 회원님의 글을 부스트했습니다";
  if (t === "reply" || t === "mention") return "님이 회원님을 언급했습니다";
  if (t === "post") return "님이 새 글을 작성했습니다";
  if (t === "new_episode") {
    if (meta) return `님이 시리즈 "${meta.novel_title}"에 새 에피소드를 작성했습니다`;
    return "님이 새 에피소드를 작성했습니다";
  }
  if (t === "moderation") {
    if (meta?.type === "report") return `님이 ${TYPE_NAMES[meta.target_type || ""] || meta.target_type}을(를) 신고했습니다`;
    if (meta?.type === "new_user") return `님이 가입했습니다`;
    const act = ACTION_NAMES[meta?.action || ""] || meta?.action || "중재";
    return `계정에 ${act} 조치가 적용되었습니다.`;
  }
  if (t === "archive") {
    if (meta?.status === "failed") return "아카이브 생성에 실패했습니다";
    return "아카이브가 준비되었습니다";
  }
  return "";
};

const fmtTime = (t: string | null) => {
  if (!t) return "";
  const d = new Date(t);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export default function NotificationItem({
  n,
  emojiMap,
  onApprove,
  onReject,
  onRemove,
  selectedPostId,
}: {
  n: NotificationData;
  emojiMap: CustomEmoji[];
  onApprove: (username: string) => void | Promise<void>;
  onReject: (username: string) => void | Promise<void>;
  onRemove: (id: number) => void;
  selectedPostId?: number | null;
}) {
  const router = useRouter();

  // 투표 참여 알림은 익명성을 위해 표시하지 않는다.
  if (n.type === "vote") {
    return null;
  }
  if ((n.type === "mention" || n.type === "reply") && n.post && n.from_user) {
    return (
      <PostCard
        post={n.post}
        mentionBy={n.from_user}
        selected={n.post.id === selectedPostId}
      />
    );
  }

  const migrate = async (approve: boolean) => {
    const form = new FormData();
    form.append("notification_id", String(n.id));
    await fetch(`/api/settings/migrate/${approve ? "approve" : "reject"}`, {
      method: "POST",
      credentials: "include",
      body: form,
    });
    onRemove(n.id);
    if (approve) window.dispatchEvent(new Event("followchange"));
  };

  return (
    <div className="notif-card" data-type={n.type}
      data-deck-user={n.type === "moderation" && n.metadata?.type === "new_user" ? n.from_user?.username : undefined}
      onClick={() => {
        if (n.type === "moderation" && n.metadata?.type === "report") router.push(`/admin/reports/${n.metadata.report_id}`);
        else if (n.type === "moderation" && n.metadata?.type === "new_user") router.push(`/@${n.from_user?.username}`);
        else if (n.type === "mention" && n.post?.is_dm && n.from_user) router.push(`/direct/${n.from_user.id}`);
        else if (n.type === "new_episode" && n.metadata?.novel_id && n.metadata?.episode_id) router.push(`/series/${n.metadata.novel_id}/episodes/${n.metadata.episode_id}`);
        else if (n.type === "archive") router.push("/users/settings/data");
      }}
      style={{ cursor: ((n.type === "moderation" && (n.metadata?.type === "report" || n.metadata?.type === "new_user")) || (n.type === "mention" && n.post?.is_dm) || n.type === "new_episode" || n.type === "archive") ? "pointer" : undefined }}>
      <div className="notif-icon notif-icon-dynamic" data-deck-user={n.from_user && n.type !== "archive" ? n.from_user.username : undefined} style={{ color: n.type === "like" ? "#f1c40f" : n.type === "boost" ? "var(--accent)" : n.type === "follow" ? "#4fc3f7" : n.type === "new_episode" ? "#9b59b6" : n.type === "archive" ? "var(--accent)" : (n.type === "moderation" && n.metadata?.type === "new_user") ? "#4fc3f7" : n.type === "moderation" ? "var(--danger)" : "var(--text-muted)", borderRadius: 8, overflow: "hidden", flexShrink: 0, cursor: n.from_user && n.type !== "archive" ? "pointer" : undefined }} onClick={n.from_user && n.type !== "archive" ? (e) => { e.stopPropagation(); router.push(`/@${n.from_user!.username}`); } : undefined}>
        {n.from_user && (n.type === "like" || n.type === "boost" || n.type === "follow" || n.type === "follow_request" || n.type === "mention" || n.type === "new_episode" || n.type === "poll_ended" || (n.type === "moderation" && n.metadata?.type === "new_user") || (n.type === "moderation" && n.metadata?.type === "migrate_request")) ? (
          <Avatar user={n.from_user} style={{ width: 40, height: 40, borderRadius: 8 }} />
        ) : (
          <Icon name={(n.type === "moderation" && n.metadata?.type === "new_user") ? "user_solid" : NOTIF_ICONS[n.type] || "bell"} size={20} />
        )}
      </div>
      <div className="notif-body">
        {n.type === "moderation" && n.metadata?.type === "report" ? (
          <>
            <Link href={`/@${n.from_user?.username}`} className="notif-from-link"><span dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojis(n.from_user?.display_name || "", emojiMap)) }} /></Link>{" "}
            님이 <strong>{TYPE_NAMES[n.metadata.target_type] || n.metadata.target_type}</strong>을(를) 신고했습니다
            <div className="notif-mod-message">
              <div style={{ fontSize: 13, marginBottom: 2 }}>
                {n.metadata.target_author && <span>작성자: {n.metadata.target_author} · </span>}
                대상 #{n.metadata.target_id}
              </div>
              {n.metadata.target_label && <div style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 4 }}>&quot;{n.metadata.target_label}&quot;</div>}
              <div style={{ fontSize: 13 }}>사유: {n.metadata.reason}</div>
            </div>
          </>
        ) : n.type === "moderation" && n.metadata?.type === "new_user" ? (
          <><Link href={`/@${n.from_user?.username}`} className="notif-from-link"><span dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojis(n.from_user?.display_name || "", emojiMap)) }} /></Link> 님이 가입했습니다</>
        ) : n.type === "moderation" && n.metadata?.type === "migrate_request" ? (
          <><Link href={`/@${n.from_user?.username}`} className="notif-from-link"><span dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojis(n.from_user?.display_name || n.from_user?.username || "", emojiMap)) }} /></Link> 님이 계정 이전을 요청했습니다
          <div style={{ marginTop: 6, display: "flex", gap: 6 }}>
            <button onClick={() => migrate(true)} className="btn btn-primary btn-small">수락</button>
            <button onClick={() => migrate(false)} className="btn btn-small btn-outline">거절</button>
          </div></>
        ) : n.type === "moderation" ? (
          <><span className="font-bold" style={{ color: "var(--danger)" }}>{ACTION_NAMES[n.metadata?.action || ""] || n.metadata?.action || "중재"}</span> 조치가 적용되었습니다.</>
        ) : n.type === "archive" ? (
          <>
            {n.metadata?.status === "failed" ? "아카이브 생성에 실패했습니다." : "아카이브가 준비되었습니다."}
            {n.metadata?.status !== "failed" && (
              <Link href="/users/settings/data" className="notif-from-link"> 내려받기</Link>
            )}
          </>
        ) : n.type === "poll_ended" ? (
          <>회원님이 참여한 투표가 끝났습니다</>
        ) : (
          <>{n.from_user && (
            <Link href={`/@${n.from_user.username}`} className="notif-from-link">
              <span dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojis(n.from_user.display_name, emojiMap)) }} />
            </Link>
          )}{" "}
          {typeText(n.type, n.metadata, mergeEmojis(emojiMap, n.post?._emojis), n.post?._reaction_emojis, domainFromHandle(n.from_user?.username))}</>
        )}
        <span className="notif-time">{fmtTime(n.created_at)}</span>
        {n.type === "moderation" && n.metadata?.message && n.metadata?.type !== "report" && n.metadata?.type !== "new_user" && (
          <div className="notif-mod-message">{n.metadata.message}</div>
        )}
        {n.type === "follow_request" && n.from_user && (
          <div className="notif-follow-btns">
            <button onClick={() => onApprove(n.from_user!.username)} className="btn btn-primary btn-small btn-follow">수락</button>
            <button onClick={() => onReject(n.from_user!.username)} className="btn btn-small btn-follow text-muted">거절</button>
          </div>
        )}
        {n.post && (
          <PostCard
            post={n.post}
            readonly
            selected={n.post.id === selectedPostId}
          />
        )}
      </div>
    </div>
  );
}
