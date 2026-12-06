"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, PostData } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import PostCard from "@/components/PostCard";
import Icon from "@/components/Icon";
import { storageGet, storageSet } from "@/lib/storage";

const TIMELINES = [
  { key: "home", label: "홈", icon: "home" },
  { key: "social", label: "소셜", icon: "users" },
  { key: "local", label: "로컬", icon: "buildings" },
  { key: "federated", label: "연합", icon: "globe" },
] as const;

type TimelineType = (typeof TIMELINES)[number]["key"];

const DEFAULT_COLUMNS: TimelineType[] = ["home", "social", "local", "federated"];
const STORAGE_KEY = "writ:deck:columns:v1";
const PAGE_SIZE = 20;

function isTimelineType(value: unknown): value is TimelineType {
  return typeof value === "string" && TIMELINES.some((t) => t.key === value);
}

function mergeUniquePosts(prev: PostData[], incoming: PostData[]): PostData[] {
  const seen = new Set(prev.map((p) => p.id));
  return [...prev, ...incoming.filter((p) => !seen.has(p.id))];
}

function loadColumns(): TimelineType[] {
  const raw = storageGet(STORAGE_KEY);
  if (!raw) return DEFAULT_COLUMNS;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_COLUMNS;
    const valid = parsed.filter(isTimelineType);
    if (valid.length || parsed.length === 0) return valid;
    return DEFAULT_COLUMNS;
  } catch {
    return DEFAULT_COLUMNS;
  }
}

function DeckColumn({
  type,
  globalRefresh,
  onRemove,
  canMoveLeft,
  canMoveRight,
  onMoveLeft,
  onMoveRight,
  draggingType,
  onDragStart,
  onDragEnd,
  onDropColumn,
}: {
  type: TimelineType;
  globalRefresh: number;
  onRemove: () => void;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  draggingType: TimelineType | null;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDropColumn: () => void;
}) {
  const meta = TIMELINES.find((t) => t.key === type)!;
  const [dragOver, setDragOver] = useState(false);
  const [posts, setPosts] = useState<PostData[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);
  const requestKey = `${type}|${reloadKey}|${globalRefresh}`;
  const generationRef = useRef(requestKey);
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    generationRef.current = requestKey;
    api
      .timeline(type, PAGE_SIZE)
      .then((data) => {
        if (cancelled) return;
        setPosts(data.posts);
        setCursor(data.cursor ?? null);
        setHasMore(data.has_more);
        setErrorKey(null);
        setLoadedKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setPosts([]);
        setCursor(null);
        setHasMore(false);
        setErrorKey(requestKey);
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey, type]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const generation = generationRef.current;
    try {
      const data = await api.timeline(type, PAGE_SIZE, cursor);
      if (generation !== generationRef.current) return;
      setPosts((prev) => mergeUniquePosts(prev, data.posts));
      setCursor(data.cursor ?? null);
      setHasMore(data.has_more);
    } catch {
      // 다음 스크롤에서 다시 시도한다.
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [cursor, hasMore, type]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || loadingMoreRef.current || !hasMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 320) {
      void loadMore();
    }
  }, [hasMore, loadMore]);

  const handleUpdate = useCallback((post: PostData, updated?: PostData) => {
    if (updated) {
      setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } else {
      setReloadKey((k) => k + 1);
    }
  }, []);

  const handleDelete = useCallback((post: PostData) => {
    setPosts((prev) => prev.filter((p) => p.id !== post.id));
  }, []);

  const refresh = () => setReloadKey((k) => k + 1);
  const error = errorKey === requestKey && !loading;

  const isDragging = draggingType === type;
  const dragActive = draggingType !== null;

  return (
    <section
      className={`deck-column${isDragging ? " is-dragging" : ""}${dragOver ? " is-drag-over" : ""}`}
      aria-label={`${meta.label} 타임라인`}
      onDragOver={(e) => {
        if (!dragActive || isDragging) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      }}
      onDragEnter={() => {
        if (dragActive && !isDragging) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false);
      }}
      onDrop={(e) => {
        if (!dragActive || isDragging) return;
        e.preventDefault();
        setDragOver(false);
        onDropColumn();
      }}
    >
      <header className="deck-column-header">
        <div className="deck-column-title">
          <span
            className="deck-drag-handle"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", type);
              onDragStart();
            }}
            onDragEnd={onDragEnd}
            title="드래그해서 순서 변경"
          >
            <Icon name="drag" size={14} />
          </span>
          <Icon name={meta.icon} />
          <span>{meta.label}</span>
          {!loading && <span className="deck-column-count">{posts.length}</span>}
        </div>
        <div className="deck-column-actions">
          <button
            type="button"
            className="action-btn"
            onClick={onMoveLeft}
            disabled={!canMoveLeft}
            title="왼쪽으로 이동"
            aria-label={`${meta.label} 칼럼을 왼쪽으로 이동`}
          >
            <Icon name="chevron_left" size={14} />
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={onMoveRight}
            disabled={!canMoveRight}
            title="오른쪽으로 이동"
            aria-label={`${meta.label} 칼럼을 오른쪽으로 이동`}
          >
            <Icon name="chevron_right" size={14} />
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={refresh}
            title="새로고침"
            aria-label={`${meta.label} 새로고침`}
          >
            <Icon name="refresh" size={14} />
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={onRemove}
            title="칼럼 닫기"
            aria-label={`${meta.label} 칼럼 닫기`}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </header>
      <div className="deck-column-posts" ref={scrollRef} onScroll={handleScroll}>
        {loading ? (
          <p className="empty-state deck-column-state">불러오는 중...</p>
        ) : error ? (
          <div className="empty-state deck-column-state">
            <p>불러오지 못했습니다.</p>
            <button type="button" className="btn btn-small btn-outline" onClick={refresh}>
              다시 시도
            </button>
          </div>
        ) : posts.length === 0 ? (
          <p className="empty-state deck-column-state">게시글이 없습니다.</p>
        ) : (
          <>
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                onUpdate={handleUpdate}
                onDelete={handleDelete}
              />
            ))}
            {loadingMore && <p className="empty-state deck-column-state">불러오는 중...</p>}
            {!hasMore && <p className="deck-column-end">끝</p>}
          </>
        )}
      </div>
    </section>
  );
}

export default function DeckPage() {
  const { user, loading: authLoading } = useAuth();
  const [columns, setColumns] = useState<TimelineType[]>(DEFAULT_COLUMNS);
  const [globalRefresh, setGlobalRefresh] = useState(0);
  const [draggingType, setDraggingType] = useState<TimelineType | null>(null);
  const [showControls, setShowControls] = useState(false);
  const controlsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = setTimeout(() => setColumns(loadColumns()), 0);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!showControls) return;
    const onDown = (event: MouseEvent) => {
      if (
        controlsRef.current &&
        !controlsRef.current.contains(event.target as Node)
      ) {
        setShowControls(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showControls]);

  const saveColumns = (next: TimelineType[]) => {
    setColumns(next);
    storageSet(STORAGE_KEY, JSON.stringify(next));
  };

  const toggleColumn = (type: TimelineType) => {
    const next = columns.includes(type)
      ? columns.filter((t) => t !== type)
      : [...columns, type];
    saveColumns(next);
  };

  const moveColumn = (type: TimelineType, delta: number) => {
    const index = columns.indexOf(type);
    const nextIndex = index + delta;
    if (index < 0 || nextIndex < 0 || nextIndex >= columns.length) return;
    const next = [...columns];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    saveColumns(next);
  };

  const reorderColumn = (from: TimelineType, to: TimelineType) => {
    if (from === to) return;
    const fromIndex = columns.indexOf(from);
    const toIndex = columns.indexOf(to);
    if (fromIndex < 0 || toIndex < 0) return;
    const next = [...columns];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    saveColumns(next);
  };

  return (
    <div className="deck-page">
      {authLoading ? (
        <p className="empty-state">로딩 중...</p>
      ) : !user ? (
        <div className="empty-state deck-login">
          <p>덱 모드를 사용하려면 로그인이 필요합니다.</p>
          <Link href="/login" className="btn btn-primary">로그인</Link>
        </div>
      ) : columns.length === 0 ? (
        <p className="empty-state">설정 버튼에서 타임라인을 선택해 칼럼을 추가하세요.</p>
      ) : (
        <div className="deck-columns">
          {columns.map((type, index) => (
            <DeckColumn
              key={type}
              type={type}
              globalRefresh={globalRefresh}
              onRemove={() => toggleColumn(type)}
              canMoveLeft={index > 0}
              canMoveRight={index < columns.length - 1}
              onMoveLeft={() => moveColumn(type, -1)}
              onMoveRight={() => moveColumn(type, 1)}
              draggingType={draggingType}
              onDragStart={() => setDraggingType(type)}
              onDragEnd={() => setDraggingType(null)}
              onDropColumn={() => {
                if (draggingType && draggingType !== type) {
                  reorderColumn(draggingType, type);
                }
                setDraggingType(null);
              }}
            />
          ))}
        </div>
      )}
      {!authLoading && user && (
        <div className="deck-controls" ref={controlsRef}>
          <button
            type="button"
            className="btn btn-primary deck-controls-toggle"
            onClick={() => setShowControls((v) => !v)}
            aria-expanded={showControls}
            aria-label="칼럼 설정"
            title="칼럼 설정"
          >
            <Icon name="settings" size={18} />
          </button>
          {showControls && (
            <div className="deck-controls-popover">
              <div className="deck-controls-title">타임라인 칼럼</div>
              <div className="deck-controls-list">
                {TIMELINES.map((t) => {
                  const active = columns.includes(t.key);
                  return (
                    <button
                      key={t.key}
                      type="button"
                      className={`btn btn-small ${active ? "btn-primary" : "btn-outline"}`}
                      onClick={() => toggleColumn(t.key)}
                      title={active ? `${t.label} 칼럼 닫기` : `${t.label} 칼럼 열기`}
                    >
                      <Icon name={t.icon} size={14} />
                      {t.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="btn btn-small btn-outline"
                onClick={() => setGlobalRefresh((n) => n + 1)}
                disabled={columns.length === 0}
              >
                <Icon name="refresh" size={14} /> 모두 새로고침
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
