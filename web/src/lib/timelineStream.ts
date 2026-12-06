"use client";

type Handler = (raw: string) => void;

interface StreamEntry {
  es: EventSource;
  handlers: Set<Handler>;
}

const streams = new Map<string, StreamEntry>();

export function onTimelineStream(type: string, handler: Handler): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") {
    return () => {};
  }

  let entry = streams.get(type);
  if (!entry) {
    const es = new EventSource(`/api/timeline/stream?type=${encodeURIComponent(type)}`);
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
    streams.set(type, entry);
  }

  entry.handlers.add(handler);
  const current = entry;
  return () => {
    current.handlers.delete(handler);
    if (current.handlers.size === 0) {
      current.es.close();
      streams.delete(type);
    }
  };
}
