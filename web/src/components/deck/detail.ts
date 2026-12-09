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

export type DeckDetailMap = Partial<Record<string, DeckDetailState>>;

const DETAILS_PARAM = "details";
const FOCUS_PARAM = "focus";

export function sameDetailTarget(a: DeckDetailTarget | null | undefined, b: DeckDetailTarget | null | undefined): boolean {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === "post" && b.type === "post") return a.postId === b.postId;
  if (a.type === "user" && b.type === "user") return a.username === b.username;
  return false;
}

export function serializeDeckDetails(details: DeckDetailMap): string {
  return (Object.entries(details) as [string, DeckDetailState | undefined][])
    .filter(([, detail]) => !!detail)
    .map(([key, detail]) => {
      const target = detail!.target;
      const value = target.type === "post" ? `p:${target.postId}` : `u:${encodeURIComponent(target.username)}`;
      return `${encodeURIComponent(key)}:${value}`;
    })
    .join(",");
}

export function parseDeckDetails(search: string): { details: DeckDetailMap; focus: string | null } {
  const params = new URLSearchParams(search);
  const details: DeckDetailMap = {};
  const raw = params.get(DETAILS_PARAM);
  if (raw) {
    for (const part of raw.split(",")) {
      const [rawKey, type, ...valueParts] = part.split(":");
      if (!rawKey) continue;
      let key = rawKey;
      try {
        key = decodeURIComponent(rawKey);
      } catch {
        // Keep the raw key when it is not valid percent encoding.
      }
      if (!key) continue;
      const value = valueParts.join(":");
      if (type === "p") {
        const postId = Number(value);
        if (!Number.isInteger(postId) || postId <= 0) continue;
        details[key] = {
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
        details[key] = {
          target: { type: "user", username },
          originPostId: null,
          focusedPostId: null,
          focusActive: true,
        };
      }
    }
  }
  const focusValue = params.get(FOCUS_PARAM);
  let focus = focusValue;
  try {
    focus = focusValue ? decodeURIComponent(focusValue) : null;
  } catch {
    // Keep the raw value when it is not valid percent encoding.
  }
  return { details, focus: focus || null };
}

export function buildDeckUrl(details: DeckDetailMap, focus: string | null): string {
  const serialized = serializeDeckDetails(details);
  const params = new URLSearchParams();
  if (serialized) {
    params.set(DETAILS_PARAM, serialized);
    if (focus) params.set(FOCUS_PARAM, focus);
  }
  const query = params.toString();
  return query ? `/deck?${query}` : "/deck";
}
