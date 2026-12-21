"use client";
import { useState, useEffect } from "react";
import { storageGet, storageRemove, storageSet } from "@/lib/storage";

export interface CustomEmojiRaw {
  keyword: string;
  file_name: string;
  url: string;
  aliases: string[];
}

export interface CustomEmoji {
  id?: number;
  keyword: string;
  file_name: string;
  category?: string;
  aliases?: string[];
  url: string;
}

declare global {
  interface Window {
    __emojiCache?: CustomEmoji[];
    __emojiMap?: Record<string, string | undefined>;
  }
}

export function injectEmojis(list: CustomEmojiRaw[]) {
  if (!cache) cache = window.__emojiCache ? [...window.__emojiCache] : [];
  let changed = false;
  if (!window.__emojiMap) {
    window.__emojiMap = {};
  }
  const emojiMap = window.__emojiMap;

  for (const e of list) {
    if (!e.keyword) continue;
    // 기존 캐시에 있는지 확인
    const existing = cache.find((c) => c.keyword === e.keyword);
    if (!existing) {
      cache.push({ ...e, category: "remote" });
      changed = true;
    }
    // 같은 키워드가 이미 전역 캐시에 있으면 이 글의 도메인 이모지로 덮어쓰지 않는다.
    // (다른 서버 글의 렌더링을 오염시키지 않도록. 글별 이모지는 PostCard가
    //  _emojis를 우선 병합해 해결한다.)

    // map도 항상 최신으로 갱신
    if (e.url && emojiMap[e.keyword] !== e.url && emojiMap[e.keyword] === undefined) {
      emojiMap[e.keyword] = e.url;
      changed = true;
    }
  }

  if (changed && typeof window !== "undefined") {
    cache = [...cache];
    window.__emojiCache = cache;
    window.dispatchEvent(new CustomEvent("emojichange", { detail: cache }));
    _emojiSubscribers.forEach(fn => fn(cache as CustomEmoji[]));
    _versionListeners.forEach(fn => fn());
  }
}

let cache: CustomEmoji[] | null = null;
let fetchPromise: Promise<CustomEmoji[]> | null = null;
let cacheTs = 0;
// injectEmojis는 원격 글의 이모지만 먼저 캐시에 넣을 수 있다. 이 상태를
// "전체 목록 로드 완료"로 취급하면 로컬 커스텀 이모지가 영원히 누락된다.
let cacheLoaded = false;

function mergeInjectedEmojis(base: CustomEmoji[], extra: CustomEmoji[] | null | undefined): CustomEmoji[] {
  if (!Array.isArray(extra) || extra.length === 0) return base;
  const known = new Set(base.map((e) => e.keyword));
  for (const e of extra) {
    if (e && e.keyword && e.url && !known.has(e.keyword)) {
      base.push({ ...e, category: e.category || "remote" });
      known.add(e.keyword);
    }
  }
  return base;
}

export async function getCustomEmojis(): Promise<CustomEmoji[]> {
  // 메모리 캐시가 전체 목록까지 로드된 경우에만 localStorage를 다시 읽지 않는다.
  // PostCard가 여러 장 마운트될 때 큰 JSON 문자열을 카드마다 getItem하는 비용을 막는다.
  if (cache !== null && cacheLoaded) return cache;
  const storedTs = parseInt(storageGet("emoji_cache_ts") || "0", 10);
  const stored = storageGet("emoji_cache");
  if (storedTs > cacheTs && stored) {
    try {
      const parsed: CustomEmoji[] = JSON.parse(stored);
      const prev = cache || (typeof window !== "undefined" ? window.__emojiCache : undefined);
      cache = mergeInjectedEmojis(parsed, prev);
      cacheTs = storedTs;
      cacheLoaded = true;
      if (typeof window !== "undefined") window.__emojiCache = cache;
      return cache;
    } catch {}
  }
  if (cache !== null && cacheLoaded) return cache;
  if (fetchPromise) return fetchPromise;
  fetchPromise = (async () => {
    let server: CustomEmoji[] = [];
    try {
      const res = await fetch(`/api/emojis?limit=9999&offset=0`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        server = data.emojis || [];
      }
    } catch {}
    // 서버 목록으로 덮어쓰면 injectEmojis로 주입된 원격 이모지가 사라져
    // 표시 이름 이모지가 렌더링됐다 풀렸다 하는 문제가 생김. 원격 이모지를 보존한다.
    const prev = cache || (typeof window !== "undefined" ? window.__emojiCache : undefined);
    cache = mergeInjectedEmojis(server, prev);
    if (typeof window !== "undefined") window.__emojiCache = cache;
    cacheLoaded = true;
    fetchPromise = null;
    cacheTs = Date.now();
    storageSet("emoji_cache", JSON.stringify(cache));
    storageSet("emoji_cache_ts", String(cacheTs));
    return cache as CustomEmoji[];
  })();
  return fetchPromise;
}

export function invalidateEmojiCache() {
  cache = null;
  cacheLoaded = false;
  fetchPromise = null;
  storageRemove("emoji_cache");
  storageSet("emoji_cache_ts", Date.now().toString());
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("emojichange"));
  }
  getCustomEmojis().then(list => {
    _emojiSubscribers.forEach(fn => fn(list));
    _versionListeners.forEach(fn => fn());
  });
}

const _emojiSubscribers: Set<(emojis: CustomEmoji[]) => void> = new Set();

export function subscribeEmojis(cb: (emojis: CustomEmoji[]) => void): () => void {
  // 이미 캐시가 있으면 마운트 직후 바로 전달
  if (cache) { 
    cb(cache); 
  }
  _emojiSubscribers.add(cb);
  // 캐시가 아직 없다면 비동기로 가져온 뒤, 모든 구독자에게 전파!
  if (!cache) {
    getCustomEmojis().then(list => {
      const freshList = [...list];
      _emojiSubscribers.forEach(fn => fn(freshList));
      _versionListeners.forEach(fn => fn());
    });
  }
  return () => { _emojiSubscribers.delete(cb); };
}

const _versionListeners = new Set<() => void>();

function currentEmojiCache(): CustomEmoji[] | null {
  if (cache !== null) return cache;
  if (typeof window !== "undefined" && window.__emojiCache) {
    cache = window.__emojiCache;
    return cache;
  }
  return null;
}

export function useEmojiList(): CustomEmoji[] {
  const [emojis, setEmojis] = useState<CustomEmoji[]>(() => currentEmojiCache() || []);

  useEffect(() => {
    const handler = () => setEmojis(currentEmojiCache() || []);
    _versionListeners.add(handler);

    // 이미 메모리/전역 캐시가 있으면 카드마다 getCustomEmojis()를 다시 부르지 않는다.
    if (currentEmojiCache() === null) {
      getCustomEmojis().then(list => setEmojis(list));
    }

    return () => { _versionListeners.delete(handler); };
  }, []);

  return emojis;
}

/** 글별 리액션 이모지(응답자 도메인 기준)를 렌더링 목록 앞에 붙인다. */
export function withReactionEmojis(emojis: CustomEmoji[], reactionEmojis?: Record<string, string>, domain = ""): CustomEmoji[] {
  if (!reactionEmojis || Object.keys(reactionEmojis).length === 0) return emojis;
  const result = [...emojis];
  let entries = Object.entries(reactionEmojis);
  if (domain) {
    const matched = entries.find(([key]) => key.endsWith(`@${domain}`));
    if (matched) entries = [matched];
  }
  for (const [key, url] of entries) {
    if (!key || !url) continue;
    const keyword = key.startsWith(":") && key.endsWith(":") ? key.slice(1, -1) : key.split("@")[0];
    const idx = result.findIndex(e => e.keyword.toLowerCase() === keyword.toLowerCase());
    const entry: CustomEmoji = { keyword, file_name: "", url, aliases: [], category: "remote" };
    if (idx >= 0) result[idx] = entry;
    else result.unshift(entry);
  }
  return result;
}

export function renderReaction(reaction: string, emojis: CustomEmoji[], size?: number): string {
  const escaped = reaction.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return renderCustomEmojis(escaped, emojis, size);
}

type RenderData = { re: RegExp | null; emojiByKeyword: Map<string, CustomEmoji> };

const renderCache = new WeakMap<CustomEmoji[], RenderData>();
const emojiMapCache = new WeakMap<CustomEmoji[], {
  all: Record<string, string>;
  local: Record<string, string>;
}>();

/** 목록 배열이 같으면 keyword→URL 맵도 재사용한다. 카드마다 전체 목록을 순회하지 않는다. */
export function getEmojiUrlMaps(emojis: CustomEmoji[]): {
  all: Record<string, string>;
  local: Record<string, string>;
} {
  const cached = emojiMapCache.get(emojis);
  if (cached) return cached;
  const all: Record<string, string> = {};
  const local: Record<string, string> = {};
  for (const e of emojis) {
    if (!e.keyword || !e.url) continue;
    all[e.keyword] = e.url;
    if (e.url.includes("/emojis/local/")) local[e.keyword] = e.url;
  }
  const data = { all, local };
  emojiMapCache.set(emojis, data);
  return data;
}
// 글마다 새 배열(도메인별 _emojis 병합)이 만들어져도, 실제 이모지 목록이 같으면
// 정규식을 다시 컴파일하지 않도록 내용 기반 캐시를 하나 더 둔다.
const renderCacheByKey = new Map<string, RenderData>();
const RENDER_KEY_CACHE_MAX = 64;

function normalizeEmoji(e: CustomEmoji): CustomEmoji | null {
  if (!e || !e.keyword || !e.url) return null;
  const safeUrl = e.url.replace(/"/g, "%22").replace(/</g, "%3C").replace(/>/g, "%3E");
  if (!safeUrl.startsWith("https:") && !safeUrl.startsWith("/")) return null;
  return { ...e, url: safeUrl };
}

function getRenderData(emojis: CustomEmoji[]): RenderData {
  const cached = renderCache.get(emojis);
  if (cached) return cached;

  const seen = new Set<string>();
  const uniq: CustomEmoji[] = [];
  for (const raw of emojis) {
    const e = normalizeEmoji(raw);
    if (!e) continue;
    const lowerKw = e.keyword.toLowerCase();
    if (seen.has(lowerKw)) continue;
    seen.add(lowerKw);
    uniq.push(e);
  }
  uniq.sort((a, b) => b.keyword.length - a.keyword.length);

  const key = uniq.map(e => `${e.keyword.toLowerCase()}\x1f${e.url}`).join("\x1e");
  const byKey = renderCacheByKey.get(key);
  if (byKey) {
    renderCache.set(emojis, byKey);
    return byKey;
  }

  const parts: string[] = [];
  const emojiByKeyword = new Map<string, CustomEmoji>();
  for (const e of uniq) {
    parts.push(e.keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    emojiByKeyword.set(e.keyword.toLowerCase(), e);
  }
  const data: RenderData = {
    re: parts.length > 0 ? new RegExp(`:(${parts.join("|")}):`, "gi") : null,
    emojiByKeyword,
  };
  renderCache.set(emojis, data);
  if (renderCacheByKey.size >= RENDER_KEY_CACHE_MAX) renderCacheByKey.clear();
  renderCacheByKey.set(key, data);
  return data;
}

function replaceWithData(
  html: string,
  data: RenderData,
  overrides: Map<string, CustomEmoji> | null,
  sz: number,
): string {
  const { re, emojiByKeyword } = data;
  if (!re) return html;
  return html.replace(re, (match, kw: string) => {
    const emoji = overrides?.get(kw.toLowerCase()) || emojiByKeyword.get(kw.toLowerCase());
    if (!emoji) return match;
    const kwAttr = emoji.keyword.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<img src="${emoji.url}" alt=":${kwAttr}:" title=":${kwAttr}:" class="custom-emoji" width="${sz}" height="${sz}" style="width:${sz}px;height:${sz}px;vertical-align:middle;display:inline-block;object-fit:contain">`;
  });
}

export function renderCustomEmojis(html: string, emojis: CustomEmoji[], size?: number): string {
  if (!html || !emojis || emojis.length === 0) return html;
  return replaceWithData(html, getRenderData(emojis), null, size ?? 33);
}

/**
 * 기본 이모지 목록의 정규식/인덱스는 재사용하고, 글별 도메인 이모지만
 * override로 얹어 렌더링한다. 글마다 전체 목록을 병합/재컴파일하지 않는다.
 */
export function renderCustomEmojisWithOverrides(
  html: string,
  baseEmojis: CustomEmoji[],
  overrides?: CustomEmoji[] | null,
  size?: number,
): string {
  if (!html) return html;
  if (!overrides || overrides.length === 0) {
    return renderCustomEmojis(html, baseEmojis, size);
  }
  const baseData = getRenderData(baseEmojis);
  const overrideMap = new Map<string, CustomEmoji>();
  const extras: CustomEmoji[] = [];
  for (const raw of overrides) {
    const e = normalizeEmoji(raw);
    if (!e) continue;
    const kw = e.keyword.toLowerCase();
    overrideMap.set(kw, e);
    if (!baseData.emojiByKeyword.has(kw)) extras.push(e);
  }
  if (overrideMap.size === 0) return renderCustomEmojis(html, baseEmojis, size);
  const sz = size ?? 33;
  let result = replaceWithData(html, baseData, overrideMap, sz);
  if (extras.length > 0) result = renderCustomEmojis(result, extras, sz);
  return result;
}
