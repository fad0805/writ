"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import Icon from "@/components/Icon";
import { storageSet } from "@/lib/storage";
import { useMediaQuery } from "@/lib/useMediaQuery";
import {
  COLUMN_DEFS,
  type ColumnKind,
  type DeckColumnConfig,
  type DeckFrameBase,
  DEFAULT_COLUMNS,
  STORAGE_KEY,
  isTimelineKind,
  loadColumns,
  normalizeColumns,
} from "@/components/deck/config";
import TimelineColumn from "@/components/deck/TimelineColumn";
import ListingColumn from "@/components/deck/ListingColumn";
import NotificationsColumn from "@/components/deck/NotificationsColumn";
import SearchColumn from "@/components/deck/SearchColumn";
import TagColumn from "@/components/deck/TagColumn";

export default function DeckPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const isDesktop = useMediaQuery("(min-width: 769px)");
  const [columns, setColumns] = useState<DeckColumnConfig[]>(DEFAULT_COLUMNS);
  const [globalRefresh, setGlobalRefresh] = useState(0);
  const [draggingKind, setDraggingKind] = useState<ColumnKind | null>(null);
  const [showControls, setShowControls] = useState(false);
  const [selectedColumnKind, setSelectedColumnKind] = useState<ColumnKind | null>(null);
  const [selectedPostId, setSelectedPostId] = useState<number | null>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const deckRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollRef = useRef<ColumnKind | null>(null);
  const autoScrollRef = useRef<{ dir: number; raf: number } | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const userId = user?.id ?? null;

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRef.current) {
      cancelAnimationFrame(autoScrollRef.current.raf);
      autoScrollRef.current = null;
    }
  }, []);

  const startAutoScroll = useCallback(
    (dir: number) => {
      if (autoScrollRef.current) {
        autoScrollRef.current.dir = dir;
        return;
      }
      const tick = () => {
        const deck = deckRef.current;
        const state = autoScrollRef.current;
        if (!deck || !state) return;
        const max = deck.scrollWidth - deck.clientWidth;
        if (
          (state.dir < 0 && deck.scrollLeft <= 0) ||
          (state.dir > 0 && deck.scrollLeft >= max)
        ) {
          stopAutoScroll();
          return;
        }
        deck.scrollLeft += state.dir * 10;
        state.raf = requestAnimationFrame(tick);
      };
      autoScrollRef.current = { dir, raf: requestAnimationFrame(tick) };
    },
    [stopAutoScroll],
  );

  useEffect(() => {
    if (!draggingKind) stopAutoScroll();
  }, [draggingKind, stopAutoScroll]);

  useEffect(() => () => stopAutoScroll(), [stopAutoScroll]);
  const redirectToSingle = !authLoading && !!user && (!user.deck_mode || isDesktop === false);

  useEffect(() => {
    if (redirectToSingle) router.replace("/timeline/home");
  }, [redirectToSingle, router]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    api
      .getDeckLayout()
      .then((data) => {
        if (cancelled) return;
        if (data.configured) {
          setColumns(normalizeColumns(data.columns));
        } else {
          const local = loadColumns();
          setColumns(local);
          if (local.length) api.saveDeckLayout(local).catch(() => {});
        }
      })
      .catch(() => {
        if (!cancelled) setColumns(loadColumns());
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
  }, []);

  useEffect(() => {
    if (!showControls) return;
    const onDown = (event: MouseEvent) => {
      if (controlsRef.current && !controlsRef.current.contains(event.target as Node)) {
        setShowControls(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showControls]);

  useEffect(() => {
    const kind = pendingScrollRef.current;
    if (!kind) return;
    pendingScrollRef.current = null;
    const deck = deckRef.current;
    if (!deck) return;
    const target = deck.querySelector<HTMLElement>(
      `[data-column-kind="${kind}"]`,
    );
    target?.scrollIntoView({
      behavior: "smooth",
      inline: "nearest",
      block: "nearest",
    });
  }, [columns]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const active = document.activeElement;
      const tag = (active?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (
        active instanceof HTMLElement &&
        (active.isContentEditable ||
          active.closest(".ProseMirror, .episode-editor") !== null)
      ) {
        return;
      }
      if (
        document.querySelector(
          ".modal-overlay, .reply-modal-backdrop.active, .shortcut-help-backdrop.active",
        )
      ) {
        return;
      }

      if (event.key === "Escape" && selectedPostId !== null) {
        event.preventDefault();
        setSelectedPostId(null);
        return;
      }

      const selectColumnAt = (index: number) => {
        if (index < 0 || index >= columns.length) return;
        const kind = columns[index].kind;
        const deck = deckRef.current;
        const column = deck?.querySelector<HTMLElement>(
          `[data-column-kind="${kind}"]`,
        );
        const scroller = column?.querySelector<HTMLElement>(".deck-column-posts");
        setSelectedColumnKind(kind);
        column?.scrollIntoView({
          behavior: "smooth",
          inline: "nearest",
          block: "nearest",
        });
        if (!scroller) {
          setSelectedPostId(null);
          return;
        }
        const scrollerRect = scroller.getBoundingClientRect();
        const cards = Array.from(
          scroller.querySelectorAll<HTMLElement>(".post-card"),
        );
        const visible = cards.find(
          (card) => card.getBoundingClientRect().bottom > scrollerRect.top + 1,
        );
        const target = visible ?? cards[0];
        const id = target ? Number(target.dataset.postId) : NaN;
        setSelectedPostId(Number.isFinite(id) ? id : null);
        target?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };

      if (/^[1-9]$/.test(event.key)) {
        const index = Number(event.key) - 1;
        if (index >= columns.length) return;
        event.preventDefault();
        selectColumnAt(index);
        return;
      }

      if (event.key === "j" || event.key === "k") {
        if (selectedColumnKind === null) {
          if (columns.length === 0) return;
          event.preventDefault();
          selectColumnAt(0);
          return;
        }
        event.preventDefault();
        const column = deckRef.current?.querySelector<HTMLElement>(
          `[data-column-kind="${selectedColumnKind}"]`,
        );
        const scroller = column?.querySelector<HTMLElement>(".deck-column-posts");
        const cards = Array.from(
          scroller?.querySelectorAll<HTMLElement>(".post-card") ?? [],
        );
        if (cards.length === 0) return;
        const currentIndex = selectedPostId === null
          ? -1
          : cards.findIndex(
              (card) => Number(card.dataset.postId) === selectedPostId,
            );
        const nextIndex = event.key === "j"
          ? Math.min(currentIndex + 1, cards.length - 1)
          : Math.max(currentIndex - 1, 0);
        const target = cards[nextIndex];
        const id = Number(target.dataset.postId);
        setSelectedPostId(Number.isFinite(id) ? id : null);
        target.scrollIntoView({ behavior: "smooth", block: "nearest" });
        return;
      }

      if (event.key === ".") {
        if (selectedColumnKind === null || selectedPostId === null) return;
        event.preventDefault();
        const column = deckRef.current?.querySelector<HTMLElement>(
          `[data-column-kind="${selectedColumnKind}"]`,
        );
        const scroller = column?.querySelector<HTMLElement>(".deck-column-posts");
        if (!scroller) return;
        const first = scroller.querySelector<HTMLElement>(".post-card");
        const id = first ? Number(first.dataset.postId) : NaN;
        setSelectedPostId(Number.isFinite(id) ? id : null);
        scroller.scrollTo({ top: 0, behavior: "smooth" });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [columns, selectedColumnKind, selectedPostId]);

  const saveColumns = (next: DeckColumnConfig[]) => {
    setColumns(next);
    storageSet(STORAGE_KEY, JSON.stringify(next));
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      api.saveDeckLayout(next).catch(() => {});
    }, 300);
  };

  const toggleColumn = (kind: ColumnKind) => {
    const exists = columns.some((c) => c.kind === kind);
    const next = exists
      ? columns.filter((c) => c.kind !== kind)
      : [...columns, { kind }];
    if (exists && selectedColumnKind === kind) {
      setSelectedColumnKind(null);
      setSelectedPostId(null);
    }
    saveColumns(next);
  };

  const moveColumn = (kind: ColumnKind, delta: number) => {
    const index = columns.findIndex((c) => c.kind === kind);
    const nextIndex = index + delta;
    if (index < 0 || nextIndex < 0 || nextIndex >= columns.length) return;
    const next = [...columns];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    pendingScrollRef.current = kind;
    saveColumns(next);
  };

  const reorderColumn = (from: ColumnKind, to: ColumnKind) => {
    if (from === to) return;
    const fromIndex = columns.findIndex((c) => c.kind === from);
    const toIndex = columns.findIndex((c) => c.kind === to);
    if (fromIndex < 0 || toIndex < 0) return;
    const next = [...columns];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    pendingScrollRef.current = from;
    saveColumns(next);
  };

  const setTagForColumn = (tag: string) => {
    saveColumns(
      columns.map((c) => (c.kind === "tag" ? { ...c, tag } : c)),
    );
  };

  return (
    <div className="deck-page">
      {redirectToSingle ? (
        <p className="empty-state">단일 칼럼으로 전환 중...</p>
      ) : authLoading ? (
        <p className="empty-state">로딩 중...</p>
      ) : !user ? (
        <div className="empty-state deck-login">
          <p>덱 모드를 사용하려면 로그인이 필요합니다.</p>
          <Link href="/login" className="btn btn-primary">로그인</Link>
        </div>
      ) : columns.length === 0 ? (
        <p className="empty-state">설정 버튼에서 칼럼을 추가하세요.</p>
      ) : (
        <div
          className="deck-columns"
          ref={deckRef}
          onDragOver={(event) => {
            if (!draggingKind) return;
            event.preventDefault();
            const deck = deckRef.current;
            if (!deck) return;
            const rect = deck.getBoundingClientRect();
            const edge = 80;
            if (event.clientX < rect.left + edge) {
              startAutoScroll(-1);
            } else if (event.clientX > rect.right - edge) {
              startAutoScroll(1);
            } else {
              stopAutoScroll();
            }
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              stopAutoScroll();
            }
          }}
          onDrop={stopAutoScroll}
        >
          {columns.map((config, index) => {
            const def = COLUMN_DEFS.find((d) => d.kind === config.kind)!;
            const frame: DeckFrameBase = {
              kind: config.kind,
              label: def.label,
              icon: def.icon,
              draggingKind,
              onDragStart: () => setDraggingKind(config.kind),
              onDragEnd: () => setDraggingKind(null),
              onDropColumn: () => {
                if (draggingKind && draggingKind !== config.kind) {
                  reorderColumn(draggingKind, config.kind);
                }
                setDraggingKind(null);
              },
              canMoveLeft: index > 0,
              canMoveRight: index < columns.length - 1,
              onMoveLeft: () => moveColumn(config.kind, -1),
              onMoveRight: () => moveColumn(config.kind, 1),
              onRemove: () => toggleColumn(config.kind),
            };

            if (isTimelineKind(config.kind)) {
              return (
                <TimelineColumn
                  key={config.kind}
                  kind={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  viewerId={user?.id ?? null}
                  selectedPostId={selectedColumnKind === config.kind ? selectedPostId : null}
                />
              );
            }
            if (config.kind === "bookmarks" || config.kind === "favorites") {
              return (
                <ListingColumn
                  key={config.kind}
                  kind={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  selectedPostId={selectedColumnKind === config.kind ? selectedPostId : null}
                />
              );
            }
            if (config.kind === "notifications") {
              return (
                <NotificationsColumn
                  key={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                />
              );
            }
            if (config.kind === "search") {
              return (
                <SearchColumn
                  key={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  selectedPostId={selectedColumnKind === config.kind ? selectedPostId : null}
                />
              );
            }
            return (
              <TagColumn
                key={`tag:${config.tag || ""}`}
                tag={config.tag}
                frame={frame}
                globalRefresh={globalRefresh}
                onTagChange={setTagForColumn}
                selectedPostId={selectedColumnKind === config.kind ? selectedPostId : null}
              />
            );
          })}
        </div>
      )}
      {!authLoading && user && !redirectToSingle && (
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
                {COLUMN_DEFS.map((def) => {
                  const active = columns.some((c) => c.kind === def.kind);
                  return (
                    <button
                      key={def.kind}
                      type="button"
                      className={`btn btn-small ${active ? "btn-primary" : "btn-outline"}`}
                      onClick={() => toggleColumn(def.kind)}
                      title={active ? `${def.label} 칼럼 닫기` : `${def.label} 칼럼 열기`}
                    >
                      <Icon name={def.icon} size={14} />
                      {def.label}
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
