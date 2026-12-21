"use client";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { api, type ListData, type PostData } from "@/lib/api";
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
  columnLabel,
  columnDetailLabel,
  createColumnId,
  isTimelineKind,
  loadColumns,
  normalizeColumns,
} from "@/components/deck/config";
import {
  buildDeckUrl,
  parseDeckDetails,
  sameDetailTarget,
  type DeckDetailMap,
  type DeckDetailState,
  type DeckDetailTarget,
} from "@/components/deck/detail";
import TimelineColumn from "@/components/deck/TimelineColumn";
import ListColumn from "@/components/deck/ListColumn";
import ListingColumn from "@/components/deck/ListingColumn";
import NotificationsColumn from "@/components/deck/NotificationsColumn";
import SearchColumn from "@/components/deck/SearchColumn";
import TagColumn from "@/components/deck/TagColumn";
import DeckDetailColumn from "@/components/deck/DeckDetailColumn";
import { isShortcutBlocked } from "@/components/deck/useDeckPostShortcuts";
import { useClearSelectionOnModal } from "@/lib/useClearSelectionOnModal";

interface OpenDetailOptions {
  originPostId?: number | null;
  replace?: boolean;
}

function isVisibleCard(element: HTMLElement): boolean {
  if (element.closest('[style*="display: none"], [hidden]')) return false;
  const check = (element as HTMLElement & { checkVisibility?: () => boolean })
    .checkVisibility;
  return typeof check === "function" ? check.call(element) : true;
}

export default function DeckPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const isDesktop = useMediaQuery("(min-width: 769px)");
  const [columns, setColumns] = useState<DeckColumnConfig[]>(DEFAULT_COLUMNS);
  const [columnsLoaded, setColumnsLoaded] = useState(false);
  const [globalRefresh, setGlobalRefresh] = useState(0);
  const [draggingKind, setDraggingKind] = useState<string | null>(null);
  const [showControls, setShowControls] = useState(false);
  const [addKind, setAddKind] = useState<"search" | "tag" | "list" | null>(null);
  const [addValue, setAddValue] = useState("");
  const [deckLists, setDeckLists] = useState<ListData[]>([]);
  const [selectedColumnKind, setSelectedColumnKind] = useState<string | null>(null);
  const [selectedPostId, setSelectedPostId] = useState<number | null>(null);
  const [details, setDetails] = useState<DeckDetailMap>({});
  const controlsRef = useRef<HTMLDivElement>(null);
  const deckRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollRef = useRef<string | null>(null);
  const autoScrollRef = useRef<{ dir: number; raf: number } | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const detailsRef = useRef<DeckDetailMap>({});
  const selectedColumnRef = useRef<string | null>(null);
  const columnsRef = useRef<DeckColumnConfig[]>(DEFAULT_COLUMNS);
  const postNumberCache = useRef<Map<string, number>>(new Map());
  const mountedRef = useRef(true);
  const navRef = useRef<{ openDetail: (kind: string, target: DeckDetailTarget, opts?: OpenDetailOptions) => void; router: ReturnType<typeof useRouter> }>({
    openDetail: () => {},
    router,
  });
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!showControls || !userId) return;
    let cancelled = false;
    api
      .getLists()
      .then((data) => {
        if (!cancelled) setDeckLists(data.lists);
      })
      .catch(() => {
        if (!cancelled) setDeckLists([]);
      });
    return () => {
      cancelled = true;
    };
  }, [showControls, userId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    detailsRef.current = details;
  }, [details]);

  useEffect(() => {
    selectedColumnRef.current = selectedColumnKind;
  }, [selectedColumnKind]);

  useEffect(() => {
    columnsRef.current = columns;
  }, [columns]);

  const updateDeckUrl = useCallback(
    (next: DeckDetailMap, focus: string | null, mode: "push" | "replace") => {
      if (typeof window === "undefined") return;
      const url = buildDeckUrl(next, focus);
      if (`${window.location.pathname}${window.location.search}` === url) return;
      const state = { ...(window.history.state || {}), writDeckDetail: true };
      if (mode === "push") window.history.pushState(state, "", url);
      else window.history.replaceState(state, "", url);
    },
    [],
  );

  const openDetail = useCallback(
    (kind: string, target: DeckDetailTarget, opts: OpenDetailOptions = {}) => {
      if (!columnsRef.current.some((column) => column.id === kind)) return;
      const current = detailsRef.current;
      const existing = current[kind];
      if (opts.replace && existing && sameDetailTarget(existing.target, target)) return;
      const focusedPostId = target.type === "post" ? target.postId : null;
      const nextDetail: DeckDetailState = {
        target,
        originPostId:
          opts.originPostId !== undefined
            ? opts.originPostId
            : existing?.originPostId ?? null,
        focusedPostId,
        focusActive: true,
      };
      const next = { ...current, [kind]: nextDetail };
      detailsRef.current = next;
      selectedColumnRef.current = kind;
      setDetails(next);
      setSelectedColumnKind(kind);
      setSelectedPostId(focusedPostId);
      updateDeckUrl(next, kind, opts.replace ? "replace" : "push");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("decknavigate"));
      }
      const slot = deckRef.current?.querySelector<HTMLElement>(
        `[data-column-slot="${kind}"]`,
      );
      slot?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    },
    [updateDeckUrl],
  );

  useEffect(() => {
    navRef.current = { openDetail, router };
  });

  const closeDetail = useCallback(
    (kind: string, mode: "replace" | "none" = "replace") => {
      const current = detailsRef.current;
      const detail = current[kind];
      if (!detail) return;
      const next = { ...current };
      delete next[kind];
      detailsRef.current = next;
      setDetails(next);
      selectedColumnRef.current = kind;
      setSelectedColumnKind(kind);
      setSelectedPostId(detail.originPostId);
      if (mode !== "none") updateDeckUrl(next, kind, "replace");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("decknavigate"));
      }
    },
    [updateDeckUrl],
  );

  const updateDetailState = useCallback(
    (kind: string, updater: (detail: DeckDetailState) => DeckDetailState) => {
      const current = detailsRef.current;
      const existing = current[kind];
      if (!existing) return;
      const next = { ...current, [kind]: updater(existing) };
      detailsRef.current = next;
      setDetails(next);
    },
    [],
  );

  const setDetailFocus = useCallback(
    (kind: string, postId: number) => {
      updateDetailState(kind, (detail) => ({
        ...detail,
        focusedPostId: postId,
        focusActive: true,
      }));
      setSelectedPostId(postId);
    },
    [updateDetailState],
  );

  const clearDetailFocus = useCallback(
    (kind: string) => {
      const detail = detailsRef.current[kind];
      if (!detail) return;
      updateDetailState(kind, (current) =>
        current.target.type === "user"
          ? { ...current, focusedPostId: null, focusActive: true }
          : { ...current, focusedPostId: null, focusActive: false },
      );
      setSelectedPostId(null);
    },
    [updateDetailState],
  );

  // 모달이 뜨면 목록/상세에서 선택해 둔 포스트 강조를 해제한다.
  const clearSelectionOnModal = useCallback(() => {
    const kind = selectedColumnRef.current;
    if (kind && detailsRef.current[kind]) {
      clearDetailFocus(kind);
      return;
    }
    setSelectedPostId(null);
  }, [clearDetailFocus]);
  useClearSelectionOnModal(clearSelectionOnModal);

  const openPostInColumn = useCallback(
    (kind: string, post: PostData, replace = false) => {
      openDetail(
        kind,
        { type: "post", postId: post.boost_of_id || post.id },
        {
          originPostId: replace ? undefined : post.id,
          replace,
        },
      );
    },
    [openDetail],
  );

  const activateColumn = useCallback((kind: string) => {
    if (selectedColumnRef.current === kind) return;
    selectedColumnRef.current = kind;
    setSelectedColumnKind(kind);
    const detail = detailsRef.current[kind];
    setSelectedPostId(detail ? detail.focusedPostId : null);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const apply = (search: string) => {
      const parsed = parseDeckDetails(search);
      const allowed =
        columnsRef.current.length > 0
          ? new Set(columnsRef.current.map((column) => column.id))
          : null;
      if (allowed) {
        for (const key of Object.keys(parsed.details)) {
          if (!allowed.has(key)) delete parsed.details[key];
        }
      }
      detailsRef.current = parsed.details;
      setDetails(parsed.details);
      let focus = parsed.focus;
      if (!focus || !parsed.details[focus]) {
        focus =
          (Object.keys(parsed.details) as string[]).find(
            (kind) => parsed.details[kind],
          ) ?? null;
      }
      selectedColumnRef.current = focus;
      setSelectedColumnKind(focus);
      setSelectedPostId(focus ? parsed.details[focus]?.focusedPostId ?? null : null);
    };
    apply(window.location.search);
    const onPop = () => {
      if (window.location.pathname !== "/deck") return;
      apply(window.location.search);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!columnsLoaded) return;
    updateDeckUrl(detailsRef.current, selectedColumnKind, "replace");
  }, [selectedColumnKind, columnsLoaded, updateDeckUrl]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const element = event.target as HTMLElement | null;
      if (!element) return;
      if (
        element.closest(
          ".modal-overlay, .reply-modal-backdrop, .shortcut-help-backdrop",
        )
      ) {
        return;
      }

      const userElement = element.closest<HTMLElement>("[data-deck-user]");
      const anchor = element.closest<HTMLAnchorElement>("a[href]");
      if (!anchor && !userElement) return;

      let hrefPath = "";
      let href = "";
      if (anchor) {
        href = anchor.getAttribute("href") || "";
        if (!href) return;
        let url: URL;
        try {
          url = new URL(href, window.location.href);
        } catch {
          return;
        }
        if (url.origin !== window.location.origin) return;
        if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;
        hrefPath = url.pathname.replace(/\/+$/, "") || "/";
        href = `${url.pathname}${url.search}${url.hash}`;
      }

      const columnElement = element.closest<HTMLElement>("[data-column-kind]");
      let kind = columnElement?.getAttribute("data-column-kind") as string | null;
      if (!kind) {
        const hoverCard = element.closest<HTMLElement>(".account-hover-card");
        const hoverKind = hoverCard?.getAttribute("data-deck-column");
        if (hoverKind && columnsRef.current.some((column) => column.id === hoverKind)) {
          kind = hoverKind;
        }
        if (!kind && (hoverCard || element.closest(".layout-deck .sidebar"))) {
          kind = selectedColumnRef.current ?? columnsRef.current[0]?.id ?? null;
        }
      }
      if (!kind) return;
      if (!columnsRef.current.some((column) => column.id === kind)) return;

      const isDetail = !!detailsRef.current[kind];
      const card = element.closest<HTMLElement>(".post-card");
      const originPostId =
        !isDetail && card?.dataset.postId
          ? Number(card.dataset.postId)
          : undefined;

      let target: DeckDetailTarget | null = null;
      if (userElement?.dataset.deckUser) {
        target = { type: "user", username: userElement.dataset.deckUser };
      } else if (hrefPath) {
        const userMatch = /^\/(?:@|profile\/)([^/]+)$/.exec(hrefPath);
        const postMatch = /^\/post\/(\d+)$/.exec(hrefPath);
        const byNumber = /^\/@([^/]+)\/([^/]+)$/.exec(hrefPath);
        if (userMatch) {
          let username = userMatch[1];
          try {
            username = decodeURIComponent(username);
          } catch {
            // Keep raw value.
          }
          target = { type: "user", username };
        } else if (postMatch) {
          target = { type: "post", postId: Number(postMatch[1]) };
        } else if (byNumber) {
          const cardTarget = card?.dataset.targetPostId;
          const isOwnPostLink = !!anchor?.closest(".post-time");
          if (isOwnPostLink && cardTarget) {
            target = { type: "post", postId: Number(cardTarget) };
          } else {
            let username = byNumber[1];
            try {
              username = decodeURIComponent(username);
            } catch {
              // Keep raw value.
            }
            const number = byNumber[2];
            const key = `${username}/${number}`;
            const cached = postNumberCache.current.get(key);
            if (cached) {
              target = { type: "post", postId: cached };
            } else {
              event.preventDefault();
              event.stopPropagation();
              window.dispatchEvent(new Event("decknavigate"));
              const columnKind = kind;
              void (async () => {
                try {
                  const res = await fetch(
                    `/api/by-number/${encodeURIComponent(username)}/${encodeURIComponent(number)}`,
                    { credentials: "include" },
                  );
                  if (!res.ok) throw new Error("not found");
                  const data = await res.json();
                  const postId = Number(data?.id);
                  if (!Number.isFinite(postId) || postId <= 0) {
                    throw new Error("not found");
                  }
                  postNumberCache.current.set(key, postId);
                  if (!mountedRef.current) return;
                  navRef.current.openDetail(
                    columnKind,
                    { type: "post", postId },
                    { originPostId, replace: isDetail },
                  );
                } catch {
                  if (href && mountedRef.current) navRef.current.router.push(href);
                }
              })();
              return;
            }
          }
        }
      }

      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      window.dispatchEvent(new Event("decknavigate"));
      navRef.current.openDetail(kind, target, { originPostId, replace: isDetail });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (isShortcutBlocked(event)) return;

      const getScope = (kind: string) =>
        deckRef.current?.querySelector<HTMLElement>(
          `[data-column-slot="${kind}"]`,
        ) ??
        deckRef.current?.querySelector<HTMLElement>(
          `[data-column-kind="${kind}"]`,
        ) ??
        null;
      const getScroller = (kind: string) => {
        const scope = getScope(kind);
        return (
          scope?.querySelector<HTMLElement>(".deck-column-detail-body") ??
          scope?.querySelector<HTMLElement>(".deck-column-posts") ??
          null
        );
      };
      const getCards = (kind: string) => {
        const scroller = getScroller(kind);
        return scroller
          ? Array.from(
              scroller.querySelectorAll<HTMLElement>(".post-card[data-post-id]"),
            ).filter(isVisibleCard)
          : [];
      };
      const selectColumnAt = (index: number) => {
        if (index < 0 || index >= columns.length) return;
        const kind = columns[index].id;
        const detail = detailsRef.current[kind];
        selectedColumnRef.current = kind;
        setSelectedColumnKind(kind);
        const scope = getScope(kind);
        scope?.scrollIntoView({
          behavior: "smooth",
          inline: "nearest",
          block: "nearest",
        });
        const cards = getCards(kind);
        const scroller = getScroller(kind);
        let selected: number | null = null;
        if (detail) {
          if (
            detail.focusedPostId != null &&
            cards.some(
              (card) => Number(card.dataset.postId) === detail.focusedPostId,
            )
          ) {
            selected = detail.focusedPostId;
          } else if (cards[0]) {
            selected = Number(cards[0].dataset.postId);
          } else {
            selected = detail.focusedPostId;
          }
        } else {
          const scrollerRect = scroller?.getBoundingClientRect();
          const visible = scrollerRect
            ? cards.find(
                (card) => card.getBoundingClientRect().bottom > scrollerRect.top + 1,
              )
            : cards[0];
          const target = visible ?? cards[0];
          selected = target ? Number(target.dataset.postId) : null;
        }
        setSelectedPostId(selected);
        if (detail && selected != null) setDetailFocus(kind, selected);
        if (selected != null) {
          const card = scroller
            ? Array.from(
                scroller.querySelectorAll<HTMLElement>(
                  ".post-card[data-post-id]",
                ),
              ).find(
                (candidate) =>
                  Number(candidate.dataset.postId) === selected &&
                  isVisibleCard(candidate),
              )
            : undefined;
          card?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      };

      if (event.key === "Escape") {
        if (document.querySelector(".account-hover-card")) return;
        const kind = selectedColumnKind;
        if (kind && detailsRef.current[kind]) {
          event.preventDefault();
          closeDetail(kind);
          return;
        }
        if (selectedPostId !== null) {
          event.preventDefault();
          setSelectedPostId(null);
          return;
        }
      }

      if (event.key === "Backspace") {
        event.preventDefault();
        const kind = selectedColumnKind;
        const detail = kind ? detailsRef.current[kind] : undefined;
        if (kind && detail) {
          const canGoBack =
            detail.target.type === "user" ||
            (detail.focusActive && detail.focusedPostId != null);
          if (canGoBack) closeDetail(kind);
        }
        return;
      }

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
        const kind = selectedColumnKind;
        const detail = detailsRef.current[kind];
        const cards = getCards(kind);
        if (cards.length === 0) return;
        const currentIndex =
          selectedPostId === null
            ? -1
            : cards.findIndex(
                (card) => Number(card.dataset.postId) === selectedPostId,
              );
        const nextIndex =
          event.key === "j"
            ? Math.min(currentIndex + 1, cards.length - 1)
            : Math.max(currentIndex - 1, 0);
        const target = cards[nextIndex];
        const id = Number(target.dataset.postId);
        setSelectedPostId(id);
        if (detail) setDetailFocus(kind, id);
        target.scrollIntoView({ behavior: "smooth", block: "nearest" });
        return;
      }

      if (event.key === ".") {
        if (selectedColumnKind === null) return;
        const kind = selectedColumnKind;
        const detail = detailsRef.current[kind];
        if (selectedPostId === null && !detail) return;
        event.preventDefault();
        const cards = getCards(kind);
        const firstId = cards[0] ? Number(cards[0].dataset.postId) : null;
        setSelectedPostId(firstId);
        if (detail && firstId != null) setDetailFocus(kind, firstId);
        getScroller(kind)?.scrollTo({ top: 0, behavior: "smooth" });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    columns,
    selectedColumnKind,
    selectedPostId,
    closeDetail,
    setDetailFocus,
  ]);

  useEffect(() => {
    if (selectedPostId == null || !selectedColumnKind) return;
    const scope = deckRef.current?.querySelector<HTMLElement>(
      `[data-column-slot="${selectedColumnKind}"]`,
    );
    const scroller =
      scope?.querySelector<HTMLElement>(".deck-column-detail-body") ??
      scope?.querySelector<HTMLElement>(".deck-column-posts");
    const card = scroller
      ? Array.from(
          scroller.querySelectorAll<HTMLElement>(".post-card[data-post-id]"),
        ).find(
          (candidate) =>
            Number(candidate.dataset.postId) === selectedPostId &&
            isVisibleCard(candidate),
        )
      : undefined;
    card?.scrollIntoView({ block: "nearest" });
  }, [selectedPostId, selectedColumnKind, details]);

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
  const redirectToHome = !authLoading && !user;

  useEffect(() => {
    if (redirectToHome) router.replace("/");
  }, [redirectToHome, router]);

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
    const applyColumns = (nextColumns: DeckColumnConfig[]) => {
      columnsRef.current = nextColumns;
      setColumns(nextColumns);
      const keys = new Set(nextColumns.map((column) => column.id));
      const current = detailsRef.current;
      const pruned: DeckDetailMap = {};
      let changed = false;
      for (const key of Object.keys(current) as string[]) {
        const detail = current[key];
        if (detail && keys.has(key)) pruned[key] = detail;
        else changed = true;
      }
      if (changed) {
        detailsRef.current = pruned;
        setDetails(pruned);
        const focus =
          selectedColumnRef.current && keys.has(selectedColumnRef.current)
            ? selectedColumnRef.current
            : null;
        updateDeckUrl(pruned, focus, "replace");
        if (!focus) {
          selectedColumnRef.current = null;
          setSelectedColumnKind(null);
          setSelectedPostId(null);
        }
      }
      setColumnsLoaded(true);
    };
    api
      .getDeckLayout()
      .then((data) => {
        if (cancelled) return;
        if (data.configured) {
          applyColumns(normalizeColumns(data.columns));
        } else {
          const local = loadColumns();
          applyColumns(local);
          if (local.length) api.saveDeckLayout(local).catch(() => {});
        }
      })
      .catch(() => {
        if (!cancelled) applyColumns(loadColumns());
      });
    return () => {
      cancelled = true;
    };
  }, [userId, updateDeckUrl]);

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
      `[data-column-slot="${kind}"]`,
    );
    target?.scrollIntoView({
      behavior: "smooth",
      inline: "nearest",
      block: "nearest",
    });
  }, [columns]);

  const saveColumns = (next: DeckColumnConfig[]) => {
    columnsRef.current = next;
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

  const removeColumn = (id: string) => {
    const next = columnsRef.current.filter((column) => column.id !== id);
    if (selectedColumnRef.current === id) {
      selectedColumnRef.current = null;
      setSelectedColumnKind(null);
      setSelectedPostId(null);
    }
    const current = detailsRef.current;
    if (current[id]) {
      const nextDetails = { ...current };
      delete nextDetails[id];
      detailsRef.current = nextDetails;
      setDetails(nextDetails);
      updateDeckUrl(nextDetails, selectedColumnRef.current, "replace");
    }
    saveColumns(next);
  };

  const updateColumn = (id: string, patch: Partial<DeckColumnConfig>) => {
    const next = columnsRef.current.map((column) =>
      column.id === id ? { ...column, ...patch } : column,
    );
    saveColumns(next);
  };

  const addColumn = (kind: ColumnKind, value = "") => {
    const column: DeckColumnConfig = { kind, id: createColumnId(kind) };
    if (kind === "search") {
      const query = value.trim();
      if (!query) return;
      column.query = query;
    } else if (kind === "tag") {
      const tag = value.trim().replace(/^#+/, "").toLowerCase();
      if (!tag) return;
      column.tag = tag;
    }
    saveColumns([...columnsRef.current, column]);
    setAddKind(null);
    setAddValue("");
  };

  const addListColumn = (list: ListData) => {
    if (columnsRef.current.some((column) => column.kind === "list" && column.listId === list.id)) {
      setAddKind(null);
      setAddValue("");
      return;
    }
    const column: DeckColumnConfig = {
      kind: "list",
      id: createColumnId("list"),
      listId: list.id,
      listTitle: list.title,
    };
    saveColumns([...columnsRef.current, column]);
    setAddKind(null);
    setAddValue("");
  };

  const availableListChoices = deckLists.filter(
    (list) => !columns.some((column) => column.kind === "list" && column.listId === list.id),
  );

  const toggleColumn = (kind: ColumnKind) => {
    if (kind === "search" || kind === "tag" || kind === "list") {
      setAddKind((prev) => (prev === kind ? null : kind));
      setAddValue("");
      return;
    }
    const existing = columnsRef.current.find((column) => column.kind === kind);
    if (existing) {
      removeColumn(existing.id);
    } else {
      addColumn(kind);
    }
  };

  const moveColumn = (kind: string, delta: number) => {
    const index = columnsRef.current.findIndex((column) => column.id === kind);
    const nextIndex = index + delta;
    if (index < 0 || nextIndex < 0 || nextIndex >= columnsRef.current.length) return;
    const next = [...columnsRef.current];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    pendingScrollRef.current = kind;
    saveColumns(next);
  };

  const reorderColumn = (from: string, to: string) => {
    if (from === to) return;
    const fromIndex = columnsRef.current.findIndex((column) => column.id === from);
    const toIndex = columnsRef.current.findIndex((column) => column.id === to);
    if (fromIndex < 0 || toIndex < 0) return;
    const next = [...columnsRef.current];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    pendingScrollRef.current = from;
    saveColumns(next);
  };

  return (
    <div className="deck-page">
      {redirectToSingle ? (
        <p className="empty-state">단일 칼럼으로 전환 중...</p>
      ) : authLoading ? (
        <p className="empty-state">로딩 중...</p>
      ) : !user ? null : columns.length === 0 ? (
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
            const label = columnLabel(config);
            const frame: DeckFrameBase = {
              kind: config.id,
              label,
              icon: def.icon,
              draggingKind,
              onDragStart: () => setDraggingKind(config.id),
              onDragEnd: () => setDraggingKind(null),
              onDropColumn: () => {
                if (draggingKind && draggingKind !== config.id) {
                  reorderColumn(draggingKind, config.id);
                }
                setDraggingKind(null);
              },
              canMoveLeft: index > 0,
              canMoveRight: index < columns.length - 1,
              onMoveLeft: () => moveColumn(config.id, -1),
              onMoveRight: () => moveColumn(config.id, 1),
              onRemove: () => removeColumn(config.id),
            };
            const detail = details[config.id];
            const listSelectedPostId =
              selectedColumnKind === config.id && !detail ? selectedPostId : null;
            const openListPost = (post: PostData) =>
              openPostInColumn(config.id, post, false);

            let columnNode;
            if (isTimelineKind(config.kind)) {
              columnNode = (
                <TimelineColumn
                  key={config.id}
                  kind={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  viewerId={user?.id ?? null}
                  selectedPostId={listSelectedPostId}
                  onOpenPost={openListPost}
                />
              );
            } else if (config.kind === "list" && config.listId) {
              columnNode = (
                <ListColumn
                  key={config.id}
                  listId={config.listId}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  viewerId={user?.id ?? null}
                  selectedPostId={listSelectedPostId}
                  onOpenPost={openListPost}
                />
              );
            } else if (config.kind === "bookmarks" || config.kind === "favorites") {
              columnNode = (
                <ListingColumn
                  key={config.id}
                  kind={config.kind}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  selectedPostId={listSelectedPostId}
                  onOpenPost={openListPost}
                />
              );
            } else if (config.kind === "notifications") {
              columnNode = (
                <NotificationsColumn
                  key={config.id}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  selectedPostId={listSelectedPostId}
                  onOpenPost={openListPost}
                />
              );
            } else if (config.kind === "search") {
              columnNode = (
                <SearchColumn
                  key={config.id}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  selectedPostId={listSelectedPostId}
                  onOpenPost={openListPost}
                  initialQuery={config.query ?? ""}
                  onQueryChange={(query) => updateColumn(config.id, { query })}
                />
              );
            } else {
              columnNode = (
                <TagColumn
                  key={config.id}
                  tag={config.tag}
                  frame={frame}
                  globalRefresh={globalRefresh}
                  onTagChange={(tag) => updateColumn(config.id, { tag })}
                  selectedPostId={listSelectedPostId}
                  onOpenPost={openListPost}
                />
              );
            }

            return (
              <div
                key={config.id}
                className="deck-column-slot"
                data-column-slot={config.id}
                onPointerDownCapture={(event) => {
                  if (event.button === 0) activateColumn(config.id);
                }}
              >
                <div
                  className={`deck-column-slot-list${detail ? " is-covered" : ""}`}
                  aria-hidden={detail ? true : undefined}
                >
                  {columnNode}
                </div>
                {detail && (
                  <div className="deck-column-slot-detail">
                    <DeckDetailColumn
                      kind={config.id}
                      sourceLabel={label}
                      detail={detail}
                      active={selectedColumnKind === config.id}
                      onBack={() => closeDetail(config.id)}
                      onOpenPost={(post) =>
                        openPostInColumn(config.id, post, true)
                      }
                      onClearFocus={() => clearDetailFocus(config.id)}
                    />
                  </div>
                )}
              </div>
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
                  const count = columns.filter((c) => c.kind === def.kind).length;
                  const addable = def.kind === "search" || def.kind === "tag" || def.kind === "list";
                  const active = !addable && count > 0;
                  const adding = addKind === def.kind;
                  return (
                    <Fragment key={def.kind}>
                      {addable &&
                        columns
                          .filter((column) => column.kind === def.kind)
                          .map((column) => (
                            <button
                              key={column.id}
                              type="button"
                              className="btn btn-small btn-primary deck-controls-column-btn"
                              onClick={() => removeColumn(column.id)}
                              title={`${columnLabel(column)} 칼럼 닫기`}
                              aria-label={`${columnLabel(column)} 칼럼 닫기`}
                            >
                              <Icon name={def.icon} size={14} />
                              {columnDetailLabel(column)}
                              <Icon name="x" size={12} />
                            </button>
                          ))}
                      <div className={`deck-controls-group${adding ? " is-expanded" : ""}`}>
                        <button
                          type="button"
                          className={`btn btn-small ${active ? "btn-primary" : "btn-outline"}`}
                          onClick={() => toggleColumn(def.kind)}
                          title={
                            addable
                              ? `${def.label} 칼럼 추가`
                              : active
                                ? `${def.label} 칼럼 닫기`
                                : `${def.label} 칼럼 열기`
                          }
                        >
                          <Icon name={def.icon} size={14} />
                          {def.label}
                        </button>
                        {adding && (def.kind === "list" ? (
                          <div className="deck-controls-add">
                            {availableListChoices.length > 0 ? (
                              <>
                                <select
                                  className="cw-input deck-controls-add-input"
                                  value={addValue || String(availableListChoices[0].id)}
                                  onChange={(event) => setAddValue(event.target.value)}
                                  aria-label="리스트 선택"
                                >
                                  {availableListChoices.map((list) => (
                                    <option key={list.id} value={list.id}>
                                      {list.title}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-small btn-primary"
                                  onClick={() => {
                                    const selectedId = Number(addValue || availableListChoices[0].id);
                                    const selected = availableListChoices.find((list) => list.id === selectedId);
                                    if (selected) addListColumn(selected);
                                  }}
                                >
                                  추가
                                </button>
                              </>
                            ) : (
                              <span className="deck-controls-empty">
                                {deckLists.length === 0 ? "리스트가 없습니다. " : "추가할 리스트가 없습니다. "}
                                <Link href="/lists">리스트 관리</Link>
                              </span>
                            )}
                            <button
                              type="button"
                              className="btn btn-small btn-outline"
                              onClick={() => {
                                setAddKind(null);
                                setAddValue("");
                              }}
                            >
                              취소
                            </button>
                          </div>
                        ) : (
                          <form
                            className="deck-controls-add"
                            onSubmit={(event) => {
                              event.preventDefault();
                              addColumn(def.kind, addValue);
                            }}
                          >
                            <input
                              autoFocus
                              className="cw-input deck-controls-add-input"
                              value={addValue}
                              onChange={(event) => setAddValue(event.target.value)}
                              placeholder={def.kind === "search" ? "검색어" : "태그"}
                              aria-label={def.kind === "search" ? "검색어" : "태그"}
                            />
                            <button type="submit" className="btn btn-small btn-primary">
                              추가
                            </button>
                          </form>
                        ))}
                      </div>
                    </Fragment>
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
