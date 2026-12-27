"use client";
import { PostData, User, api } from "@/lib/api";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { getEmojiUrlMaps, renderCustomEmojisWithOverrides, useEmojiList } from "@/lib/emojis";
import { sanitizePost, sanitizeName } from "@/lib/sanitize";
import { installCodeCopyButtons } from "@/lib/codeCopy";
import { getQuote } from "@/lib/quote-cache";
import { useAuth } from "@/lib/auth";
import { useReactions } from "@/lib/useReactions";
import { buildPostContentHtml } from "@/lib/postContent";
import Avatar from "./Avatar";
import Icon from "./Icon";
import PostHeader, { PostEditHistoryModal } from "./PostHeader";
import PostTime from "./PostTime";
import ReplyContextBox from "./ReplyContextBox";
import MediaGallery from "./MediaGallery";
import LinkPreviewCard from "./LinkPreviewCard";
import PollBox from "./PollBox";
import QuotedCard, { QuotedSeries, QuotedEpisode } from "./QuotedCard";
import ReactionsRow from "./ReactionsRow";
import PostActions from "./PostActions";
import { useRewrite } from "./RewriteProvider";
import dynamic from "next/dynamic";

const MediaViewer = dynamic(() => import("./MediaViewer"), { ssr: false });
const EditModal = dynamic(() => import("./EditModal"), { ssr: false });
const ReplyModal = dynamic(() => import("./ReplyModal"), { ssr: false });
const ReportModal = dynamic(() => import("./ReportModal"), { ssr: false });
const RewriteModal = dynamic(() => import("./RewriteModal"), { ssr: false });

const EMPTY_REACTION_EMOJIS: Record<string, string> = {};

const PostCard = React.memo(function PostCard({ post, onUpdate, onDelete, onReply, current, hideContext, selected, readonly, mentionBy, remoteOriginalNewTab, detail }: { post: PostData; onUpdate?: (post: PostData, updated?: PostData) => void; onDelete?: (post: PostData) => void; onReply?: (newPost?: PostData) => void; current?: boolean; hideContext?: boolean; selected?: boolean; readonly?: boolean; mentionBy?: User | null; remoteOriginalNewTab?: boolean; detail?: boolean }) {
  const router = useRouter();
  const { user: currentUser } = useAuth();
  const rewrite = useRewrite();
  const [showReply, setShowReply] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [showEdits, setShowEdits] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [showRewrite, setShowRewrite] = useState(false);
  const [rewriteContent, setRewriteContent] = useState<string | null>(null);
  const [rewriteSummary, setRewriteSummary] = useState<string>("");
  const [rewriteMedia, setRewriteMedia] = useState<{ url: string; type: string; alt?: string }[]>([]);
  const [pinned, setPinned] = useState(false);
  const [boosted, setBoosted] = useState(post.boosted);
  const [bookmarked, setBookmarked] = useState(post.bookmarked);
  const [boostsCount, setBoostsCount] = useState(post.boosts_count);
  const [showMoreActions, setShowMoreActions] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [seriesMatch, setSeriesMatch] = useState<RegExpMatchArray | null>(null);
  const [episodeMatch, setEpisodeMatch] = useState<RegExpMatchArray | null>(null);
  const [quotedPost, setQuotedPost] = useState<PostData | null>(null);
  const [quotedSeries, setQuotedSeries] = useState<QuotedSeries | null>(null);
  const [quotedEpisode, setQuotedEpisode] = useState<QuotedEpisode | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(-1);
  const [revealedSensitive, setRevealedSensitive] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const quoteAttemptedUrlRef = useRef<string | null>(null);
  const contentQuoteAttemptedRef = useRef<string | null>(null);
  const remoteQuoteAttemptedRef = useRef<string | null>(null);
  const quoteRefAttemptedRef = useRef<string | null>(null);

  const targetId = post.boost_of_id || post.id;

  const emojiList = useEmojiList();
  const { liked, likesCount, reactions, myReaction, toggleLike, reactTo, unreact } = useReactions(post, targetId);

  const { all: reactionEmojiMap, local: localReactionEmojiMap } = useMemo(
    () => getEmojiUrlMaps(emojiList),
    [emojiList],
  );
  // 글별 리액션 이모지는 기본 맵을 복제하지 않고 override로만 전달한다.
  const perPostReactionEmojis = post._reaction_emojis || EMPTY_REACTION_EMOJIS;

  useEffect(() => {
    if (currentUser?.pinned_posts) setPinned(currentUser.pinned_posts.includes(post.id));
  }, [currentUser, post.id]);

  const postIdRef = useRef(post.id);
  useEffect(() => {
    if (postIdRef.current !== post.id) {
      postIdRef.current = post.id;
      contentQuoteAttemptedRef.current = null;
      remoteQuoteAttemptedRef.current = null;
      quoteRefAttemptedRef.current = null;
    }
    setBoosted(post.boosted);
    setBookmarked(post.bookmarked);
  }, [post.id, post.boosted, post.bookmarked]);
  useEffect(() => {
    setBoostsCount(post.boosts_count);
  }, [post.boosts_count]);

  const toggleBookmark = () => {
    const next = !bookmarked;
    setBookmarked(next);
    (next ? api.bookmark(targetId) : api.unbookmark(targetId)).catch(() => {
      setBookmarked(!next);
    });
  };

  const toggleBoost = async () => {
    if (!boosted && (post.visibility === "mention" || (!post.is_mine && post.visibility === "followers"))) return;
    const prevCount = boostsCount;
    try {
      if (boosted) {
        setBoosted(false);
        setBoostsCount(Math.max(0, boostsCount - 1));
        await api.unboost(targetId);
      }
      else {
        setBoosted(true);
        setBoostsCount(boostsCount + 1);
        await api.boost(targetId);
      }
    } catch {
      setBoosted(false);
      setBoostsCount(prevCount);
    }
  };

  const handleDelete = async () => {
    const isAdminDeletingOther = currentUser?.is_admin && !post.is_mine;
    if (!confirm(isAdminDeletingOther ? "관리자 권한으로 이 게시글을 삭제하시겠습니까?" : "삭제하시겠습니까?")) return;
    try {
      await api.deletePost(post.id);
    } catch {
      alert("삭제에 실패했습니다. 다시 시도해주세요.");
      return;
    }
    if (onDelete) onDelete(post);
    else if (onUpdate) onUpdate(post);
    else if (current) router.back();
  };

  // 글별 _emojis는 기본 이모지 목록에 덮어쓰는 override로만 사용한다.
  const postEmojis = useMemo(() => post._emojis || [], [post._emojis]);

  // contentHtml: 기본 이모지 렌더러는 공유하고, 이 글의 도메인 이모지만 override한다.
  const contentHtml = useMemo(
    () => sanitizePost(buildPostContentHtml(post, emojiList, postEmojis)),
    [post, emojiList, postEmojis],
  );

  // 코드 복사 버튼 플러그인 Effect
  useEffect(() => {
    if (cardRef.current) installCodeCopyButtons(cardRef.current);
  }, [contentHtml, post.content]);

  // series/episode 매칭 추출용 Effect
  useEffect(() => {
    const rawContent = post.content || "";
    const base = typeof window !== "undefined" ? window.location.host : "";
    const baseDomain = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 기존: series:/episode: 접두사 패턴
    const seriesMatches = rawContent.match(/(?:<br\s*\/?>|\n|^)\s*(series):\s*(?:<a[^>]*href="([^"]+)"[^>]*>.*?<\/a>|(https?:\/\/[^\s<>]+))/i);
    const episodeMatches = rawContent.match(/(?:<br\s*\/?>|\n|^)\s*(episode):\s*(?:<a[^>]*href="([^"]+)"[^>]*>.*?<\/a>|(https?:\/\/[^\s<>]+))/i);
    setSeriesMatch(seriesMatches && (seriesMatches[2] || seriesMatches[3]) ? seriesMatches : null);
    setEpisodeMatch(episodeMatches && (episodeMatches[2] || episodeMatches[3]) ? episodeMatches : null);
    // 확장: 본문에서 접두사 없는 시리즈/에피소드 URL도 감지
    let epUrl: RegExpMatchArray | null = null;
    let serUrl: RegExpMatchArray | null = null;
    if (!seriesMatches && !episodeMatches) {
      epUrl = rawContent.match(new RegExp(`https?://${baseDomain}/series/(?:@[^/]+/)?(\\d+)/episodes/(\\d+)`, "i"));
      serUrl = rawContent.match(new RegExp(`https?://${baseDomain}/series/(?:@[^/]+/)?(\\d+)(?!/episodes)`, "i"));
      if (epUrl) {
        setEpisodeMatch(Object.assign([epUrl[0], epUrl[0]], { 0: epUrl[0], index: 0 }) as RegExpMatchArray);
      } else if (serUrl) {
        setSeriesMatch(Object.assign([serUrl[0], serUrl[0]], { 0: serUrl[0], index: 0 }) as RegExpMatchArray);
      }
    }
    // 확장: 본문에서 로컬 포스트 URL 감지 → quote_of_id가 없을 때 자동 로드
    // NOTE: 로컬 변수로 시리즈/에피소드 매칭 여부 판단 (클로저 stale 방지)
    const hasSeriesEpisodeMatch = !!(seriesMatches || episodeMatches || epUrl || serUrl);
    // 서버가 이미 차단/뮤트한 인용으로 판단했다면 본문의 URL로 우회 로드하지 않는다.
    // (QuotedCard가 숨김 플레이스홀더를 즉시 렌더)
    if (!post.quote_hidden && !post.quote_of_id && !post.quote_of_ap_id && !hasSeriesEpisodeMatch) {
      const localPostMatch = rawContent.match(new RegExp(`https?://${baseDomain}/@([^/]+)/(\\d+)`, "i"));
      if (localPostMatch && !loadingQuote && !quotedPost) {
        const username = localPostMatch[1];
        const number = localPostMatch[2];
        const quoteKey = `bynum:${username}/${number}`;
        // 실패한 URL은 다시 시도하지 않는다. loadingQuote가 꺼질 때마다
        // 이펙트가 재실행되므로 가드가 없으면 무한 로딩이 된다.
        if (contentQuoteAttemptedRef.current === quoteKey) return;
        contentQuoteAttemptedRef.current = quoteKey;
        setLoadingQuote(true);
        getQuote(quoteKey, () =>
          fetch(`/api/by-number/${username}/${number}`, { credentials: "include" })
            .then(r => { if (r.ok) return r.json(); throw new Error(); })
        )
          .then(d => {
            if (d) { setQuotedPost(d); }
          })
          .finally(() => setLoadingQuote(false));
      } else {
        // 원격 인용(quote-inline / RE: 링크) 감지 → 리모트 포스트를 인용 카드로 로드
        const remoteQuoteMatch = rawContent.match(/<span[^>]*class="[^"]*quote-inline[^"]*"[^>]*>\s*RE:\s*<a\b[^>]*\bhref="([^"]+)"[^>]*>/i)
          || rawContent.match(/\bRE:\s*<a\b[^>]*\bhref="([^"]+)"[^>]*>/i)
          || rawContent.match(/\bRE:\s*(https?:\/\/[^\s<>"')\]]+)/i);
        if (remoteQuoteMatch && !loadingQuote && !quotedPost && !remoteQuoteAttemptedRef.current) {
          remoteQuoteAttemptedRef.current = remoteQuoteMatch[1];
          setLoadingQuote(true);
          const form = new FormData(); form.append("url", remoteQuoteMatch[1]);
          getQuote(`url:${remoteQuoteMatch[1]}`, () =>
            fetch("/api/fetch-post", { method: "POST", credentials: "include", body: form })
              .then(r => { if (r.ok) return r.json(); throw new Error(); })
              .catch(() => null)
          )
            .then(d => {
              if (d && d.id) { setQuotedPost(d); }
            })
            .finally(() => setLoadingQuote(false));
        }
      }
    }
  }, [post, loadingQuote, quotedPost]);

  // Handle stored quote reference from ActivityPub (quote_of_id / quote_of_ap_id)
  useEffect(() => {
    if (post.quote_hidden || quotedPost || quotedSeries || quotedEpisode || loadingQuote) return;
    const embedded = post.quoted_post;
    if (embedded && embedded.id && embedded.author) {
      setQuotedPost(embedded);
      return;
    }
    const qid = post.quote_of_id;
    const qApId = post.quote_of_ap_id;
    const quoteKey = qid ? `id:${qid}` : qApId ? `url:${qApId}` : null;
    if (!quoteKey) return;
    // 같은 인용을 한 번 실패한 뒤 loadingQuote가 꺼질 때 이펙트가 다시 돌아
    // 무한 재시도하는 것을 막는다. 인용 참조가 바뀌면 새 키로 다시 시도한다.
    if (quoteRefAttemptedRef.current === quoteKey) return;
    quoteRefAttemptedRef.current = quoteKey;
    setLoadingQuote(true);
    if (qid) {
      getQuote(quoteKey, () => api.getPost(qid, 0, 0, 0, 0).catch(() => null))
        .then(d => { if (d) { setQuotedPost(d); } })
        .finally(() => setLoadingQuote(false));
    } else if (qApId) {
      const form = new FormData(); form.append("url", qApId);
      getQuote(quoteKey, () =>
        fetch("/api/fetch-post", { method: "POST", credentials: "include", body: form })
          .then(r => { if (r.ok) return r.json(); throw new Error(); })
          .catch(() => null)
      )
        .then(d => { if (d) { setQuotedPost(d); } })
        .finally(() => setLoadingQuote(false));
    }
  }, [post, loadingQuote, quotedPost, quotedSeries, quotedEpisode]);

  // Detect series/episode share URLs in content (e.g. "series: https://.../series/123")
  useEffect(() => {
    // 🌟 [추가] 중요: 포스트가 새로 바뀌었을 때(또는 주소가 없을 때) 이전 포스트의 카드 데이터를 초기화합니다.
    const match = seriesMatch || episodeMatch;
    if (!match) {
      setQuotedSeries(null);
      setQuotedEpisode(null);
      quoteAttemptedUrlRef.current = null;
      return;
    }

    if (loadingQuote) return;

    const url = typeof match === 'string' ? match : (match[2] || match[3] || match[0]);
    if (!url) return;
    // 🌟 이미 시도한 URL이면(성공/실패 무관) 재시도하지 않는다.
    // loadingQuote가 의존성에 있어 fetch 완료 후 setLoadingQuote(false)가 이펙트를 재실행시키므로,
    // 가드가 없으면 같은 주소를 무한히 refetch하게 된다.
    if (quoteAttemptedUrlRef.current === url) return;
    quoteAttemptedUrlRef.current = url;
    setQuotedSeries(null);
    setQuotedEpisode(null);
    // 🌟 [정규식 수정] 실제 주소 스펙에 맞춤
    // 1. 에피소드 주소 (ex: /series/1/episodes/5)
    const epMatch = url.match(/\/series\/(?:@[^/]+\/)?(\d+)\/episodes\/(\d+)/);
    // 2. 시리즈 단독 주소 (ex: /series/1, /series/@user/1)
    const seriesOnlyMatch = url.match(/\/series\/(?:by-number\/[^/]+\/|@[^/]+\/)?([a-zA-Z0-9]+)(?:\?.*)?$/);
    if (epMatch) {
      setLoadingQuote(true);
      const form = new FormData();
      form.append("url", url);

      fetch("/api/fetch-episode", {
        method: "POST",
        credentials: "include",
        body: form
      })
        .then((r) => { if (!r.ok) throw new Error("Episode not found"); return r.json(); })
        .then((d) => { if (d && d.type === "episode" && d.episode) setQuotedEpisode(d); })
        .then(() => setLoadingQuote(false))
        .catch(() => setLoadingQuote(false));
    } else if (seriesOnlyMatch) {
      setLoadingQuote(true); // 🌟 누락되었던 로딩 시작 세팅 추가
      const form = new FormData();
      form.append("url", url);

      fetch("/api/fetch-series", {
        method: "POST",
        credentials: "include",
        body: form
      })
      .then((r) => {
        if (!r.ok) throw new Error("Series not found");
        return r.json();
      })
      .then((d) => {
        if (!d) return;
        if (d.type === "series" && d.novel) {
          setQuotedSeries(d);
        }
      })
      .then(() => setLoadingQuote(false))
      .catch((err) => {
        console.error("시리즈 연동 실패:", err);
        setLoadingQuote(false);
      });
    }
  // 🌟 의존성 배열에 seriesMatch와 episodeMatch를 추가해 주어야
  // 주소가 먼저 파싱되어 나왔을 때 이 이펙트가 기민하게 감지하고 fetch를 쏩니다.
  }, [post.id, seriesMatch, episodeMatch, loadingQuote]);

  useEffect(() => {
    type ShortcutDetail = {
      postId?: number;
      index?: number;
      onlySelected?: boolean;
    };
    const matches = (detail: ShortcutDetail | undefined) => {
      if (detail?.postId && detail.postId !== post.id) return false;
      if (detail?.onlySelected && !selected) return false;
      return true;
    };
    const onOpenMedia = (e: Event) => {
      const d = (e as CustomEvent<ShortcutDetail>).detail;
      if (!matches(d)) return;
      const media = post.media_attachments || [];
      if (!media.length) return;
      setRevealedSensitive(true);
      setViewerIndex(d && typeof d.index === "number" ? d.index : 0);
    };
    const onReveal = (e: Event) => {
      const d = (e as CustomEvent<ShortcutDetail>).detail;
      if (!matches(d)) return;
      setRevealedSensitive(true);
    };
    const onReply = (e: Event) => {
      const d = (e as CustomEvent<ShortcutDetail>).detail;
      if (!matches(d)) return;
      setShowReply(true);
    };
    window.addEventListener("writ:open-media", onOpenMedia);
    window.addEventListener("writ:reveal-post", onReveal);
    window.addEventListener("writ:reply-post", onReply);
    return () => {
      window.removeEventListener("writ:open-media", onOpenMedia);
      window.removeEventListener("writ:reveal-post", onReveal);
      window.removeEventListener("writ:reply-post", onReply);
    };
  }, [post, selected]);

  useEffect(() => {
    if (!showMoreActions) return;
    const handler = () => setShowMoreActions(false);
    window.addEventListener("click", handler);
    return () => window.removeEventListener("click", handler);
  }, [showMoreActions]);

  const handleContentClick = (e: React.MouseEvent) => {
    if (e.defaultPrevented) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const anchor = (e.target as HTMLElement).closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href');
    if (href && href.startsWith('/')) {
      e.preventDefault();
      e.stopPropagation();
      router.push(href);
    }
  };

  const remoteUrl = (() => {
    const u = post.url || post.ap_id || "";
    if (!u) return "";
    const m = u.match(/^(https?:\/\/[^/]+)\/users\/([^/]+)\/statuses\/(\d+)$/);
    return m ? `${m[1]}/@${m[2]}/${m[3]}` : u;
  })();

  const postHref = post.boost_of_id
    ? (post.number ? `/@${post.author?.username}/${post.number}` : `/post/${post.boost_of_id}`)
    : (post.number ? `/@${post.author?.username}/${post.number}` : `/post/${post.id}`);

  // 상세 페이지(current)에서 리모트 글의 작성시간을 누르면 원본(리모트) 링크로 이동
  const remoteOriginalLink = !!(post.author?.is_remote && remoteUrl && (current || remoteOriginalNewTab));
  const timeHref = remoteOriginalLink ? remoteUrl : postHref;
  // 덱 상세에서는 원본 페이지를 새 탭으로 연다.
  const timeHrefExternal = remoteOriginalLink && !!remoteOriginalNewTab;

  const handleTogglePin = () => {
    const newPinned = !pinned;
    setPinned(newPinned);
    (async () => {
      const res = await fetch(`/api/${newPinned ? "pin" : "unpin"}/post/${targetId}`, { method: "POST", credentials: "include" });
      if (!res.ok) { setPinned(!newPinned); const d = await res.json().catch(() => ({})); if (d.detail) alert(d.detail); }
      else { window.dispatchEvent(new Event("pinchange")); window.dispatchEvent(new Event("profilechange")); }
    })();
  };

  const handleRewrite = async () => {
    const stripped = (post.content || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    const media = (post.media_attachments || []).map((m) => ({ url: m.url, type: m.type || "image", alt: m.alt || "" }));
    // 삭제 직후 이 카드가 언마운트되므로 모달은 목록 바깥(레이아웃)에서 띄운다.
    if (rewrite) {
      // 삭제 응답을 기다리지 않고 모달을 먼저 띄운다. 삭제 요청은 뒤에서
      // 진행되고, 저장 직전에 완료만 보장한다. 사용자가 글을 고치는 동안
      // 삭제가 끝나므로 저장 시에는 일반 글쓰기와 같은 생성 요청만 남는다.
      let deleteError: unknown = null;
      const deletePromise = api.deletePost(post.id, true).then(
        () => {
          if (onDelete) onDelete(post);
          else if (onUpdate) onUpdate(post);
        },
        (err) => {
          deleteError = err;
        },
      );
      rewrite.openRewrite({
        post,
        initialContent: stripped,
        initialSummary: post.summary || "",
        initialMedia: media,
        beforeSubmit: async () => {
          await deletePromise;
          if (deleteError) throw new Error("삭제에 실패했습니다. 다시 시도해주세요.");
        },
        onDone: (newPost) => {
          if (newPost && post.reply_context) onReply?.(newPost);
          else if (newPost && onUpdate) onUpdate(post, newPost);
        },
      });
      return;
    }
    try {
      await api.deletePost(post.id, true);
    } catch {
      alert("삭제에 실패했습니다. 다시 시도해주세요.");
      return;
    }
    if (onDelete) onDelete(post);
    else if (onUpdate) onUpdate(post);
    setRewriteContent(stripped);
    setRewriteSummary(post.summary || "");
    setRewriteMedia(media);
    setShowRewrite(true);
  };

  const closeRewrite = () => {
    setShowRewrite(false);
    setRewriteContent(null);
    setRewriteSummary("");
    setRewriteMedia([]);
  };

  const handleToggleReaction = (emoji: string) => {
    if (myReaction === emoji) unreact(emoji);
    else reactTo(emoji);
  };

  const handlePollUpdate = useCallback((updated?: PostData) => {
    onUpdate?.(post, updated);
  }, [onUpdate, post]);

  if (!post || !post.author || post.is_deleted) return null;

  const postSensitive = post.is_sensitive || post.author.is_sensitive || !!post.summary;
  const mediaGallery = (sensitive: boolean) => (
    <MediaGallery media={post.media_attachments || []} sensitive={sensitive} revealed={revealedSensitive} onReveal={() => setRevealedSensitive(true)} onHide={() => setRevealedSensitive(false)} onOpen={(i) => { setRevealedSensitive(true); setViewerIndex(i); }} />
  );

  return (
    <>
      <div ref={cardRef} data-post-id={post.id} data-target-post-id={targetId} className={`post-card${current ? " current" : ""}${selected ? " selected" : ""}${post.visibility === "mention" ? " mention-card" : ""}`}>
        {post.boosted_by && post.boosted_by.length > 0 && (
          <div className="boost-badge">
            <Icon name="refresh" size={12} /> <Avatar user={post.boosted_by[0]} className="boost-badge-avatar" /> <Link href={`/@${post.boosted_by[0].username}`}><span dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojisWithOverrides(post.boosted_by[0].display_name || post.boosted_by[0].username, emojiList, postEmojis, 14)) }} /></Link>님이 부스트
          </div>
        )}
        {mentionBy && (
          <div className="boost-badge">
            <Icon name="mention" size={12} /> <Link href={`/@${mentionBy.username}`}><span dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojisWithOverrides(mentionBy.display_name || mentionBy.username, emojiList, postEmojis, 14)) }} /></Link>님이 멘션
          </div>
        )}
        <PostHeader post={post} emojiList={emojiList} postEmojis={postEmojis} postHref={postHref} timeHref={timeHref} timeHrefExternal={timeHrefExternal} onShowEdits={() => setShowEdits(true)} detail={detail} />
        {!hideContext && post.reply_context && (
          <ReplyContextBox post={post} emojiList={emojiList} postEmojis={postEmojis} />
        )}
        {post.summary ? (
          <details className="cw-box">
            <summary onClick={(e) => e.stopPropagation()} dangerouslySetInnerHTML={{ __html: sanitizeName(renderCustomEmojisWithOverrides(post.summary, emojiList, postEmojis)) }} />
            <div className="post-content" onClick={handleContentClick} dangerouslySetInnerHTML={{ __html: contentHtml }} />
            {(post.media_attachments?.length ?? 0) > 0 && mediaGallery(postSensitive)}
            {post.poll_data && <PollBox post={post} targetId={targetId} readonly={readonly} onUpdate={handlePollUpdate} />}
            {post.link_preview && !post.quote_of_id && !post.quote_of_ap_id && !quotedPost && !seriesMatch && !episodeMatch && <LinkPreviewCard lp={post.link_preview} />}
          </details>
        ) : (() => {
          const textOnly = (post.content || "").replace(/<[^>]+>/g, "").replace(/&[^;]+;/g, "x");
          const lineCount = textOnly.split("\n").length;
          const isLong = lineCount > 10 || textOnly.length > 1000;
          if (!isLong) {
            return <div className="post-content" onClick={handleContentClick} dangerouslySetInnerHTML={{ __html: contentHtml }} />;
          }
          return (
            <div className={`post-content-wrap${expanded ? " expanded" : ""}`}>
              <div className="post-content" onClick={handleContentClick} dangerouslySetInnerHTML={{ __html: contentHtml }} />
              {!expanded && <div className="post-expand-overlay" onClick={(e) => { e.stopPropagation(); setExpanded(true); }}>
                <button className="post-expand-btn" onClick={(e) => { e.stopPropagation(); setExpanded(true); }}>더 보기</button>
              </div>}
              {expanded && <div className="post-collapse-bar" onClick={(e) => { e.stopPropagation(); setExpanded(false); }}>
                <button className="post-collapse-btn" onClick={(e) => { e.stopPropagation(); setExpanded(false); }}>접기</button>
              </div>}
            </div>
          );
        })()}
        {!post.summary && (post.media_attachments?.length ?? 0) > 0 && mediaGallery(postSensitive)}
        {!post.summary && post.poll_data && <PollBox post={post} targetId={targetId} readonly={readonly} onUpdate={handlePollUpdate} />}
        {loadingQuote && <div className="empty-small loading-small">인용 불러오는 중...</div>}
        <QuotedCard quotedPost={quotedPost} quotedSeries={quotedSeries} quotedEpisode={quotedEpisode} hiddenQuoteUrl={post.quote_hidden ? (post.quote_hidden_url || null) : null} onNavigate={(href) => router.push(href)} />
        {!post.summary && post.link_preview && !post.quote_of_id && !post.quote_of_ap_id && !quotedPost && !seriesMatch && !episodeMatch && <LinkPreviewCard lp={post.link_preview} />}
        {reactions && Object.keys(reactions).length > 0 && currentUser?.enable_reactions !== false && (
          <ReactionsRow reactions={reactions} myReaction={myReaction} onToggle={handleToggleReaction} targetId={targetId} emojiMap={reactionEmojiMap} localEmojiMap={localReactionEmojiMap} reactionEmojiMap={perPostReactionEmojis} />
        )}
        {detail && (
          <div className="post-detail-time">
            <PostTime createdAt={post.created_at} href={timeHref} external={timeHrefExternal} detail />
          </div>
        )}
        {!readonly && (
          <PostActions
            post={post}
            currentUser={currentUser}
            liked={liked}
            likesCount={likesCount}
            myReaction={myReaction}
            boosted={boosted}
            boostsCount={boostsCount}
            bookmarked={bookmarked}
            pinned={pinned}
            showMoreActions={showMoreActions}
            remoteUrl={remoteUrl}
            onReply={() => setShowReply(!showReply)}
            onToggleLike={toggleLike}
            onToggleBoost={toggleBoost}
            onToggleBookmark={toggleBookmark}
            onReact={reactTo}
            onToggleMore={() => setShowMoreActions(!showMoreActions)}
            onTogglePin={handleTogglePin}
            onEdit={() => setShowEdit(true)}
            onRewrite={handleRewrite}
            onDelete={handleDelete}
            onReport={() => setShowReport(true)}
          />
        )}
      </div>
      {!readonly && showReply && <ReplyModal post={post} onClose={() => setShowReply(false)} onDone={(newPost) => { setShowReply(false); if (onReply) onReply(newPost); }} />}
      {!readonly && showEdit && <EditModal post={post} onClose={() => setShowEdit(false)} onDone={(updated) => { setShowEdit(false); if (onUpdate) onUpdate(post, updated); }} />}
      {showEdits && <PostEditHistoryModal postId={targetId} onClose={() => setShowEdits(false)} />}
      {!readonly && showReport && <ReportModal post={post} onClose={() => setShowReport(false)} />}
      {viewerIndex >= 0 && (post.media_attachments?.length ?? 0) > 0 && (
        <MediaViewer
          media={post.media_attachments || []}
          index={viewerIndex}
          onIndexChange={setViewerIndex}
          onClose={() => setViewerIndex(-1)}
        />
      )}
      {!readonly && showRewrite && (
        <RewriteModal post={post} initialContent={rewriteContent ?? undefined} initialSummary={rewriteSummary} initialVisibility={post.visibility} initialMedia={rewriteMedia} onClose={closeRewrite} onDone={(newPost) => { if (newPost && post.reply_context) onReply?.(newPost); else if (onUpdate) onUpdate(post, newPost); }} />
      )}
    </>
  );
});
export default PostCard;
