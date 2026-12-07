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
] as const;

export type ColumnKind = (typeof COLUMN_DEFS)[number]["kind"];
export type TimelineKind = "home" | "social" | "local" | "federated";
export type ListingKind = "bookmarks" | "favorites";

export interface DeckColumnConfig {
  kind: ColumnKind;
  tag?: string;
}

export interface DeckFrameBase {
  kind: ColumnKind;
  label: string;
  icon: string;
  draggingKind: ColumnKind | null;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDropColumn: () => void;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onRemove: () => void;
  selected?: boolean;
}

export const DEFAULT_COLUMNS: DeckColumnConfig[] = [
  { kind: "home" },
  { kind: "social" },
  { kind: "local" },
  { kind: "federated" },
];
export const STORAGE_KEY = "writ:deck:columns:v2";
export const LEGACY_STORAGE_KEY = "writ:deck:columns:v1";
export const PAGE_SIZE = 20;

export function isTimelineKind(value: unknown): value is TimelineKind {
  return value === "home" || value === "social" || value === "local" || value === "federated";
}

export function isColumnKind(value: unknown): value is ColumnKind {
  return typeof value === "string" && COLUMN_DEFS.some((def) => def.kind === value);
}

export function normalizeColumns(raw: unknown): DeckColumnConfig[] {
  if (!Array.isArray(raw)) return [];
  const valid: DeckColumnConfig[] = [];
  const seen = new Set<ColumnKind>();
  for (const item of raw) {
    if (typeof item === "string") {
      if (isColumnKind(item) && !seen.has(item)) {
        seen.add(item);
        valid.push({ kind: item });
      }
    } else if (item && typeof item === "object" && "kind" in item) {
      const kind = (item as { kind: unknown }).kind;
      if (!isColumnKind(kind) || seen.has(kind)) continue;
      seen.add(kind);
      const tagValue = (item as { tag?: unknown }).tag;
      if (kind === "tag" && typeof tagValue === "string") {
        const tag = tagValue.trim().replace(/^#+/, "").toLowerCase();
        valid.push(tag ? { kind, tag } : { kind });
      } else {
        valid.push({ kind });
      }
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
