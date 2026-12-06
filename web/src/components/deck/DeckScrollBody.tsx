"use client";
import { ReactNode, useEffect, useRef } from "react";

export default function DeckScrollBody({
  loading,
  error,
  isEmpty,
  emptyText,
  hasMore,
  loadingMore,
  onLoadMore,
  onRetry,
  showEnd = true,
  children,
}: {
  loading: boolean;
  error: boolean;
  isEmpty: boolean;
  emptyText: string;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  showEnd?: boolean;
  children: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(loadingMore);

  useEffect(() => {
    loadingRef.current = loadingMore;
  }, [loadingMore]);

  useEffect(() => {
    if (loading && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [loading]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || loadingRef.current || !hasMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 320) {
      loadingRef.current = true;
      onLoadMore();
    }
  };

  return (
    <div className="deck-column-posts" ref={scrollRef} onScroll={handleScroll}>
      {loading ? (
        <p className="empty-state deck-column-state">불러오는 중...</p>
      ) : error ? (
        <div className="empty-state deck-column-state">
          <p>불러오지 못했습니다.</p>
          <button type="button" className="btn btn-small btn-outline" onClick={onRetry}>
            다시 시도
          </button>
        </div>
      ) : isEmpty ? (
        <p className="empty-state deck-column-state">{emptyText}</p>
      ) : (
        <>
          {children}
          {loadingMore && <p className="empty-state deck-column-state">불러오는 중...</p>}
          {!loadingMore && !hasMore && showEnd && <p className="deck-column-end">끝</p>}
        </>
      )}
    </div>
  );
}
