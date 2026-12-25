"use client";
import { useRouter } from "next/navigation";
import { useState, useEffect, useCallback, useMemo } from "react";
import { api, User, PostData, NovelData } from "@/lib/api";
import PostCard from "@/components/PostCard";
import { rewriteLinks } from "@/lib/postContent";
import InfiniteScroll from "@/components/InfiniteScroll";
import Icon from "@/components/Icon";
import { hashColor } from "@/lib/avatar";
import Link from "next/link";
import Avatar from "@/components/Avatar";
import MentionModal from "@/components/MentionModal";
import AddToListModal from "@/components/AddToListModal";
import ClickableCover from "@/components/ClickableCover";
import ConfirmModal from "@/components/ConfirmModal";
import { getCustomEmojis, renderCustomEmojis, CustomEmoji } from "@/lib/emojis";
import { sanitizeName, sanitizePost, sanitizeSummary } from "@/lib/sanitize";
import { useDeckPostShortcuts } from "@/components/deck/useDeckPostShortcuts";
import { FaSpa } from "react-icons/fa6";

interface ProfileResp {
  profile: User;
  posts: PostData[];
  novels: NovelData[];
  followers: { user: User }[];
  following: { user: User }[];
  followers_count: number;
  following_count: number;
  is_following: boolean;
  is_follow_pending: boolean;
  notify_on_post: boolean;
  has_pending_follower: boolean;
  is_follower: boolean;
  is_mine: boolean;
  show_boosts: boolean;
  is_blocked: boolean;
  am_i_blocked: boolean;
  is_muted: boolean;
  pinned_posts_data: PostData[];
  pinned_series_data: NovelData[];
  total_posts: number;
  has_more: boolean;
}

type ProfileUser = User & { custom_fields?: { name?: string; label?: string; value: string }[]; profile_hashtags?: string[] };

function formatJoinedDate(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Seoul",
  });
}

export default function ProfileView({
  username,
  selectedPostId = null,
  onOpenPost,
}: {
  username: string;
  selectedPostId?: number | null;
  onOpenPost?: (post: PostData) => void;
}) {
  const router = useRouter();
  const [showMention, setShowMention] = useState(false);
  const [showAddToList, setShowAddToList] = useState(false);
  const [showRemoveFollower, setShowRemoveFollower] = useState(false);
  const [showNote, setShowNote] = useState(false);
  const [emojiMap, setEmojiMap] = useState<CustomEmoji[]>([]);
  const [showMuteModal, setShowMuteModal] = useState(false);
  const [showBlockConfirm, setShowBlockConfirm] = useState(false);
  const [muteDuration, setMuteDuration] = useState(0);
  const [muteHideNotif, setMuteHideNotif] = useState(false);
  const [profileNote, setProfileNote] = useState("");
  const [noteLoaded, setNoteLoaded] = useState(false);
  const [profile, setProfile] = useState<User | null>(null);
  const [posts, setPosts] = useState<PostData[]>([]);
  const [novels, setNovels] = useState<NovelData[]>([]);
  const [followers, setFollowers] = useState<{ user: User }[]>([]);
  const [following, setFollowing] = useState<{ user: User }[]>([]);
  const [followersCount, setFollowersCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [isFollowing, setIsFollowing] = useState(false);
  const [isFollowPending, setIsFollowPending] = useState(false);
  const [notifyOnPost, setNotifyOnPost] = useState(false);
  const [showBoosts, setShowBoosts] = useState(true);
  const [hasPendingFollower, setHasPendingFollower] = useState(false);
  const [isFollower, setIsFollower] = useState(false);
  const [approvedFollower, setApprovedFollower] = useState<boolean | null>(null);
  const [isMine, setIsMine] = useState(false);
  const [pinnedPosts, setPinnedPosts] = useState<PostData[]>([]);
  const [pinnedSeries, setPinnedSeries] = useState<NovelData[]>([]);
  const [totalPosts, setTotalPosts] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [postOffset, setPostOffset] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [mediaPosts, setMediaPosts] = useState<PostData[]>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const [mediaHasMore, setMediaHasMore] = useState(false);
  const [mediaOffset, setMediaOffset] = useState(0);
  const [mediaLoadingMore, setMediaLoadingMore] = useState(false);
  const [followersHasMore, setFollowersHasMore] = useState(false);
  const [followingHasMore, setFollowingHasMore] = useState(false);
  const [followLoadingMore, setFollowLoadingMore] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [amBlocked, setAmBlocked] = useState(false);
  const [isMutedUser, setIsMutedUser] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("posts");

  const load = useCallback(async () => {
    try {
      const d = (await api.getProfile(username)) as ProfileResp;
      setProfile(d.profile); setPosts(d.posts); setNovels(d.novels);
      setFollowers(d.followers); setFollowing(d.following);
      setFollowersCount(d.followers_count); setFollowingCount(d.following_count);
      setFollowersHasMore(d.followers_count > d.followers.length);
      setFollowingHasMore(d.following_count > d.following.length);
      setIsFollowing(d.is_following); setIsFollowPending(d.is_follow_pending); setHasPendingFollower(d.has_pending_follower); setIsMine(d.is_mine);
      setIsBlocked(!!d.is_blocked); setAmBlocked(!!d.am_i_blocked); setIsMutedUser(!!d.is_muted);
      setPinnedPosts(d.pinned_posts_data || []); setPinnedSeries(d.pinned_series_data || []);
    } catch {}
    setLoading(false);
  }, [username]);

  const loadProfile = useCallback(async (noCache = false) => {
    if (!noCache) setLoading(true);
    try {
      const url = `/api/users/${username}?limit=10${noCache ? `&t=${Date.now()}` : ""}`;
      const res = await fetch(url, { credentials: "include" });
      const d: ProfileResp = await res.json();
      setProfile(d.profile); setPosts(d.posts); setNovels(d.novels);
      setFollowers(d.followers); setFollowing(d.following);
      setFollowersCount(d.followers_count); setFollowingCount(d.following_count);
      setFollowersHasMore(d.followers_count > d.followers.length);
      setFollowingHasMore(d.following_count > d.following.length);
      setIsFollowing(d.is_following); setIsFollowPending(d.is_follow_pending); setNotifyOnPost(d.notify_on_post); setHasPendingFollower(d.has_pending_follower); setIsFollower(d.is_follower); setApprovedFollower(null); setIsMine(d.is_mine);
      setShowBoosts(d.show_boosts !== false);
      setIsBlocked(!!d.is_blocked); setAmBlocked(!!d.am_i_blocked); setIsMutedUser(!!d.is_muted);
      setPinnedPosts(d.pinned_posts_data || []); setPinnedSeries(d.pinned_series_data || []);
      setTotalPosts(d.total_posts || 0);
      if (!noCache) { setHasMore(d.has_more || false); setPostOffset(10); }
    } catch (e) {}
    setLoading(false);
  }, [username]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/users/${username}?offset=${postOffset}&limit=5`, { credentials: "include" });
      const d: ProfileResp = await res.json();
      setPosts((prev) => { const ids = new Set(prev.map((p) => p.id)); return [...prev, ...((d.posts || []).filter((p: PostData) => !ids.has(p.id)))]; });
      setHasMore(d.has_more || false);
      setPostOffset(prev => prev + 5);
    } catch (e) {}
    setLoadingMore(false);
  }, [username, postOffset, hasMore, loadingMore]);

  const loadMedia = useCallback(async () => {
    if (mediaLoaded) return;
    setMediaLoading(true);
    try {
      const res = await fetch(`/api/users/${username}/media?limit=12&offset=0`, { credentials: "include" });
      const d: ProfileResp = await res.json();
      setMediaPosts(d.posts || []);
      setMediaHasMore(d.has_more || false);
      setMediaOffset(12);
      setMediaLoaded(true);
    } catch {}
    setMediaLoading(false);
  }, [username, mediaLoaded]);

  const loadMoreMedia = useCallback(async () => {
    if (mediaLoadingMore || !mediaHasMore) return;
    setMediaLoadingMore(true);
    try {
      const res = await fetch(`/api/users/${username}/media?limit=6&offset=${mediaOffset}`, { credentials: "include" });
      const d: ProfileResp = await res.json();
      setMediaPosts((prev) => [...prev, ...(d.posts || [])]);
      setMediaHasMore(d.has_more || false);
      setMediaOffset((prev) => prev + 6);
    } catch {}
    setMediaLoadingMore(false);
  }, [username, mediaOffset, mediaHasMore, mediaLoadingMore]);

  const loadMoreFollows = useCallback(async () => {
    if (followLoadingMore) return;
    if (tab === "followers" && !followersHasMore) return;
    if (tab === "following" && !followingHasMore) return;
    setFollowLoadingMore(true);
    try {
      if (tab === "followers") {
        const d = await api.getFollowers(username, 20, followers.length);
        setFollowers((prev) => [...prev, ...(d?.users || []).map((u) => ({ user: u }))]);
        setFollowersHasMore(!!d?.has_more);
      } else if (tab === "following") {
        const d = await api.getFollowing(username, 20, following.length);
        setFollowing((prev) => [...prev, ...(d?.users || []).map((u) => ({ user: u }))]);
        setFollowingHasMore(!!d?.has_more);
      }
    } catch (e) {}
    setFollowLoadingMore(false);
  }, [username, tab, followers.length, following.length, followersHasMore, followingHasMore, followLoadingMore]);

  useEffect(() => {
    if (tab !== "media" || mediaLoaded || mediaLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/users/${username}/media?limit=12&offset=0`, { credentials: "include" });
        if (res.ok) {
          const d: ProfileResp = await res.json();
          if (!cancelled) {
            setMediaPosts(d.posts || []);
            setMediaHasMore(d.has_more || false);
            setMediaOffset(12);
            setMediaLoaded(true);
          }
        }
      } catch {}
      if (!cancelled) setMediaLoading(false);
    })();
    return () => { cancelled = true; };
  }, [tab, mediaLoaded, mediaLoading, username]);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      setLoading(true);
      try {
        const url = `/api/users/${username}?limit=10`;
        const res = await fetch(url, { credentials: "include" });
        if (res.ok) {
          const d: ProfileResp = await res.json();
          if (!cancelled) {
            setProfile(d.profile); setPosts(d.posts); setNovels(d.novels);
            setFollowers(d.followers); setFollowing(d.following);
            setFollowersCount(d.followers_count); setFollowingCount(d.following_count);
            setFollowersHasMore(d.followers_count > d.followers.length);
            setFollowingHasMore(d.following_count > d.following.length);
            setIsFollowing(d.is_following); setIsFollowPending(d.is_follow_pending); setNotifyOnPost(d.notify_on_post); setHasPendingFollower(d.has_pending_follower); setIsFollower(d.is_follower); setApprovedFollower(null); setIsMine(d.is_mine);
            setShowBoosts(d.show_boosts !== false);
            setIsBlocked(!!d.is_blocked); setAmBlocked(!!d.am_i_blocked); setIsMutedUser(!!d.is_muted);
            setPinnedPosts(d.pinned_posts_data || []); setPinnedSeries(d.pinned_series_data || []);
            setTotalPosts(d.total_posts || 0);
            setHasMore(d.has_more || false); setPostOffset(10);
            if (d.profile?.is_remote && (d.novels || []).length === 0) {
              retryTimer = setTimeout(async () => {
                try {
                  const retry = await fetch(`/api/users/${username}?limit=10&t=${Date.now()}`, { credentials: "include" });
                  if (!retry.ok || cancelled) return;
                  const rd: ProfileResp = await retry.json();
                  if ((rd.novels || []).length > 0) {
                    setNovels(rd.novels);
                    setPinnedSeries(rd.pinned_series_data || []);
                  }
                } catch {}
              }, 1500);
            }
          }
        }
      } catch {}
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; if (retryTimer) clearTimeout(retryTimer); };
  }, [username, router]);
  useEffect(() => { getCustomEmojis().then(setEmojiMap); }, []);

  useEffect(() => {
    if (!loading && profile && !isMine) {
      fetch(`/api/profile-notes/${profile.username}`, { credentials: "include" })
        .then(r => r.json()).then(d => { setProfileNote(d.content || ""); setNoteLoaded(true); })
        .catch(() => setNoteLoaded(true));
    }
  }, [loading, profile, isMine]);

  useEffect(() => {
    const handlePinChange = () => loadProfile(true);
    window.addEventListener("pinchange", handlePinChange);
    return () => window.removeEventListener("pinchange", handlePinChange);
  }, [loadProfile]);

  const allProfilePosts = useMemo(() => {
    const map = new Map<number, PostData>();
    for (const p of [...pinnedPosts, ...posts, ...mediaPosts]) map.set(p.id, p);
    return Array.from(map.values());
  }, [pinnedPosts, posts, mediaPosts]);

  const visiblePostIds = useMemo(() => {
    if (tab === "posts") {
      return new Set([...pinnedPosts, ...posts].map((p) => p.id));
    }
    if (tab === "media") {
      return new Set(mediaPosts.map((p) => p.id));
    }
    return new Set<number>();
  }, [tab, pinnedPosts, posts, mediaPosts]);

  const effectiveSelectedPostId =
    selectedPostId != null && visiblePostIds.has(selectedPostId)
      ? selectedPostId
      : null;

  const updateProfilePost = useCallback(
    (id: number, updater: (post: PostData) => PostData) => {
      setPosts((prev) => prev.map((p) => (p.id === id ? updater(p) : p)));
      setPinnedPosts((prev) => prev.map((p) => (p.id === id ? updater(p) : p)));
      setMediaPosts((prev) => prev.map((p) => (p.id === id ? updater(p) : p)));
    },
    [],
  );

  useDeckPostShortcuts({
    selectedPostId: effectiveSelectedPostId,
    getPost: (id) => allProfilePosts.find((p) => p.id === id),
    updatePost: updateProfilePost,
    onOpen: onOpenPost,
  });

  if (loading) return <div className="empty-state">로딩 중...</div>;
  if (!profile) return <div className="empty-state">사용자를 찾을 수 없습니다.</div>;

  const toggleFollow = async () => {
    try {
      if (isFollowing) { await api.unfollow(username); setIsFollowing(false); setFollowersCount(followersCount - 1); }
      else if (isFollowPending) { await api.unfollow(username); setIsFollowPending(false); }
      else { await api.follow(username); if (profile?.is_locked) setIsFollowPending(true); else { setIsFollowing(true); setFollowersCount(followersCount + 1); } }
      window.dispatchEvent(new Event("followchange"));
    } catch {}
  };

  return (
    <>
      {profile.header && <div className="profile-header-banner"><img src={profile.header} alt="" /></div>}
      <div className="profile-header">
        <div className="profile-info">
          <div className={`profile-avatar-col${(!profile.is_suspended && (isFollowing || hasPendingFollower || !isMine)) ? " profile-avatar-col-below-actions" : ""}`}>
            <Avatar user={profile} className="profile-avatar" />
            {!isMine && !amBlocked && !profile.is_suspended && (
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <button onClick={toggleFollow} className={`btn btn-small btn-follow ${isFollowing ? "btn-outline" : isFollowPending ? "btn-outline" : "btn-primary"} btn-follow-fixed`}>
                  {isFollowing ? "언팔로우" : isFollowPending ? "요청됨" : "팔로우"}
                </button>
              </div>
            )}
            {!profile.is_suspended && (isFollower || approvedFollower === true) && (
              <span
                onClick={() => setShowRemoveFollower(true)}
                className="profile-follower-status"
                title="팔로워 삭제"
              >
                <Icon name="user_solid" size={14} /> {isFollowing || approvedFollower === true ? "맞팔로우" : "내 팔로워"}
              </span>
            )}
          </div>
          <div className="profile-info-relative">
            {!profile.is_suspended && (
              <div className="profile-corner-actions">
                {isFollowing && (
                  <button
                    onClick={async () => {
                      try {
                        const res = await api.toggleNotify(username);
                        setNotifyOnPost(res.notify_on_post);
                      } catch {}
                    }}
                    className="action-btn"
                    title={notifyOnPost ? "새 글 알림 끄기" : "새 글 알림 받기"}
                  >
                    <Icon name={notifyOnPost ? "bell_solid" : "bell"} size={14} />
                  </button>
                )}
                {isFollowing && (
                  <button
                    onClick={async () => {
                      try {
                        const res = await api.toggleBoosts(username);
                        setShowBoosts(res.show_boosts);
                      } catch {}
                    }}
                    className={`action-btn ${!showBoosts ? "boost-hidden" : ""}`}
                    title={showBoosts ? "부스트 숨기기" : "부스트 숨기기 해제"}
                  >
                    <Icon name="refresh" size={14} />
                  </button>
                )}
                {hasPendingFollower && (
                  <>
                    <button onClick={async () => { await fetch(`/api/users/${encodeURIComponent(profile.username)}/approve-follow`, { method: "POST", credentials: "include" }); setHasPendingFollower(false); setApprovedFollower(true); }} className="btn btn-primary btn-small btn-follow">팔로우 수락</button>
                    <button onClick={async () => { await fetch(`/api/users/${encodeURIComponent(profile.username)}/reject-follow`, { method: "POST", credentials: "include" }); setHasPendingFollower(false); setApprovedFollower(false); }} className="btn btn-small btn-follow text-muted">거절</button>
                  </>
                )}
                {!isMine && (
                  <button
                    className="action-btn"
                    title="리스트에 추가"
                    aria-label="리스트에 추가"
                    onClick={(e) => { e.preventDefault(); setShowAddToList(true); }}
                  >
                    <Icon name="list" size={14} />
                  </button>
                )}
                {!isMine && (
                  <div className="profile-corner-mute-block" style={{ display: "flex", gap: 4 }}>
                    {isMutedUser ? (
                      <button className="action-btn btn-action-sm" style={{ color: "var(--danger)", fontSize: "0.75em" }}
                        onClick={async (e) => {
                          e.preventDefault();
                          await fetch(`/api/mutes/users/${profile.id}`, { method: "DELETE", credentials: "include" });
                          setIsMutedUser(false);
                        }}>
                        <Icon name="mute" size={13} /> 뮤트됨
                      </button>
                    ) : (
                      <button className="action-btn btn-action-sm" style={{ fontSize: "0.75em" }}
                        onClick={(e) => { e.preventDefault(); setMuteDuration(0); setMuteHideNotif(false); setShowMuteModal(true); }}>
                        <Icon name="mute" size={13} /> 뮤트
                      </button>
                    )}
                    {isBlocked ? (
                      <button className="action-btn btn-action-sm" style={{ color: "var(--danger)", fontSize: "0.75em" }}
                        onClick={async (e) => {
                          e.preventDefault();
                          await fetch(`/api/blocks/users/${profile.id}`, { method: "DELETE", credentials: "include" });
                          setIsBlocked(false);
                        }}>
                        <Icon name="block" size={13} /> 블락됨
                      </button>
                    ) : (
                      <button className="action-btn btn-action-sm" style={{ fontSize: "0.75em" }}
                        onClick={(e) => { e.preventDefault(); setShowBlockConfirm(true); }}>
                        <Icon name="block" size={13} /> 블락
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            <h2 style={profile.is_suspended ? { color: "var(--text-muted)" } : undefined}><span dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojis(profile.display_name, emojiMap, 14)) }} /> {profile.is_locked && <Icon name="lock_filled" style={{ fontSize: "0.7em", verticalAlign: "middle", color: "var(--text-muted)" }} />} {(profile.role === "admin" || profile.role === "moderator" || profile.role === "owner") && (isMine || profile.show_badge) && <Icon name="role_badge" style={{ color: profile.role === "owner" ? "var(--accent)" : profile.role === "admin" ? "#27ae60" : "#cc8800", fontSize: "0.75em", verticalAlign: "middle", marginLeft: 3 }} title={profile.role === "owner" ? "오너" : profile.role === "admin" ? "관리자" : "조율자"} />}{profile.is_deceased && <span className="deceased-badge"><FaSpa size={11} color="#e8a0bf" style={{ verticalAlign: "middle", marginRight: 1 }} /> 당신을 만나고 싶습니다</span>}{profile.is_suspended && isMine && <span className="suspended-badge">정지됨</span>}</h2>
            <p className="profile-username" style={profile.is_suspended ? { color: "var(--text-muted)" } : undefined}>@{profile.display_handle || profile.username}</p>
            {!profile.is_suspended && profile.summary && (
              <p key={emojiMap.length} className="profile-summary" dangerouslySetInnerHTML={{
                __html: sanitizeSummary(rewriteLinks(renderCustomEmojis(
                  profile.summary.replace(/\n/g, '<br>'),
                  emojiMap
                )))
              }} />
            )}
            {!profile.is_suspended && ((profile as ProfileUser).custom_fields?.length ?? 0) > 0 && (
              <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
                {(profile as ProfileUser).custom_fields!.map((f: { name?: string; label?: string; value: string }, i: number) => (
                    <div key={i} style={{ fontSize: "0.85em", color: "var(--text-secondary)" }}>
                    <span className="custom-field-name" style={{ fontWeight: 600, marginRight: 4 }} dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojis(f.name || f.label || "", emojiMap)) }} />
                    {f.value.startsWith("http") ? <a href={f.value} target="_blank" rel="noopener" className="custom-field-url" style={{ color: "var(--accent)" }}>{f.value}</a> : <span dangerouslySetInnerHTML={{ __html: sanitizePost(rewriteLinks(renderCustomEmojis(f.value, emojiMap))) }} />}
                  </div>
                ))}
              </div>
            )}
            {!profile.is_suspended && ((profile as ProfileUser).profile_hashtags?.length ?? 0) > 0 && (
              <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 4 }}>
                {(profile as ProfileUser).profile_hashtags!.map((tag: string, i: number) => (
                  <Link key={i} href={`/tags/${encodeURIComponent(tag)}?author=${encodeURIComponent(profile.username)}`} style={{ display: "inline-flex", padding: "2px 8px", background: "var(--bg-tertiary)", border: "1px solid var(--border)", borderRadius: 10, fontSize: "0.82em", color: "var(--accent)", textDecoration: "none" }}>
                    #{tag}
                  </Link>
                ))}
              </div>
            )}
            {!profile.is_suspended && (
            <div className="profile-bottom-actions">
              {profile.created_at && (
                <span className="profile-joined">
                  가입일: <time dateTime={profile.created_at}>{formatJoinedDate(profile.created_at)}</time>
                </span>
              )}
              {!isMine && profileNote && !showNote && (
                <span className="profile-note-text">{profileNote}</span>
              )}
              <div className="profile-action-btns">
                {isMine ? (
                  <button onClick={() => router.push("/users/profile/edit")} className="action-btn btn-action-sm">
                    <Icon name="edit" /> 편집
                  </button>
                ) : !amBlocked && !profile.is_suspended ? (
                  <>
                    <button className="action-btn btn-action-sm" onClick={() => setShowMention(true)}>
                      <Icon name="mention" /> 멘션
                    </button>
                    <button className="action-btn btn-action-sm" onClick={() => router.push(`/direct/${profile.id}`)}>
                      <Icon name="mail" /> DM
                    </button>
                    <button className="action-btn btn-action-sm" onClick={() => setShowNote(!showNote)}>
                      <Icon name="edit" /> 메모
                    </button>
                  </>
                ) : null}
              </div>
            </div>
            )}
          </div>
        </div>
      </div>
      {!profile.is_suspended && !isMine && noteLoaded && showNote && (
        <div className="profile-note-card">
          <textarea value={profileNote} onChange={e => setProfileNote(e.target.value)} rows={2} className="cw-input profile-note-textarea" placeholder="이 사용자에 대한 메모..." />
          <div className="profile-note-actions">
            <button onClick={async () => {
              const form = new FormData(); form.append("content", profileNote);
              await fetch(`/api/profile-notes/${profile.username}`, { method: "POST", credentials: "include", body: form });
            }} className="btn btn-primary btn-small text-xs">메모 저장</button>
          </div>
        </div>
      )}
      {showMention && <MentionModal username={profile.username} onClose={() => setShowMention(false)} onDone={() => setShowMention(false)} />}
      {showAddToList && <AddToListModal user={profile} onClose={() => setShowAddToList(false)} />}
      {showRemoveFollower && (
        <ConfirmModal
          message="팔로워를 삭제하시겠습니까?"
          onConfirm={async () => {
            await fetch(`/api/users/${profile.username}/remove-follower`, { method: "POST", credentials: "include" });
            setIsFollower(false); setApprovedFollower(null); setShowRemoveFollower(false);
          }}
          onCancel={() => setShowRemoveFollower(false)}
        />
      )}
      {showBlockConfirm && (
        <ConfirmModal
          message={`@${profile.username} 님을 블락하시겠습니까? 블락하면 서로를 볼 수 없습니다.`}
          onConfirm={async () => {
            await fetch(`/api/blocks/users/${profile.id}`, { method: "POST", credentials: "include" });
            setProfile(profile ? ({ ...profile, is_blocked: true } as User) : profile);
            setShowBlockConfirm(false);
          }}
          onCancel={() => setShowBlockConfirm(false)}
        />
      )}
      {showMuteModal && (
        <div className="reply-modal-backdrop active" onClick={() => setShowMuteModal(false)}>
          <div className="reply-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 360 }}>
            <button className="reply-modal-close" onClick={() => setShowMuteModal(false)}>×</button>
            <h3>@{profile.username} 님 뮤트</h3>
            <div className="form-group" style={{ marginTop: 12 }}>
              <label>뮤트 기간</label>
              <select value={muteDuration} onChange={(e) => setMuteDuration(Number(e.target.value))} className="cw-input">
                <option value={0}>영구</option>
                <option value={86400}>1일</option>
                <option value={259200}>3일</option>
                <option value={604800}>1주일</option>
                <option value={2592000}>1개월</option>
                <option value={7776000}>3개월</option>
              </select>
            </div>
            <div className="form-group">
              <label className="text-sm flex-center" style={{ gap: 6, cursor: "pointer", justifyContent: "flex-start" }}>
                <input type="checkbox" checked={muteHideNotif} onChange={(e) => setMuteHideNotif(e.target.checked)} />
                알림창에서도 숨기기
              </label>
            </div>
            <div className="form-actions">
              <button onClick={async () => {
                const form = new FormData();
                form.append("duration", String(muteDuration));
                form.append("hide_notifications", muteHideNotif ? "true" : "false");
                await fetch(`/api/mutes/users/${profile.id}`, { method: "POST", credentials: "include", body: form });
                setProfile(profile ? ({ ...profile, is_muted: true } as User) : profile);
                setShowMuteModal(false);
              }} className="btn btn-primary">뮤트</button>
              <button onClick={() => setShowMuteModal(false)} className="btn btn-outline">취소</button>
            </div>
          </div>
        </div>
      )}
      {profile.is_suspended ? (
        <>
          <div className="profile-stats">
            <span className="profile-stat disabled"><strong>0</strong> 게시글</span>
            <span className="profile-stat disabled"><strong>0</strong> 시리즈</span>
            <span className="profile-stat disabled"><strong>0</strong> 팔로잉</span>
            <span className="profile-stat disabled"><strong>0</strong> 팔로워</span>
          </div>
          <div className="empty-state">정지된 계정입니다.</div>
        </>
      ) : amBlocked || isBlocked ? (
        <>
          <div className="profile-stats">
            <span className="profile-stat disabled"><strong>0</strong> 게시글</span>
            <span className="profile-stat disabled"><strong>0</strong> 시리즈</span>
            <span className="profile-stat disabled"><strong>0</strong> 팔로잉</span>
            <span className="profile-stat disabled"><strong>0</strong> 팔로워</span>
          </div>
          <div className="empty-state">{isBlocked ? "차단한 유저입니다" : `${profile.display_name}님이 당신을 차단했습니다`}</div>
        </>
      ) : (
      <>
      {profile?.moved_to && !isMine && (() => {
        const match = (profile as ProfileUser).moved_to?.match(/https?:\/\/([^/]+)\/(?:@|users\/)([^/]+)/);
        const newDomain = match ? match[1] : "";
        const newUser = match ? match[2] : "";
        const newFull = newUser && newDomain ? `@${newUser}@${newDomain}` : (profile as ProfileUser).moved_to;
        const oldFull = `@${profile?.display_handle || profile?.username}@${window.location.host}`;
        return (
          <div style={{ padding: "12px 16px", marginBottom: 12, background: "var(--bg-tertiary)", borderRadius: 8, border: "1px solid var(--border)", fontSize: 14, lineHeight: 1.5 }}>
            {isFollowing ? <><strong>{oldFull}</strong> 님이 <strong>{newFull}</strong>(으)로 계정을 이전했습니다.<br />팔로우하고 있던 계정입니다.</> : <><strong>{oldFull}</strong> 님은 <strong>{newFull}</strong>(으)로 이전된 계정입니다.</>}
          </div>
        );
      })()}
      <div className="profile-stats">
        <span className={`profile-stat ${tab === "posts" ? "active" : ""}`} onClick={() => setTab("posts")}><strong>{totalPosts || posts.length}</strong> 게시글</span>
        <span className={`profile-stat ${tab === "novels" ? "active" : ""}`} onClick={() => setTab("novels")}><strong>{novels.length}</strong> 시리즈</span>
        <span className={`profile-stat ${tab === "media" ? "active" : ""}`} onClick={() => { setTab("media"); if (!mediaLoaded && !mediaLoading) loadMedia(); }}>미디어</span>
        <span className={`profile-stat ${tab === "following" ? "active" : ""}`} onClick={() => setTab("following")}><strong>{followingCount}</strong> 팔로잉</span>
        <span className={`profile-stat ${tab === "followers" ? "active" : ""}`} onClick={() => setTab("followers")}><strong>{followersCount}</strong> 팔로워</span>
      </div>

      <div className="profile-tab-posts" style={{ display: tab === "posts" ? "block" : "none" }}>
        {pinnedPosts.map((p: PostData) => <div key={`pin-${p.id}`} className="post-card-pinned"><PostCard post={p} onUpdate={load} selected={p.id === effectiveSelectedPostId} /></div>)}
        {(() => {
          const pinnedIds = new Set(pinnedPosts.map((p: PostData) => p.id));
          const rest = posts.filter((p) => !pinnedIds.has(p.id));
          if (rest.length === 0 && pinnedPosts.length === 0) return <p className="empty-state">게시글이 없습니다.</p>;
          return <InfiniteScroll hasMore={hasMore && tab === "posts"} loadingMore={loadingMore} loadMore={loadMore}>{rest.map((p) => <PostCard key={p.id} post={p} onUpdate={load} selected={p.id === effectiveSelectedPostId} />)}</InfiniteScroll>;
        })()}
      </div>

      <div className="profile-tab-posts" style={{ display: tab === "media" ? "block" : "none" }}>
        {mediaLoading ? <p className="empty-state">로딩 중...</p> : mediaPosts.length === 0 ? <p className="empty-state">미디어가 포함된 게시글이 없습니다.</p> : (
          <InfiniteScroll hasMore={mediaHasMore && tab === "media"} loadingMore={mediaLoadingMore} loadMore={loadMoreMedia}>
            {mediaPosts.map((p: PostData) => <PostCard key={p.id} post={p} onUpdate={load} selected={p.id === effectiveSelectedPostId} />)}
          </InfiniteScroll>
        )}
      </div>

      <div className="profile-novel-list profile-tab-novels" style={{ display: tab === "novels" ? "flex" : "none" }}>
        {pinnedSeries.map((n: NovelData) => (
          <div key={`pin-${n.id}`} className="profile-novel series-card-pinned" style={{ display: "flex", gap: 14, alignItems: "center", cursor: "pointer" }} onClick={() => router.push(n.number && n.author?.username ? `/series/@${n.author.username}/${n.number}` : `/series/${n.id}`)}>
            <div className="cover-wrap-56">
              {n.cover_image ? <ClickableCover src={n.cover_image} isSensitive={n.is_sensitive} className="cover-img" /> : <div className="cover-fallback cover-fallback-sm" style={{ backgroundColor: hashColor(n.title) }}><Icon name="book" size={16} /></div>}
            </div>
            <div className="novel-card-body-content" style={{ flex: 1 }}>
              <strong className="profile-novel-title">{n.title}</strong>
              <span className="profile-novel-meta">{n.episode_count}화 · {({ ongoing: "연재중", hiatus: "휴재", discontinued: "연재중단", completed: "완결" } as Record<string,string>)[n.status] || "연재중"}</span>
              <p className="profile-novel-desc">{n.description || "설명 없음"}</p>
              {n.tags && <p className="novel-tags"><Icon name="tag" />{n.tags.split(/[ ,]+/).filter(Boolean).map((t: string, i: number) => <span key={i} className="tag-spacing">{t}</span>)}</p>}
            </div>
            {isMine && (
              <button className="action-btn" onClick={async (e) => { e.stopPropagation();
                setPinnedSeries(pinnedSeries.filter((ps: NovelData) => ps.id !== n.id));
                const res = await fetch(`/api/unpin/series/${n.id}`, { method: "POST", credentials: "include" });
                if (!res.ok) { setPinnedSeries([...pinnedSeries, n]); const d = await res.json().catch(() => ({})); if (d.detail) alert(d.detail); }
                else window.dispatchEvent(new Event("pinchange"));
              }} title="고정 해제" style={{ color: "var(--danger)" }}><Icon name="pin_filled" /></button>
            )}
          </div>
        ))}
        {novels.length === 0 && pinnedSeries.length === 0 ? <p className="empty-state">시리즈가 없습니다.</p> : novels.filter((n) => !pinnedSeries.some((ps: NovelData) => ps.id === n.id)).map((n) => (
          <div key={n.id} className="profile-novel" style={{ display: "flex", gap: 14, alignItems: "center", cursor: "pointer" }} onClick={() => router.push(n.number && n.author?.username ? `/series/@${n.author.username}/${n.number}` : `/series/${n.id}`)}>
            <div className="cover-wrap-56">
              {n.cover_image ? (
                <ClickableCover src={n.cover_image} isSensitive={n.is_sensitive} className="cover-img" />
              ) : (
                <div className="cover-fallback cover-fallback-sm" style={{ backgroundColor: hashColor(n.title) }}>
                  <Icon name="book" size={16} />
                </div>
              )}
            </div>
            <div className="novel-card-body-content" style={{ flex: 1 }}>
              <strong className="profile-novel-title">{n.title}</strong>
              <span className="profile-novel-meta">{n.episode_count}화 · {({ ongoing: "연재중", hiatus: "휴재", discontinued: "연재중단", completed: "완결" } as Record<string,string>)[n.status] || "연재중"}</span>
              <p className="profile-novel-desc">{n.description || "설명 없음"}</p>
              {n.tags && <p className="novel-tags"><Icon name="tag" />{n.tags.split(/[ ,]+/).filter(Boolean).map((t: string, i: number) => <span key={i} className="tag-spacing">{t}</span>)}</p>}
            </div>
            {isMine && (
              <button className="action-btn" onClick={async (e) => { e.stopPropagation();
                const nowPinned = pinnedSeries.some((ps: NovelData) => ps.id === n.id);
                if (nowPinned) { setPinnedSeries(pinnedSeries.filter((ps: NovelData) => ps.id !== n.id)); }
                else { setPinnedSeries([...pinnedSeries, n]); }
                const res = await fetch(`/api/${nowPinned ? "unpin" : "pin"}/series/${n.id}`, { method: "POST", credentials: "include" });
                if (!res.ok) { if (nowPinned) setPinnedSeries([...pinnedSeries, n]); else setPinnedSeries(pinnedSeries.filter((ps: NovelData) => ps.id !== n.id)); const d = await res.json().catch(() => ({})); if (d.detail) alert(d.detail); }
                else window.dispatchEvent(new Event("pinchange"));
              }} title={(pinnedSeries.some((ps: NovelData) => ps.id === n.id) ? "고정 해제" : "고정")} style={{ color: pinnedSeries.some((ps: NovelData) => ps.id === n.id) ? "var(--danger)" : undefined }}><Icon name={pinnedSeries.some((ps: NovelData) => ps.id === n.id) ? "pin_filled" : "pin"} /></button>
            )}
          </div>
        ))}
      </div>

      <div className="profile-tab-content" style={{ display: tab === "following" ? "block" : "none" }}>
        <InfiniteScroll hasMore={followingHasMore && tab === "following"} loadingMore={followLoadingMore} loadMore={loadMoreFollows}>
          {following.length === 0 ? <p className="empty-state">팔로잉이 없습니다.</p> : following.map((f) => (
            <Link key={f.user.id} href={`/@${f.user.username}`} className="post-card tab-content-link">
              <div className="profile-user-row">
                <Avatar user={f.user} className="sidebar-avatar" />
                <div>
                  <strong className="follower-name" dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojis(f.user.display_name, emojiMap, 14)) }} />
                  <br /><span className="text-muted">@{f.user.username}</span>
                </div>
              </div>
            </Link>
          ))}
        </InfiniteScroll>
      </div>

      <div className="profile-tab-content" style={{ display: tab === "followers" ? "block" : "none" }}>
        <InfiniteScroll hasMore={followersHasMore && tab === "followers"} loadingMore={followLoadingMore} loadMore={loadMoreFollows}>
          {followers.length === 0 ? <p className="empty-state">팔로워가 없습니다.</p> : followers.map((f) => (
            <Link key={f.user.id} href={`/@${f.user.username}`} className="post-card tab-content-link">
              <div className="profile-user-row">
                <Avatar user={f.user} className="sidebar-avatar" />
                <div>
                  <strong className="follower-name" dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojis(f.user.display_name, emojiMap, 14)) }} />
                  <br /><span className="text-muted">@{f.user.username}</span>
                </div>
              </div>
            </Link>
          ))}
        </InfiniteScroll>
      </div>
      </>)}
    </>
  );
}
