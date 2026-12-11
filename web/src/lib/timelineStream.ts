"use client";

type Handler = (raw: string) => void;

interface StreamEntry {
  es: EventSource;
  handlers: Set<Handler>;
}

const streams = new Map<string, StreamEntry>();

export function onTimelineStream(type: string, handler: Handler, listId?: number): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") {
    return () => {};
  }

  const key = listId != null ? `${type}:${listId}` : type;
  let entry = streams.get(key);
  if (!entry) {
    const params = new URLSearchParams({ type });
    if (listId != null) params.set("list_id", String(listId));
    const es = new EventSource(`/api/timeline/stream?${params.toString()}`);
    const handlers = new Set<Handler>();
    es.onmessage = (event) => {
      for (const fn of handlers) {
        try {
          fn(event.data);
        } catch {
          // 개별 구독자 오류가 다른 구독자에게 영향을 주지 않게 한다.
        }
      }
    };
    entry = { es, handlers };
    streams.set(key, entry);
  }

  entry.handlers.add(handler);
  const current = entry;
  return () => {
    current.handlers.delete(handler);
    if (current.handlers.size === 0) {
      current.es.close();
      streams.delete(key);
    }
  };
}
