"use client";
import { useRef, useEffect, useCallback, ReactNode } from "react";
import Loading from "./Loading";
import { useScrollRoot } from "./ScrollRootContext";

export default function InfiniteScroll({
  hasMore, loadingMore, loadMore, children,
}: {
  hasMore: boolean; loadingMore: boolean; loadMore: () => void; children: ReactNode;
}) {
  const loadMoreRef = useRef(loadMore);
  const hasMoreRef = useRef(hasMore);
  const loadingRef = useRef(loadingMore);
  const scrollRootRef = useScrollRoot();

  const checkNearBottom = useCallback(() => {
    if (loadingRef.current || !hasMoreRef.current) return;
    const el = scrollRootRef
      ? scrollRootRef.current
      : document.querySelector<HTMLElement>(".main-content");
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    if (scrollHeight - scrollTop - clientHeight < 400) {
      loadingRef.current = true;
      loadMoreRef.current();
    }
  }, [scrollRootRef]);

  useEffect(() => {
    loadMoreRef.current = loadMore;
    hasMoreRef.current = hasMore;
    loadingRef.current = loadingMore;
  }, [loadMore, hasMore, loadingMore]);

  useEffect(() => {
    let el: HTMLElement | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let ro: ResizeObserver | null = null;
    const attach = () => {
      el = scrollRootRef
        ? scrollRootRef.current
        : document.querySelector<HTMLElement>(".main-content");
      if (el) {
        el.addEventListener("scroll", checkNearBottom, { passive: true });
        if (typeof ResizeObserver !== "undefined" && !ro) {
          ro = new ResizeObserver(() => checkNearBottom());
          ro.observe(el);
        }
        if (timer) { clearInterval(timer); timer = null; }
      }
    };
    attach();
    if (!el) timer = setInterval(attach, 500);
    return () => {
      if (timer) clearInterval(timer);
      ro?.disconnect();
      el?.removeEventListener("scroll", checkNearBottom);
    };
  }, [checkNearBottom, scrollRootRef]);

  useEffect(() => {
    if (!loadingMore && hasMore) checkNearBottom();
  }, [loadingMore, hasMore, checkNearBottom]);

  return (
    <>
      {children}
      {loadingMore && <Loading text="불러오는 중..." />}
    </>
  );
}
