"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, type ListData, type User } from "@/lib/api";
import Icon from "@/components/Icon";

export default function AddToListModal({
  user,
  onClose,
}: {
  user: User;
  onClose: () => void;
}) {
  const [lists, setLists] = useState<ListData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyListIds, setBusyListIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    let cancelled = false;
    api
      .getLists(user.id)
      .then((data) => {
        if (!cancelled) setLists(data.lists);
      })
      .catch(() => {
        if (!cancelled) setError("리스트를 불러오지 못했습니다.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  const toggle = async (list: ListData) => {
    if (busyListIds.has(list.id)) return;
    const nextValue = !list.contains_member;
    setBusyListIds((prev) => new Set(prev).add(list.id));
    setLists((prev) =>
      prev.map((item) =>
        item.id === list.id
          ? {
              ...item,
              contains_member: nextValue,
              member_count: Math.max(0, item.member_count + (nextValue ? 1 : -1)),
            }
          : item,
      ),
    );
    setError("");
    try {
      if (nextValue) {
        await api.addListMembers(list.id, [user.id]);
      } else {
        await api.removeListMembers(list.id, [user.id]);
      }
    } catch {
      setLists((prev) =>
        prev.map((item) =>
          item.id === list.id
            ? {
                ...item,
                contains_member: !nextValue,
                member_count: Math.max(0, item.member_count + (nextValue ? -1 : 1)),
              }
            : item,
        ),
      );
      setError("리스트를 변경하지 못했습니다.");
    } finally {
      setBusyListIds((prev) => {
        const next = new Set(prev);
        next.delete(list.id);
        return next;
      });
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        style={{ width: "min(420px, calc(100vw - 32px))", padding: 20 }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header" style={{ padding: "0 0 12px", border: "none" }}>
          <h3>리스트에 추가</h3>
          <button className="modal-close" onClick={onClose} aria-label="닫기">
            <Icon name="x" />
          </button>
        </div>
        <p style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 12 }}>
          @{user.display_handle || user.username} 님을 내 리스트에 추가합니다.
        </p>
        {loading ? (
          <p className="empty-state">불러오는 중...</p>
        ) : lists.length === 0 ? (
          <p className="empty-state">
            리스트가 없습니다. <Link href="/lists">리스트 만들기</Link>
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {lists.map((list) => (
              <label
                key={list.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "10px 12px",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  background: "var(--bg-primary)",
                  cursor: busyListIds.has(list.id) ? "wait" : "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={!!list.contains_member}
                  disabled={busyListIds.has(list.id)}
                  onChange={() => void toggle(list)}
                  style={{ accentColor: "var(--accent)" }}
                />
                <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <strong style={{ fontSize: 14 }}>{list.title}</strong>
                  <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    멤버 {list.member_count}명
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
        {error && <p style={{ color: "var(--danger)", fontSize: 13, marginTop: 10 }}>{error}</p>}
      </div>
    </div>
  );
}
