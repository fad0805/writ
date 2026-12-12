"use client";
import { useParams, useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import { api, NovelData, EpisodeData, NoticeData, User } from "@/lib/api";
import Icon from "@/components/Icon";
import InfiniteScroll from "@/components/InfiniteScroll";
import ShareButton from "@/components/ShareButton";
import SharePostModal from "@/components/SharePostModal";
import RemoteBadge from "@/components/RemoteBadge";
import Link from "next/link";
import { hashColor } from "@/lib/avatar";
import { useAuth } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";

const STATUS_LABELS: Record<string, string> = { ongoing: "연재중", hiatus: "휴재", discontinued: "연재중단", completed: "완결" };
const STATUS_ICONS: Record<string, string> = { ongoing: "edit", hiatus: "moon", discontinued: "x", completed: "check" };
const EPISODE_PAGE_SIZE = 20;

interface ReportRule {
  id: number;
  title: string;
}

interface MutesResp {
  mutes?: { novel_id: number }[];
}

type NovelWithFollowers = NovelData & { followers_count?: number };

function CoverImg({ novel, coverRevealed, setCoverRevealed }: { novel: NovelData; coverRevealed: boolean; setCoverRevealed: (v: boolean) => void }) {
  const isCovSensitive = novel.is_sensitive;
  return (
    <div style={{ position: "relative", display: "inline-block" }}>
      <img src={novel.cover_image} alt="" className="cover-img" style={{ filter: isCovSensitive && !coverRevealed ? "blur(12px)" : "none", transition: "filter 0.2s", cursor: isCovSensitive ? "pointer" : undefined }} onClick={() => { if (isCovSensitive && !coverRevealed) setCoverRevealed(true); }} />
      {isCovSensitive && coverRevealed && <button onClick={(e) => { e.stopPropagation(); setCoverRevealed(false); }} style={{ position: "absolute", top: 4, right: 4, zIndex: 2, background: "rgba(0,0,0,0.6)", border: "none", borderRadius: 4, color: "#fff", fontSize: 12, padding: "3px 10px", cursor: "pointer" }}>가리기</button>}
      {isCovSensitive && !coverRevealed && <div style={{ position: "absolute", inset: 0, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }} onClick={() => setCoverRevealed(true)}><span style={{ background: "rgba(0,0,0,0.6)", color: "#fff", fontSize: 12, fontWeight: 600, padding: "6px 14px", borderRadius: 6 }}>클릭하여 표시</span></div>}
    </div>
  );
}

export default function NovelDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { user } = useAuth();
  const [novel, setNovel] = useState<NovelData | null>(null);
  const [episodes, setEpisodes] = useState<EpisodeData[]>([]);
  const [episodesOffset, setEpisodesOffset] = useState(0);
  const [episodesHasMore, setEpisodesHasMore] = useState(false);
  const [loadingMoreEpisodes, setLoadingMoreEpisodes] = useState(false);
  const [author, setAuthor] = useState<User | null>(null);
  const [isMine, setIsMine] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [isSeriesMuted, setIsSeriesMuted] = useState(false);
  const [isSeriesPinned, setIsSeriesPinned] = useState(false);
  const [coverRevealed, setCoverRevealed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pinnedNotices, setPinnedNotices] = useState<NoticeData[]>([]);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [showSharePost, setShowSharePost] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportError, setReportError] = useState("");
  const [reportDone, setReportDone] = useState(false);
  const [reportRules, setReportRules] = useState<ReportRule[]>([]);
  const [selectedRuleIds, setSelectedRuleIds] = useState<number[]>([]);

  useEffect(() => {
    if (!showMoreMenu && !showShareMenu) return;
    const close = () => { setShowMoreMenu(false); setShowShareMenu(false); };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [showMoreMenu, showShareMenu]);

  useEffect(() => {
    const id = Number(Array.isArray(params.id) ? params.id[0] : params.id);
    if (isNaN(id)) return;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    setEpisodes([]);
    setEpisodesOffset(0);
    setEpisodesHasMore(false);
    api.getNovel(id, EPISODE_PAGE_SIZE, 0)
      .then((d) => {
        if (cancelled) return;
        setNovel(d.novel);
        setEpisodes(d.episodes);
        setEpisodesOffset(d.episodes.length);
        setEpisodesHasMore(d.episodes_has_more);
        setAuthor(d.author);
        setIsMine(d.is_mine);
        setIsFollowing(d.is_following);
        setLoading(false);
        if (d.novel.is_remote && d.episodes.length === 0) {
          retryTimer = setTimeout(() => {
            api.getNovel(id, EPISODE_PAGE_SIZE, 0)
              .then((nd) => {
                if (cancelled || nd.episodes.length === 0) return;
                setEpisodes(nd.episodes);
                setEpisodesOffset(nd.episodes.length);
                setEpisodesHasMore(nd.episodes_has_more);
              })
              .catch(() => {});
          }, 1500);
        }
      })
      .catch(() => { if (!cancelled) setLoading(false); });
    if (user) {
      fetch("/api/mutes/series", { credentials: "include" })
        .then((r) => r.json())
        .then((d: MutesResp) => setIsSeriesMuted(d.mutes?.some((m) => m.novel_id === id) || false))
        .catch(() => {});
    }
    const pinnedTimer = setTimeout(() => setIsSeriesPinned(user?.pinned_series?.includes(id) || false), 0);
    fetch(`/api/series/${id}/notices?pinned=1`, { credentials: "include" })
      .then((r) => r.json())
      .then((list) => setPinnedNotices(list as NoticeData[]))
      .catch(() => {});
    return () => {
      cancelled = true;
      clearTimeout(pinnedTimer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [params.id, user]);

  const loadMoreEpisodes = async () => {
    const id = Number(Array.isArray(params.id) ? params.id[0] : params.id);
    if (loadingMoreEpisodes || !episodesHasMore || isNaN(id)) return;
    setLoadingMoreEpisodes(true);
    try {
      const d = await api.getNovelEpisodes(id, EPISODE_PAGE_SIZE, episodesOffset);
      setEpisodes((prev) => [...prev, ...d.episodes]);
      setEpisodesOffset((prev) => prev + d.episodes.length);
      setEpisodesHasMore(d.has_more);
    } catch {} finally {
      setLoadingMoreEpisodes(false);
    }
  };

  const toggleFollow = async () => {
    if (!novel || !user) return;
    try {
      if (isFollowing) {
        await fetch(`/api/series/${novel.id}/unfollow`, { method: "POST", credentials: "include" });
        setIsFollowing(false);
      } else {
        await fetch(`/api/series/${novel.id}/follow`, { method: "POST", credentials: "include" });
        setIsFollowing(true);
      }
    } catch {}
  };

  if (loading) return <p className="empty-state">로딩 중...</p>;
  if (!novel) return <p className="empty-state">시리즈를 찾을 수 없습니다.</p>;

  const shareMenu = (
    <div className="series-more-wrap">
      <button className="action-btn" title="공유" onClick={(e) => { e.stopPropagation(); setShowShareMenu(!showShareMenu); }}><Icon name="share" /></button>
      {showShareMenu && (
        <div className="series-more-menu" onClick={(e) => e.stopPropagation()}>
          <button onClick={() => { setShowShareMenu(false); setShowSharePost(true); }}><Icon name="edit" /> 포스트 공유</button>
          <button onClick={() => { navigator.clipboard.writeText(window.location.origin + `/series/${novel.id}`); setShowShareMenu(false); }}><Icon name="link" /> 링크 복사</button>
        </div>
      )}
    </div>
  );

  const moreMenu = (
    <div className="series-more-wrap" onClick={() => setShowMoreMenu(!showMoreMenu)}>
      <button className="action-btn" title="더보기"><Icon name="menu" /></button>
      {showMoreMenu && (
        <div className="series-more-menu" onClick={(e) => e.stopPropagation()}>
          {novel.is_remote && <RemoteBadge url={novel.remote_url || novel.ap_id} onClick={() => setShowMoreMenu(false)} />}
          {novel.visibility !== "private" && <button onClick={() => { navigator.clipboard.writeText(window.location.origin + `/series/${novel.id}`); setShowMoreMenu(false); }}><Icon name="link" /> 링크 복사</button>}
          {user && !isMine && (
            <button onClick={async () => {
              if (isSeriesMuted) { await fetch(`/api/mutes/series/${novel.id}`, { method: "DELETE", credentials: "include" }); setIsSeriesMuted(false); }
              else { await fetch(`/api/mutes/series/${novel.id}`, { method: "POST", credentials: "include" }); setIsSeriesMuted(true); }
              setShowMoreMenu(false);
            }}><Icon name={isSeriesMuted ? "mute" : "bell"} /> {isSeriesMuted ? "뮤트 해제" : "시리즈 뮤트"}</button>
          )}
          {user && !isMine && (
            <button onClick={() => { setShowReport(true); setReportReason(""); setReportError(""); setReportDone(false); setSelectedRuleIds([]); fetch("/api/rules").then((r) => r.json()).then((d) => setReportRules(d)).catch(() => {}); setShowMoreMenu(false); }}><Icon name="flag" /> 신고</button>
          )}
          {isMine && (
            <>
              <button onClick={async () => {
                const wasPinned = isSeriesPinned;
                setIsSeriesPinned(!wasPinned);
                const res = await fetch(`/api/${wasPinned ? "unpin" : "pin"}/series/${novel.id}`, { method: "POST", credentials: "include" });
                if (!res.ok) { setIsSeriesPinned(wasPinned); const d = await res.json().catch(() => ({})); if (d.detail) alert(d.detail); }
                setShowMoreMenu(false);
              }}><Icon name={isSeriesPinned ? "pin_filled" : "pin"} /> 고정</button>
              <button onClick={() => { router.push(`/series/${novel.id}/edit`); setShowMoreMenu(false); }}><Icon name="edit" /> 시리즈 편집</button>
            </>
          )}
        </div>
      )}
    </div>
  );

  const newEpisodeButton = isMine
    ? <button className="btn btn-primary btn-small" onClick={() => router.push(`/series/${novel.id}/episodes/new`)}>새 에피소드</button>
    : null;

  const actionButtons = (
    <>
      {newEpisodeButton}
      {shareMenu}
      {moreMenu}
    </>
  );

  return (
    <>
      <div className="series-mobile-actions">
        {shareMenu}
        {moreMenu}
        {user && !isMine ? (
          <button onClick={toggleFollow} className={`btn btn-small ${isFollowing ? "btn-outline" : "btn-primary"}`}>
            {isFollowing ? "팔로잉" : "팔로우"}
          </button>
        ) : newEpisodeButton}
      </div>
      <div className="novel-header">
        <div className="series-header-row">
          <div className="cover-wrap-120">
            {novel.cover_image ? <CoverImg novel={novel} coverRevealed={coverRevealed} setCoverRevealed={setCoverRevealed} /> : (
              <div className="cover-fallback cover-fallback-xl" style={{ backgroundColor: hashColor(novel.title) }}>
                <Icon name="book" size={36} />
              </div>
            )}
          </div>
          <div className="series-header-info">
            <div className="series-header-btns" style={{ marginBottom: 12, display: "flex", justifyContent: "flex-end", gap: 6, flexWrap: "wrap" }}>
              {actionButtons}
            </div>
            <div className="series-header-top">
              <div>
                <h2>{novel.title}</h2>
                <p className="novel-author" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  by <Link href={`/@${author?.username}`}>{author?.display_name || author?.username}</Link>
                  {user && !isMine && (
                    <button onClick={toggleFollow} className={`btn btn-small series-follow-inline ${isFollowing ? "btn-outline" : "btn-primary"}`} style={{ marginLeft: 4 }}>
                      {isFollowing ? "팔로잉" : "팔로우"}
                    </button>
                  )}
                </p>
              </div>
            </div>
          </div>
        </div>
        {novel.description && <p className="novel-description">{novel.description}</p>}
        <div className="novel-status">
          <span className={`series-status-${novel.status}`}><Icon name={STATUS_ICONS[novel.status] || "edit"} /> {STATUS_LABELS[novel.status] || "연재중"}</span>
          <span><Icon name="book" /> 총 {novel.episode_count}화</span>
          <span className={`series-vis series-vis-${novel.visibility === "public" ? "public" : novel.visibility === "unlisted" ? "home" : "followers"}`}><Icon name={novel.visibility === "public" ? "globe" : novel.visibility === "unlisted" ? "home" : "lock"} /> {novel.visibility === "public" ? "전체공개" : novel.visibility === "unlisted" ? "공개" : "비공개"}</span>
          {isMine && (
            <span className="novel-status-stats">
              {typeof novel.total_views === 'number' && <span><Icon name="eye" /> 총 {novel.total_views}회 조회</span>}
              {typeof (novel as NovelWithFollowers).followers_count === 'number' && <span><Icon name="user" /> {(novel as NovelWithFollowers).followers_count}명 팔로우</span>}
            </span>
          )}
        </div>
        {novel.tags && <p className="novel-tags"><Icon name="tag" /> {novel.tags.split(/[ ,]+/).filter(Boolean).map((t, i) => <span key={i} className="tag-spacing">{t}</span>)}</p>}
      </div>

      {pinnedNotices.length > 0 && (
        <div className="pinned-notices">
          {pinnedNotices.map((n) => (
            <div key={n.id} className="pinned-notice-item" onClick={() => router.push(`/series/${novel.id}/notices/${n.id}`)}>
              <span className="pinned-notice-icon"><Icon name="pin_filled" /></span>
              <span className="pinned-notice-title">{n.title}</span>
              <span className="pinned-notice-date">{n.created_at ? new Date(n.created_at).toISOString().slice(0, 10) : ""}</span>
              {(can(user, PERMS.contentManage)) && (
                <button className="action-btn text-muted" onClick={async (ev) => {
                  ev.stopPropagation();
                  if (!confirm(`공지 "${n.title}"를 삭제하시겠습니까?`)) return;
                  try { await fetch(`/api/series/${novel.id}/notices/${n.id}/delete`, { method: "POST", credentials: "include" }); setPinnedNotices(pinnedNotices.filter(pn => pn.id !== n.id)); } catch {}
                }}><Icon name="trash" /></button>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="episode-list">
        <div className="episode-list-header">
          <h3 style={{ margin: 0, border: "none", padding: 0 }}>목차</h3>
          <a href={`/series/${novel.id}/notices`} className="btn btn-small btn-outline" style={{ fontSize: "0.75em" }}>공지사항</a>
        </div>
        <InfiniteScroll hasMore={episodesHasMore} loadingMore={loadingMoreEpisodes} loadMore={loadMoreEpisodes}>
        {episodes.length === 0 ? (
          <p className="empty-state">아직 에피소드가 없습니다.</p>
        ) : episodes.map((e) => (
          <div key={e.id} className={`episode-item${!e.is_published && !isMine ? " episode-item-private" : ""}`} onClick={() => router.push(`/series/${novel.id}/episodes/${e.id}`)}>
            <div className="episode-number">제 {e.episode_number}화</div>
            <div className="episode-info">
              <span className="episode-title" style={{ color: !e.is_published && !isMine ? "var(--text-dim)" : undefined }}>{e.title}{!e.is_published && !isMine ? " (비공개)" : ""}</span>
              <div className="episode-meta">
                {isMine && <span><Icon name={e.is_published ? "check" : "lock"} /> {e.is_published ? "공개" : "비공개"}</span>}
                {isMine && e.views !== undefined && <span><Icon name="eye" /> {e.views}</span>}
                <span>{e.created_at ? new Date(e.created_at).toISOString().slice(0, 10) : ""}</span>
              </div>
            </div>
            {(isMine || can(user, PERMS.contentManage)) && (
              <div className="episode-actions-row">
                {isMine && <button className="action-btn" onClick={(ev) => { ev.stopPropagation(); router.push(`/series/${novel.id}/episodes/${e.id}/edit`); }}>
                  <Icon name="edit" />
                </button>}
                {(isMine || can(user, PERMS.contentManage)) && <button className="action-btn text-muted" onClick={async (ev) => {
                  ev.stopPropagation();
                  if (!confirm("정말 삭제하시겠습니까?")) return;
                  try { await fetch(`/api/series/${novel.id}/episodes/${e.id}/delete`, { method: "POST", credentials: "include" }); window.location.reload(); } catch {}
                }}>
                  <Icon name="trash" />
                </button>}
              </div>
            )}
          </div>
        ))}
        </InfiniteScroll>
      </div>
      {showSharePost && <SharePostModal
        url={`/series/${novel.id}`}
        title={novel.title}
        authorName={author?.display_name || author?.username}
        description={novel.description}
        tags={novel.tags}
        onClose={() => setShowSharePost(false)}
      />}
      {showReport && (
        <div className="reply-modal-backdrop active" onClick={() => setShowReport(false)}>
          <div className="reply-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <button className="reply-modal-close" onClick={() => setShowReport(false)}>×</button>
            <h3>시리즈 신고</h3>
            {reportDone ? (
              <p style={{ color: "var(--text-secondary)", margin: "16px 0" }}>신고가 접수되었습니다. 검토 후 조치하겠습니다.</p>
            ) : (
              <>
                {reportRules.length > 0 && (
                  <div style={{ marginBottom: 8 }}>
                    {reportRules.map((rule) => (
                      <label key={rule.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "4px 0", cursor: "pointer", fontSize: "0.9em" }}>
                        <input type="checkbox" checked={selectedRuleIds.includes(rule.id)} onChange={(e) => {
                          setSelectedRuleIds((prev) => e.target.checked ? [...prev, rule.id] : prev.filter((id) => id !== rule.id));
                        }} />
                        {rule.title}
                      </label>
                    ))}
                  </div>
                )}
                <textarea
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="신고 사유를 입력해주세요 (최소 10자)"
                  style={{ width: "100%", minHeight: 80, resize: "vertical", marginBottom: 8 }}
                />
                {reportError && <p style={{ color: "var(--error)", fontSize: 14, marginBottom: 8 }}>{reportError}</p>}
                <button onClick={async () => {
                  if (reportReason.trim().length < 10) { setReportError("최소 10자 이상 입력해주세요."); return; }
                  setReportError("");
                  try { await api.report("novel", novel.id, reportReason.trim(), selectedRuleIds); setReportDone(true); }
                  catch (e) { setReportError(e instanceof Error ? (e.message || "신고 처리 중 오류가 발생했습니다.") : "신고 처리 중 오류가 발생했습니다."); }
                }} className="btn" style={{ width: "100%" }}>신고 제출</button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
