import { storageGet } from "@/lib/storage";

export const COLUMN_DEFS = [
  { kind: "home", label: "홈", icon: "home" },
  { kind: "social", label: "소셜", icon: "users" },
  { kind: "local", label: "로컬", icon: "buildings" },
  { kind: "federated", label: "연합", icon: "globe" },
  { kind: "notifications", label: "알림", icon: "bell_solid" },
  { kind: "search", label: "검색", icon: "search" },
  { kind: "tag", label: "태그", icon: "tag" },
  { kind: "bookmarks", label: "북마크", icon: "bookmark_solid" },
  { kind: "favorites", label: "즐겨찾기", icon: "star_filled" },
  { kind: "list", label: "리스트", icon: "list" },
] as const;

export type ColumnKind = (typeof COLUMN_DEFS)[number]["kind"];
export type TimelineKind = "home" | "social" | "local" | "federated";
export type ListingKind = "bookmarks" | "favorites";

export interface DeckColumnConfig {
  kind: ColumnKind;
  id: string;
  tag?: string;
  query?: string;
  listId?: number;
  listTitle?: string;
}

export interface DeckFrameBase {
  kind: string;
  label: string;
  icon: string;
  draggingKind: string | null;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDropColumn: () => void;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onRemove: () => void;
}

export const DEFAULT_COLUMNS: DeckColumnConfig[] = [];
export const STORAGE_KEY = "writ:deck:columns:v2";
export const LEGACY_STORAGE_KEY = "writ:deck:columns:v1";
export const PAGE_SIZE = 20;

export function isTimelineKind(value: unknown): value is TimelineKind {
  return value === "home" || value === "social" || value === "local" || value === "federated";
}

export function isColumnKind(value: unknown): value is ColumnKind {
  return typeof value === "string" && COLUMN_DEFS.some((def) => def.kind === value);
}

let columnIdSeq = 0;

export function createColumnId(kind: ColumnKind): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  columnIdSeq += 1;
  return `${kind}-${Date.now().toString(36)}-${columnIdSeq.toString(36)}`;
}

export function columnLabel(config: DeckColumnConfig): string {
  if (config.kind === "search") {
    return config.query ? `검색: ${config.query}` : "검색";
  }
  if (config.kind === "tag") {
    return config.tag ? `태그: #${config.tag}` : "태그";
  }
  if (config.kind === "list") {
    return config.listTitle ? `리스트: ${config.listTitle}` : "리스트";
  }
  return COLUMN_DEFS.find((def) => def.kind === config.kind)?.label ?? config.kind;
}

export function columnDetailLabel(config: DeckColumnConfig): string {
  if (config.kind === "search") return config.query || "검색";
  if (config.kind === "tag") return config.tag ? `#${config.tag}` : "태그";
  if (config.kind === "list") return config.listTitle || "리스트";
  return columnLabel(config);
}

function normalizeTag(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^#+/, "").toLowerCase();
}

function normalizeQuery(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

function normalizeId(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, 128);
}

function normalizeListId(value: unknown): number | null {
  const id = typeof value === "number" ? value : Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function normalizeListTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, 100);
}

export function normalizeColumns(raw: unknown): DeckColumnConfig[] {
  if (!Array.isArray(raw)) return [];
  const valid: DeckColumnConfig[] = [];
  const seen = new Set<string>();
  const seenListIds = new Set<number>();
  for (const item of raw) {
    let kind: unknown;
    let rawId: unknown;
    let rawTag: unknown;
    let rawQuery: unknown;
    let rawListId: unknown;
    let rawListTitle: unknown;
    if (typeof item === "string") {
      kind = item;
    } else if (item && typeof item === "object" && "kind" in item) {
      const record = item as {
        kind?: unknown;
        id?: unknown;
        tag?: unknown;
        query?: unknown;
        listId?: unknown;
        listTitle?: unknown;
      };
      kind = record.kind;
      rawId = record.id;
      rawTag = record.tag;
      rawQuery = record.query;
      rawListId = record.listId;
      rawListTitle = record.listTitle;
    } else {
      continue;
    }
    if (!isColumnKind(kind)) continue;

    let id = normalizeId(rawId);
    if (!id) id = seen.has(kind) ? createColumnId(kind) : kind;
    else if (seen.has(id)) id = createColumnId(kind);
    seen.add(id);

    if (kind === "tag") {
      const tag = normalizeTag(rawTag);
      valid.push(tag ? { kind, id, tag } : { kind, id });
    } else if (kind === "search") {
      const query = normalizeQuery(rawQuery);
      valid.push(query ? { kind, id, query } : { kind, id });
    } else if (kind === "list") {
      const listId = normalizeListId(rawListId);
      if (listId === null || seenListIds.has(listId)) continue;
      seenListIds.add(listId);
      valid.push({ kind, id, listId, listTitle: normalizeListTitle(rawListTitle) });
    } else {
      valid.push({ kind, id });
    }
  }
  return valid;
}

export function loadColumns(): DeckColumnConfig[] {
  const raw = storageGet(STORAGE_KEY);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = normalizeColumns(parsed);
        if (valid.length || parsed.length === 0) return valid;
      }
    } catch {
      // fall through to legacy/default
    }
  }

  const legacy = storageGet(LEGACY_STORAGE_KEY);
  if (legacy) {
    try {
      const parsed: unknown = JSON.parse(legacy);
      if (Array.isArray(parsed)) {
        const valid = normalizeColumns(parsed);
        if (valid.length) return valid;
      }
    } catch {
      // fall through to default
    }
  }

  return DEFAULT_COLUMNS;
}
