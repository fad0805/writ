import { isColumnKind, type ColumnKind } from "./config";

export type DeckDetailTarget =
  | { type: "post"; postId: number }
  | { type: "user"; username: string };

export interface DeckDetailState {
  target: DeckDetailTarget;
  /** Post that was selected in the column list when the detail was opened. */
  originPostId: number | null;
  /** Focused post inside the detail. */
  focusedPostId: number | null;
  /** Backspace is only allowed while the detail has an active focus. */
  focusActive: boolean;
}

export type DeckDetailMap = Partial<Record<ColumnKind, DeckDetailState>>;

const DETAILS_PARAM = "details";
const FOCUS_PARAM = "focus";

export function sameDetailTarget(a: DeckDetailTarget | null | undefined, b: DeckDetailTarget | null | undefined): boolean {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === "post" && b.type === "post") return a.postId === b.postId;
  if (a.type === "user" && b.type === "user") return a.username === b.username;
  return false;
}

export function serializeDeckDetails(details: DeckDetailMap): string {
  return (Object.entries(details) as [ColumnKind, DeckDetailState | undefined][])
    .filter(([, detail]) => !!detail)
    .map(([kind, detail]) => {
      const target = detail!.target;
      const value = target.type === "post" ? `p:${target.postId}` : `u:${encodeURIComponent(target.username)}`;
      return `${kind}:${value}`;
    })
    .join(",");
}

export function parseDeckDetails(search: string): { details: DeckDetailMap; focus: ColumnKind | null } {
  const params = new URLSearchParams(search);
  const details: DeckDetailMap = {};
  const raw = params.get(DETAILS_PARAM);
  if (raw) {
    for (const part of raw.split(",")) {
      const [kind, type, ...valueParts] = part.split(":");
      if (!isColumnKind(kind)) continue;
      const value = valueParts.join(":");
      if (type === "p") {
        const postId = Number(value);
        if (!Number.isInteger(postId) || postId <= 0) continue;
        details[kind] = {
          target: { type: "post", postId },
          originPostId: postId,
          focusedPostId: postId,
          focusActive: true,
        };
      } else if (type === "u" && value) {
        let username = value;
        try {
          username = decodeURIComponent(value);
        } catch {
          // Keep the raw value when it is not valid percent encoding.
        }
        details[kind] = {
          target: { type: "user", username },
          originPostId: null,
          focusedPostId: null,
          focusActive: true,
        };
      }
    }
  }
  const focusValue = params.get(FOCUS_PARAM);
  const focus = isColumnKind(focusValue) ? focusValue : null;
  return { details, focus };
}

export function buildDeckUrl(details: DeckDetailMap, focus: ColumnKind | null): string {
  const serialized = serializeDeckDetails(details);
  const params = new URLSearchParams();
  if (serialized) {
    params.set(DETAILS_PARAM, serialized);
    if (focus) params.set(FOCUS_PARAM, focus);
  }
  const query = params.toString();
  return query ? `/deck?${query}` : "/deck";
}
