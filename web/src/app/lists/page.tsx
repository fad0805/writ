"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type ListData } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import Icon from "@/components/Icon";

export default function ListsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [lists, setLists] = useState<ListData[]>([]);
  const [loading, setLoading] = useState(true);
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api.getLists();
      setLists(data.lists);
    } catch {
      setError("리스트를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!authLoading && user) void load();
  }, [authLoading, user, load]);

  if (!authLoading && !user) {
    return <p className="empty-state">로그인이 필요합니다.</p>;
  }

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = newTitle.trim();
    if (!title || creating) return;
    setCreating(true);
    setError("");
    try {
      await api.createList(title);
      setNewTitle("");
      await load();
    } catch {
      setError("리스트를 만들지 못했습니다.");
    } finally {
      setCreating(false);
    }
  };

  const saveTitle = async (list: ListData) => {
    const title = editingTitle.trim();
    if (!title) return;
    try {
      await api.updateList(list.id, title);
      setEditingId(null);
      await load();
    } catch {
      setError("리스트 이름을 변경하지 못했습니다.");
    }
  };

  const removeList = async (list: ListData) => {
    if (!window.confirm(`"${list.title}" 리스트를 삭제할까요?`)) return;
    try {
      await api.deleteList(list.id);
      await load();
    } catch {
      setError("리스트를 삭제하지 못했습니다.");
    }
  };

  return (
    <>
      <div className="page-header">
        <h2><Icon name="list" /> 리스트</h2>
      </div>

      <p style={{ color: "var(--text-secondary)", fontSize: 14, marginBottom: 16 }}>
        관심 있는 계정을 모아 그 계정들의 게시글만 보는 비공개 타임라인입니다.
        리스트와 멤버십은 다른 서버로 공개되지 않습니다.
      </p>

      <form className="list-create-form" onSubmit={create}>
        <input
          className="cw-input"
          value={newTitle}
          onChange={(event) => setNewTitle(event.target.value)}
          placeholder="새 리스트 이름"
          maxLength={100}
        />
        <button className="btn btn-primary" type="submit" disabled={!newTitle.trim() || creating}>
          <Icon name="plus" /> {creating ? "만드는 중..." : "리스트 만들기"}
        </button>
      </form>

      {error && <p style={{ color: "var(--danger)", marginBottom: 12 }}>{error}</p>}

      {loading ? (
        <p className="empty-state">불러오는 중...</p>
      ) : lists.length === 0 ? (
        <p className="empty-state">아직 만든 리스트가 없습니다.</p>
      ) : (
        <div className="list-grid">
          {lists.map((list) => (
            <div
              key={list.id}
              className={`list-card${editingId === list.id ? " editing" : ""}`}
              role="link"
              tabIndex={0}
              onClick={() => {
                if (editingId !== list.id) router.push(`/lists/${list.id}`);
              }}
              onKeyDown={(event) => {
                if (editingId !== list.id && event.key === "Enter") {
                  router.push(`/lists/${list.id}`);
                }
              }}
            >
              <div className="list-card-main">
                {editingId === list.id ? (
                  <div className="list-card-edit" onClick={(event) => event.stopPropagation()}>
                    <input
                      className="cw-input"
                      value={editingTitle}
                      onChange={(event) => setEditingTitle(event.target.value)}
                      maxLength={100}
                      autoFocus
                    />
                    <button className="btn btn-small btn-primary" onClick={() => void saveTitle(list)}>저장</button>
                    <button className="btn btn-small btn-outline" onClick={() => setEditingId(null)}>취소</button>
                  </div>
                ) : (
                  <>
                    <h3>{list.title}</h3>
                    <p>멤버 {list.member_count}명</p>
                  </>
                )}
              </div>
              {editingId !== list.id && (
                <div className="list-card-actions" onClick={(event) => event.stopPropagation()}>
                  <button
                    className="btn btn-small btn-outline"
                    onClick={() => {
                      setEditingId(list.id);
                      setEditingTitle(list.title);
                    }}
                  >
                    <Icon name="edit" /> 이름 변경
                  </button>
                  <button className="btn btn-small btn-danger" onClick={() => void removeList(list)}>
                    <Icon name="trash" /> 삭제
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
