"use client";
import React from "react";
import Link from "next/link";
import { useNow } from "@/hooks/useNow";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function formatPostTime(createdAt: string | null, now: number, detail = false): string {
  if (!createdAt) return "";
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) return "";
  const date = new Date(t);
  const time = date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  const absolute = (withYear: boolean, withTime: boolean) =>
    `${withYear ? `${date.getFullYear()}년 ` : ""}${date.getMonth() + 1}월 ${date.getDate()}일${withTime ? ` ${time}` : ""}`;
  if (detail) return absolute(true, true);
  const diff = Math.max(0, now - t);
  if (diff < MINUTE) return `${Math.floor(diff / 1000)}초 전`;
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}분 전`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}시간 전`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}일 전`;
  return absolute(date.getFullYear() !== new Date(now).getFullYear(), false);
}

function refreshInterval(createdAt: string | null): number {
  if (!createdAt) return 0;
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) return 0;
  const age = Date.now() - t;
  if (age < MINUTE) return 1000;
  if (age < HOUR) return 10_000;
  if (age < DAY) return 60_000;
  return 0;
}

/** 작성 시각만 갱신하는 작은 컴포넌트 — 카드 전체가 다시 렌더링되지 않는다. */
export default React.memo(function PostTime({ createdAt, href, external = false, detail = false }: { createdAt: string | null; href: string; external?: boolean; detail?: boolean }) {
  const interval = refreshInterval(createdAt);
  const now = useNow(interval || 60_000, interval > 0);
  const text = formatPostTime(createdAt, now, detail);
  if (!text) return null;
  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="no-underline" style={{ color: "inherit" }}>
        {text}
      </a>
    );
  }
  return <Link href={href} className="no-underline" style={{ color: "inherit" }}>{text}</Link>;
});
