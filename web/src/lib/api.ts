import { storageGet, storageRemove, storageSet } from "@/lib/storage";

export interface StoredAccount {
  user_id: number;
  username: string;
  display_name: string;
  avatar: string;
}

const ACCOUNTS_KEY = "writ_accounts";
const ACTIVE_ACCOUNT_KEY = "writ_active_account";

export function getStoredAccounts(): StoredAccount[] {
  try {
    const accounts = JSON.parse(storageGet(ACCOUNTS_KEY) || "[]") as StoredAccount[];
    let sanitized = false;
    for (const account of accounts) {
      const legacy = account as unknown as Record<string, unknown>;
      if ("session_token" in legacy) {
        delete legacy.session_token;
        sanitized = true;
      }
    }
    if (sanitized) storageSet(ACCOUNTS_KEY, JSON.stringify(accounts));
    return accounts;
  } catch {
    return [];
  }
}

export function storeAccount(account: StoredAccount): void {
  const accounts = getStoredAccounts();
  const existing = accounts.findIndex(a => a.user_id === account.user_id);
  if (existing >= 0) {
    accounts[existing] = account;
  } else {
    accounts.push(account);
  }
  storageSet(ACCOUNTS_KEY, JSON.stringify(accounts));
}

export function removeStoredAccount(userId: number): void {
  const accounts = getStoredAccounts().filter(a => a.user_id !== userId);
  storageSet(ACCOUNTS_KEY, JSON.stringify(accounts));
  if (getActiveAccountId() === userId) {
    storageRemove(ACTIVE_ACCOUNT_KEY);
  }
}

export function getActiveAccountId(): number | null {
  return Number(storageGet(ACTIVE_ACCOUNT_KEY)) || null;
}

export function setActiveAccountId(userId: number): void {
  storageSet(ACTIVE_ACCOUNT_KEY, String(userId));
}

export function accountSnapshot(): number | null {
  return getActiveAccountId();
}

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : "";
}

export function csrfHeaders(): Record<string, string> {
  const csrf = getCsrfToken();
  return csrf ? { "X-CSRF-Token": csrf } : {};
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const method = (options?.method || "GET").toUpperCase();
    const headers: Record<string, string> = { "Content-Type": "application/json", ...options?.headers as Record<string, string> };
    if (method !== "GET" && method !== "HEAD") {
      const csrf = getCsrfToken();
      if (csrf) headers["X-CSRF-Token"] = csrf;
    }
    const res = await fetch(path, {
      credentials: "include",
      headers,
      ...options,
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || body.error || `HTTP ${res.status}`);
    }
    return res.json();
  } catch (err) {
    if ((err as { name?: string })?.name === "AbortError") {
      throw new Error("요청 시간이 초과되었습니다. 잠시 후 새로고침해 주세요.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function formRequest<T>(path: string, data: Record<string, unknown>, timeoutMs = 15000): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined && v !== null) form.append(k, String(v));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const csrf = getCsrfToken();
    const headers: Record<string, string> = {};
    if (csrf) headers["X-CSRF-Token"] = csrf;
    const res = await fetch(path, {
      method: "POST",
      credentials: "include",
      body: form,
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || body.error || `HTTP ${res.status}`);
    }
    return res.json();
  } catch (err) {
    if ((err as { name?: string })?.name === "AbortError") {
      throw new Error("요청 시간이 초과되었습니다. 잠시 후 새로고침해 주세요.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export interface User {
  id: number;
  username: string;
  created_at?: string | null;
  display_name: string;
  avatar: string;
  header?: string;
  summary: string;
  is_admin: boolean;
  is_remote: boolean;
  is_locked?: boolean;
  is_limited?: boolean;
  is_suspended?: boolean;
  is_frozen?: boolean;
  is_deceased?: boolean;
  email?: string;
  email_verified?: boolean;
  role?: string;
  permissions?: string[];
  default_visibility?: string;
  episode_default_visibility?: string;
  display_handle?: string;
  follow_list_visibility?: string;
  aliases?: string[];
  moved_to?: string;
  pinned_posts?: number[];
  pinned_series?: number[];
  enable_reactions?: boolean;
  post_lifetime?: number;
  post_lifetime_exceptions?: string[];
  remote_url?: string;
  is_sensitive?: boolean;
  show_badge?: boolean;
  deck_mode?: boolean;
}

export interface AccountCardData {
  profile: User;
  total_posts: number;
  followers_count: number;
  following_count: number;
  is_following: boolean;
  is_follow_pending: boolean;
  is_mine: boolean;
  is_follower?: boolean;
  has_pending_follower?: boolean;
  is_muted?: boolean;
  is_blocked?: boolean;
  am_i_blocked?: boolean;
}

export interface PollOption {
  text: string;
  votes_count: number;
}

export interface PollData {
  options: PollOption[];
  expires_at: string | null;
}

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  image: string;
  site_name?: string;
  kind?: "video" | string;
}

export interface PostData {
  id: number;
  number: string;
  ap_id: string;
  url?: string;
  content: string;
  summary: string;
  visibility: string;
  created_at: string | null;
  edited_at?: string | null;
  is_edited?: boolean;
  author: User;
  likes_count: number;
  boosts_count: number;
  replies_count: number;
  liked: boolean;
  boosted: boolean;
  bookmarked: boolean;
  is_mine: boolean;
  is_dm?: boolean;
  is_following_author?: boolean;
  reply_context: ReplyContext | null;
  replies?: PostData[];
  ancestors?: PostData[];
  boosted_by?: User[];
  poll_data?: PollData | null;
  my_vote?: number | null;
  reactions?: Record<string, number>;
  my_reaction?: string | null;
  mentioned_handles?: string[];
  link_preview?: LinkPreview | null;
  media_attachments?: { url: string; type: string; alt?: string }[];
  is_sensitive?: boolean;
  is_deleted?: boolean;
  boost_of_id?: number | null;
  quote_of_id?: number | null;
  quote_of_ap_id?: string;
  quote_hidden?: boolean;
  quote_hidden_url?: string;
  quoted_post?: PostData | null;
  _emojis?: { keyword: string; file_name: string; url: string; aliases: string[] }[];
  /** 도메인별 배지 키(`:shortcode:@domain`, 로컬은 `:shortcode:`) -> 이미지 URL */
  _reaction_emojis?: Record<string, string>;
}

export interface PostEditVersion {
  version: number;
  content: string;
  summary: string;
  visibility: string;
  is_sensitive: boolean;
  created_at: string | null;
  is_current: boolean;
}

export interface ReplyContext {
  id: number;
  number: string;
  content: string;
  author: User;
  visibility: string;
  summary?: string;
  is_sensitive?: boolean;
}

export interface NotificationMetadata {
  target_type: string;
  action: string;
  is_author?: boolean;
  reaction?: string;
  type?: string;
  status?: string;
  job_id?: string;
  size_bytes?: number;
  message?: string;
  novel_id?: number;
  episode_id?: number;
  novel_title?: string;
  report_id?: number;
  target_author?: string;
  target_id?: number;
  target_label?: string;
  reason?: string;
  [key: string]: unknown;
}

export interface NotificationData {
  id: number;
  type: string;
  created_at: string | null;
  is_read: boolean;
  from_user: User | null;
  post: PostData | null;
  metadata: NotificationMetadata;
}

export interface NovelData {
  id: number;
  number: string;
  title: string;
  description: string;
  cover_image: string;
  tags: string;
  status: string;
  is_published: boolean;
  episode_count: number;
  total_views: number;
  visibility: string;
  created_at: string | null;
  updated_at: string | null;
  author: User | null;
  author_id: number;
  is_sensitive?: boolean;
  ap_id?: string;
  remote_url?: string;
  is_remote?: boolean;
}

export interface SearchResults {
  posts: PostData[];
  novels: NovelData[];
  users: User[];
  blocked_domain?: string;
}

export interface TagData {
  id: number;
  name: string;
  name_raw: string;
  url: string;
  following: boolean;
}

export interface TagPageData {
  tag: TagData;
  is_following: boolean;
  posts: PostData[];
  total: number;
  has_more: boolean;
}

export interface ListData {
  id: number;
  title: string;
  replies_policy: string;
  exclusive: boolean;
  member_count: number;
  contains_member?: boolean;
  created_at?: string | null;
}

export interface ListMember extends User {
  show_boosts: boolean;
}

export interface DeckLayoutColumn {
  kind: string;
  id?: string;
  tag?: string;
  query?: string;
  listId?: number;
  listTitle?: string;
}

export interface NoticeData {
  id: number;
  uuid: string;
  novel_id: number;
  title: string;
  content: string;
  is_pinned: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export interface EpisodeData {
  id: number;
  novel_id: number;
  episode_number: number;
  title: string;
  content: string;
  summary: string;
  comment: string;
  audio_url: string;
  view_mode: string;
  comic_view_mode: string;
  image_urls: string[];
  reading_direction: string;
  views: number;
  is_published: boolean;
  page_mode: boolean;
  created_at: string | null;
  updated_at: string | null;
  ap_id?: string;
  remote_url?: string;
  is_remote?: boolean;
}

export interface DeveloperToken {
  id: number;
  access_token: string;
  scopes: string[];
  created_at: string | null;
}

export interface DeveloperApp {
  id: number;
  name: string;
  website: string | null;
  redirect_uri: string;
  redirect_uris: string[];
  scopes: string[];
  client_id: string;
  client_secret: string;
  created_at: string | null;
  tokens: DeveloperToken[];
}

// Auth
export const api = {
  me: () => request<User>("/api/auth/me"),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  // Developer settings
  getDeveloperApps: () => request<{ apps: DeveloperApp[] }>("/api/developer/apps"),
  createDeveloperApp: (data: { client_name: string; website?: string; redirect_uris: string[]; scopes: string[] }) =>
    request<{ app: DeveloperApp }>("/api/developer/apps", { method: "POST", body: JSON.stringify(data) }),
  deleteDeveloperApp: (id: number) =>
    request<{ ok: boolean }>(`/api/developer/apps/${id}`, { method: "DELETE" }),
  createDeveloperToken: (appId: number) =>
    request<{ token: DeveloperToken }>(`/api/developer/apps/${appId}/token`, { method: "POST" }),
  revokeDeveloperToken: (tokenId: number) =>
    request<{ ok: boolean }>(`/api/developer/tokens/${tokenId}`, { method: "DELETE" }),

  // Timeline
  timeline: (type: string = "home", limit: number = 10, cursor?: string | null) =>
    request<{ posts: PostData[]; timeline_type: string; has_more: boolean; cursor?: string | null; _emojis?: { keyword: string; file_name: string; url: string; aliases: string[] }[] }>(
      `/api/timeline/${type}?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
    ),

  // Lists
  getLists: (memberId?: number) =>
    request<{ lists: ListData[] }>(`/api/lists${memberId != null ? `?member_id=${memberId}` : ""}`),
  createList: (title: string) =>
    request<{ list: ListData }>("/api/lists", { method: "POST", body: JSON.stringify({ title }) }),
  updateList: (id: number, title: string) =>
    request<{ list: ListData }>(`/api/lists/${id}/update`, { method: "POST", body: JSON.stringify({ title }) }),
  deleteList: (id: number) =>
    request<{ ok: boolean }>(`/api/lists/${id}/delete`, { method: "POST" }),
  getListMembers: (id: number, limit = 50, offset = 0) =>
    request<{ users: ListMember[]; total: number; has_more: boolean }>(
      `/api/lists/${id}/members?limit=${limit}&offset=${offset}`
    ),
  addListMembers: (id: number, userIds: number[]) =>
    request<{ ok: boolean; added: number }>(`/api/lists/${id}/members`, {
      method: "POST",
      body: JSON.stringify({ user_ids: userIds }),
    }),
  removeListMembers: (id: number, userIds: number[]) =>
    request<{ ok: boolean }>(`/api/lists/${id}/members/remove`, {
      method: "POST",
      body: JSON.stringify({ user_ids: userIds }),
    }),
  updateListMemberBoosts: (id: number, userId: number, showBoosts: boolean) =>
    request<{ ok: boolean; show_boosts: boolean }>(`/api/lists/${id}/members/${userId}/boosts`, {
      method: "POST",
      body: JSON.stringify({ show_boosts: showBoosts }),
    }),
  listTimeline: (id: number, limit = 20, cursor?: string | null) =>
    request<{ posts: PostData[]; timeline_type: string; list_id: number; has_more: boolean; cursor?: string | null; _emojis?: { keyword: string; file_name: string; url: string; aliases: string[] }[] }>(
      `/api/timeline/list/${id}?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
    ),

  // Deck layout
  getDeckLayout: () =>
    request<{ columns: DeckLayoutColumn[]; configured: boolean }>(`/api/deck/layout`),
  saveDeckLayout: (columns: DeckLayoutColumn[]) =>
    request<{ columns: DeckLayoutColumn[] }>(`/api/deck/layout`, {
      method: "POST",
      body: JSON.stringify({ columns }),
    }),

  // Posts
  getPost: (id: number, reply_offset = 0, reply_limit = 5, ancestor_offset = 0, ancestor_limit = 20) =>
    request<PostData & { total_replies: number; has_more_replies: boolean; has_more_ancestors: boolean }>(
      `/api/posts/${id}?reply_offset=${reply_offset}&reply_limit=${reply_limit}&ancestor_offset=${ancestor_offset}&ancestor_limit=${ancestor_limit}`
    ),
  getPostEdits: (id: number) =>
    request<{ post_id: number; edited_at: string | null; versions: PostEditVersion[] }>(
      `/api/posts/${id}/edits`
    ),
  createPost: (data: { content: string; summary?: string; visibility?: string; parent_id?: number; share_url?: string; media_attachments?: string; is_sensitive?: boolean; poll_options?: string; poll_expires_in?: number; link_preview?: string }) =>
    formRequest<PostData>("/api/posts", data, 60000),
  editPost: (id: number, data: { content: string; summary?: string }) =>
    formRequest<PostData>(`/api/posts/${id}/edit`, data, 60000),
  deletePost: (id: number, keepMedia?: boolean) =>
    keepMedia
      ? formRequest<{ ok: boolean }>(`/api/posts/${id}/delete`, { keep_media: true })
      : request<{ ok: boolean }>(`/api/posts/${id}/delete`, { method: "POST" }),
  like: (id: number) => request<{ ok: boolean }>(`/api/posts/${id}/like`, { method: "POST" }),
  unlike: (id: number) => request<{ ok: boolean }>(`/api/posts/${id}/unlike`, { method: "POST" }),
  boost: (id: number) => request<{ ok: boolean }>(`/api/posts/${id}/boost`, { method: "POST" }),
  unboost: (id: number) => request<{ ok: boolean }>(`/api/posts/${id}/unboost`, { method: "POST" }),
  bookmark: (id: number) => request<{ ok: boolean }>(`/api/posts/${id}/bookmark`, { method: "POST" }),
  unbookmark: (id: number) => request<{ ok: boolean }>(`/api/posts/${id}/unbookmark`, { method: "POST" }),
  getBookmarks: (limit = 20, offset = 0) => request<{ posts: PostData[]; has_more: boolean }>(`/api/bookmarks?limit=${limit}&offset=${offset}`),
  getFavorites: (limit = 10, offset = 0) => request<{ posts: PostData[]; has_more: boolean }>(`/api/favorites?limit=${limit}&offset=${offset}`),
  vote: (id: number, option: number) => formRequest<{ ok: boolean; post?: PostData }>(`/api/posts/${id}/vote`, { option }),
  unvote: (id: number) => formRequest<{ ok: boolean }>(`/api/posts/${id}/unvote`, {}),
  refreshPoll: (id: number) => request<{ ok: boolean; post?: PostData }>(`/api/posts/${id}/refresh-poll`, { method: "POST" }),
  react: (id: number, emoji: string) => formRequest<{ ok: boolean }>(`/api/posts/${id}/react`, { emoji }),
  unreact: (id: number) => formRequest<{ ok: boolean }>(`/api/posts/${id}/unreact`, {}),
  reactionUsers: (id: number, emoji: string, domain = "") => request<{ users: User[] }>(`/api/posts/${id}/reaction-users?emoji=${encodeURIComponent(emoji)}${domain ? `&domain=${encodeURIComponent(domain)}` : ""}`),

  // Users
  getAccountCard: (username: string) =>
    request<AccountCardData>(`/api/users/${encodeURIComponent(username)}?limit=0`),
  getProfile: (username: string) =>
    request<{
      profile: User;
      posts: PostData[];
      novels: NovelData[];
      followers: { user: User }[];
      following: { user: User }[];
      followers_count: number;
      following_count: number;
      is_following: boolean;
      is_follow_pending: boolean;
      notify_on_post: boolean;
      has_pending_follower: boolean;
      is_follower: boolean;
      is_mine: boolean;
    }>(`/api/users/${username}`),
  follow: (username: string) => request<{ ok: boolean }>(`/api/users/${username}/follow`, { method: "POST" }),
  unfollow: (username: string) => request<{ ok: boolean }>(`/api/users/${username}/unfollow`, { method: "POST" }),
  toggleNotify: (username: string) => request<{ ok: boolean; notify_on_post: boolean }>(`/api/users/${username}/toggle-notify`, { method: "POST" }),
  toggleBoosts: (username: string) => request<{ ok: boolean; show_boosts: boolean }>(`/api/users/${username}/toggle-boosts`, { method: "POST" }),
  getFollowers: (username: string, limit = 20, offset = 0) => request<{ users: User[]; has_more: boolean; total: number }>(`/api/users/${username}/followers?limit=${limit}&offset=${offset}`),
  getFollowing: (username: string, limit = 20, offset = 0) => request<{ users: User[]; has_more: boolean; total: number }>(`/api/users/${username}/following?limit=${limit}&offset=${offset}`),

  // Notifications
  getNotifications: (filter?: string, limit = 20, offset = 0, mark_read = true) =>
    request<{ notifications: NotificationData[]; has_more: boolean; total: number }>(
      `/api/notifications?limit=${limit}&offset=${offset}&mark_read=${mark_read}${filter ? `&filter_type=${filter}` : ""}`
    ),

  // Novels
  getNovels: (limit = 12, offset = 0, scope: "local" | "federated" = "local") => request<{ novels: NovelData[]; has_more: boolean }>(`/api/series?limit=${limit}&offset=${offset}&scope=${scope}`),
  getMyNovels: (limit = 12, offset = 0) => request<{ novels: NovelData[]; total: number; page: number; pages: number }>(`/api/series/my?limit=${limit}&offset=${offset}`),
  getFollowedNovels: (limit = 12, offset = 0) => request<{ novels: NovelData[]; total: number; page: number; pages: number }>(`/api/series/followed?limit=${limit}&offset=${offset}`),
  getNovel: (id: number, limit = 0, offset = 0) => request<{
    novel: NovelData; episodes: EpisodeData[]; author: User;
    is_mine: boolean; is_following: boolean;
    episodes_total: number; episodes_has_more: boolean;
  }>(`/api/series/${id}?limit=${limit}&offset=${offset}`),
  getNovelEpisodes: (id: number, limit = 20, offset = 0) => request<{
    episodes: EpisodeData[]; total: number; has_more: boolean;
    limit: number; offset: number;
  }>(`/api/series/${id}/episodes?limit=${limit}&offset=${offset}`),
  deleteNovel: (id: number) => request<{ ok: boolean }>(`/api/series/${id}/delete`, { method: "POST" }),
  getEpisode: (id: number, eid: number) => request<{
    episode: EpisodeData; novel: NovelData; is_mine: boolean;
    prev_episode: EpisodeData | null; next_episode: EpisodeData | null;
  }>(`/api/series/${id}/episodes/${eid}`),

  // Notices
  getNotices: (novel_id: number) => request<NoticeData[]>(`/api/series/${novel_id}/notices`),

  // Reports
  report: (target_type: string, target_id: number, reason: string, rule_ids?: number[]) =>
    formRequest<{ ok: boolean; report_id: number }>("/api/reports", { target_type, target_id, reason, rule_ids: rule_ids ? JSON.stringify(rule_ids) : "" }),

  // Tags
  getTag: (tag: string, limit = 20, offset = 0, author?: string) =>
    request<TagPageData>(`/api/tags/${encodeURIComponent(tag)}?limit=${limit}&offset=${offset}${author ? `&author=${encodeURIComponent(author)}` : ""}`),
  getFollowedTags: (target_type: string = "post") =>
    request<{ tags: TagData[] }>(`/api/tags/followed?target_type=${encodeURIComponent(target_type)}`),
  followTag: (tag: string, target_type: string = "post") =>
    request<{ ok: boolean; following: boolean; tag: TagData }>(`/api/tags/${encodeURIComponent(tag)}/follow?target_type=${encodeURIComponent(target_type)}`, { method: "POST" }),
  unfollowTag: (tag: string, target_type: string = "post") =>
    request<{ ok: boolean; following: boolean; tag: TagData }>(`/api/tags/${encodeURIComponent(tag)}/unfollow?target_type=${encodeURIComponent(target_type)}`, { method: "POST" }),

  // Explore
  explore: (limit = 20, offset = 0) => request<{ posts: PostData[]; novels: NovelData[]; has_more: boolean }>(`/api/explore?limit=${limit}&offset=${offset}`),
  search: (q: string, author?: string) => request<SearchResults>(`/api/search?q=${encodeURIComponent(q)}${author ? `&author=${encodeURIComponent(author)}` : ""}`),
  autocomplete: (q: string) => request<{ users: User[] }>(`/api/search/users?q=${encodeURIComponent(q)}`),

  // Auth actions
  login: async (username: string, password: string): Promise<{ ok: boolean; user?: User }> => {
    const params = new URLSearchParams();
    params.append("username", username);
    params.append("password", password);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || body.error || "Login failed");
    }
    const data = await res.json();
    return { ok: true, user: data as User };
  },
  switchAccount: async (targetUserId: number): Promise<{ ok: boolean; user?: User }> => {
    const params = new URLSearchParams();
    params.append("target_user_id", String(targetUserId));
    const csrf = getCsrfToken();
    const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
    if (csrf) headers["X-CSRF-Token"] = csrf;
    const res = await fetch("/api/auth/switch", {
      method: "POST",
      credentials: "include",
      headers,
      body: params,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || body.error || "Account switch failed");
    }
    const data = await res.json();
    return { ok: true, user: data as User };
  },
  register: async (username: string, password: string, email: string, display_name?: string) => {
    const form = new FormData();
    form.append("username", username);
    form.append("password", password);
    form.append("email", email);
    if (display_name) form.append("display_name", display_name);
    const res = await fetch("/api/auth/register", {
      method: "POST",
      credentials: "include",
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || body.error || "Registration failed");
    }
    return res.json();
  },
  verifyEmail: async (token: string) => {
    const form = new FormData();
    form.append("token", token);
    const res = await fetch("/api/auth/verify-email", {
      method: "POST",
      credentials: "include",
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || body.error || "Email verification failed");
    }
    return res.json();
  },
  resendVerification: async (email: string) => {
    const form = new FormData();
    form.append("email", email);
    const res = await fetch("/api/auth/resend-verification", {
      method: "POST",
      credentials: "include",
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || body.error || "Failed to resend verification email");
    }
    return res.json();
  },
  forgotPassword: async (email: string) => {
    const form = new FormData();
    form.append("email", email);
    const res = await fetch("/api/auth/forgot-password", { method: "POST", credentials: "include", body: form });
    if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.detail || "전송 실패"); }
    return res.json();
  },
  resetPassword: async (token: string, password: string) => {
    const form = new FormData();
    form.append("token", token);
    form.append("password", password);
    const res = await fetch("/api/auth/reset-password", { method: "POST", credentials: "include", body: form });
    if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.detail || "리셋 실패"); }
    return res.json();
  },
  fetchLinkPreview: (url: string) =>
    formRequest<LinkPreview>("/api/link-preview", { url }),
};
