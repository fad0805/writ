"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type ListData, type ListMember, type User } from "@/lib/api";
import Avatar from "@/components/Avatar";
import Icon from "@/components/Icon";

export default function ListMembersModal({
  list,
  onClose,
  onChanged,
}: {
  list: ListData;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [members, setMembers] = useState<ListMember[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<User[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<Set<number>>(new Set());

  const loadMembers = useCallback(async () => {
    try {
      const data = await api.getListMembers(list.id, 100, 0);
      setMembers(data.users);
      setTotal(data.total);
    } catch {
      setError("멤버를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, [list.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSearching(true);
    const timer = window.setTimeout(() => {
      api
        .autocomplete(q)
        .then((data) => {
          if (!cancelled) setSuggestions(data.users);
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const memberIds = useMemo(() => new Set(members.map((member) => member.id)), [members]);
  const addable = suggestions.filter((user) => !memberIds.has(user.id));

  const withBusy = async (userId: number, action: () => Promise<unknown>) => {
    if (busy.has(userId)) return;
    setBusy((prev) => new Set(prev).add(userId));
    setError("");
    try {
      await action();
      await loadMembers();
      onChanged?.();
    } catch {
      setError("변경에 실패했습니다.");
    } finally {
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    }
  };

  const addMember = (user: User) =>
    withBusy(user.id, () => api.addListMembers(list.id, [user.id]));

  const removeMember = (user: ListMember) =>
    withBusy(user.id, () => api.removeListMembers(list.id, [user.id]));

  const toggleBoosts = (user: ListMember) =>
    withBusy(user.id, () => api.updateListMemberBoosts(list.id, user.id, !user.show_boosts));

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        style={{ width: "min(520px, calc(100vw - 24px))", padding: 20 }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header" style={{ padding: "0 0 12px", border: "none" }}>
          <div>
            <h3 style={{ margin: 0 }}>{list.title}</h3>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
              멤버 {total}명
            </p>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="닫기">
            <Icon name="x" />
          </button>
        </div>

        <div style={{ position: "relative", marginBottom: 14 }}>
          <input
            className="cw-input"
            style={{ width: "100%", marginBottom: 0 }}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="계정 검색"
          />
          {query.trim() && (
            <div className="list-search-results">
              {searching ? (
                <p className="empty-state" style={{ padding: 10 }}>검색 중...</p>
              ) : addable.length === 0 ? (
                <p className="empty-state" style={{ padding: 10 }}>추가할 계정이 없습니다.</p>
              ) : (
                addable.map((user) => (
                  <button
                    key={user.id}
                    type="button"
                    className="list-search-result"
                    disabled={busy.has(user.id)}
                    onClick={() => void addMember(user)}
                  >
                    <Avatar user={user} style={{ width: 28, height: 28, borderRadius: "50%", flexShrink: 0, fontSize: 12 }} />
                    <span>
                      <strong>{user.display_name || user.username}</strong>
                      <span>@{user.display_handle || user.username}</span>
                    </span>
                    <Icon name="plus" size={14} />
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {loading ? (
          <p className="empty-state">불러오는 중...</p>
        ) : members.length === 0 ? (
          <p className="empty-state">아직 추가한 멤버가 없습니다.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: "50vh", overflowY: "auto" }}>
            {members.map((member) => (
              <div key={member.id} className="list-member-row">
                <Avatar user={member} style={{ width: 32, height: 32, borderRadius: "50%", flexShrink: 0, fontSize: 13 }} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <strong>{member.display_name || member.username}</strong>
                  <span>@{member.display_handle || member.username}</span>
                </div>
                <label className="list-member-boosts" title="이 멤버의 부스트를 리스트 타임라인에 표시">
                  <input
                    type="checkbox"
                    checked={member.show_boosts}
                    disabled={busy.has(member.id)}
                    onChange={() => void toggleBoosts(member)}
                  />
                  부스트
                </label>
                <button
                  type="button"
                  className="btn btn-small btn-outline"
                  disabled={busy.has(member.id)}
                  onClick={() => void removeMember(member)}
                >
                  제거
                </button>
              </div>
            ))}
          </div>
        )}
        {error && <p style={{ color: "var(--danger)", fontSize: 13, marginTop: 10 }}>{error}</p>}
      </div>
    </div>
  );
}
