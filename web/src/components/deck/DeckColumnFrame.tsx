"use client";
import { ReactNode, useRef, useState } from "react";
import Icon from "@/components/Icon";
import type { DeckFrameBase } from "./config";

export default function DeckColumnFrame({
  frame,
  onRefresh,
  children,
}: {
  frame: DeckFrameBase & { count?: number };
  onRefresh: () => void;
  children: ReactNode;
}) {
  const [dragOver, setDragOver] = useState(false);
  const columnRef = useRef<HTMLElement>(null);
  const isDragging = frame.draggingKind === frame.kind;
  const dragActive = frame.draggingKind !== null;

  const scrollToTop = () => {
    columnRef.current
      ?.querySelector<HTMLElement>(".deck-column-posts")
      ?.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <section
      ref={columnRef}
      className={`deck-column${isDragging ? " is-dragging" : ""}${dragOver ? " is-drag-over" : ""}${frame.selected ? " is-selected" : ""}`}
      aria-label={`${frame.label} 칼럼`}
      data-column-kind={frame.kind}
      onDragOver={(event) => {
        if (!dragActive || isDragging) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }}
      onDragEnter={() => {
        if (dragActive && !isDragging) setDragOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setDragOver(false);
        }
      }}
      onDrop={(event) => {
        if (!dragActive || isDragging) return;
        event.preventDefault();
        setDragOver(false);
        frame.onDropColumn();
      }}
    >
      <header
        className="deck-column-header"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("button, a, [draggable='true']")) return;
          scrollToTop();
        }}
      >
        <div className="deck-column-title">
          <span
            className="deck-drag-handle"
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", frame.kind);
              frame.onDragStart();
            }}
            onDragEnd={frame.onDragEnd}
            title="드래그해서 순서 변경"
          >
            <Icon name="drag" size={14} />
          </span>
          <Icon name={frame.icon} />
          <span>{frame.label}</span>
          {frame.count !== undefined && (
            <span className="deck-column-count">{frame.count}</span>
          )}
        </div>
        <div className="deck-column-actions">
          <button
            type="button"
            className="action-btn"
            onClick={frame.onMoveLeft}
            disabled={!frame.canMoveLeft}
            title="왼쪽으로 이동"
            aria-label={`${frame.label} 칼럼을 왼쪽으로 이동`}
          >
            <Icon name="chevron_left" size={14} />
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={frame.onMoveRight}
            disabled={!frame.canMoveRight}
            title="오른쪽으로 이동"
            aria-label={`${frame.label} 칼럼을 오른쪽으로 이동`}
          >
            <Icon name="chevron_right" size={14} />
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={onRefresh}
            title="새로고침"
            aria-label={`${frame.label} 새로고침`}
          >
            <Icon name="refresh" size={14} />
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={frame.onRemove}
            title="칼럼 닫기"
            aria-label={`${frame.label} 칼럼 닫기`}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </header>
      {children}
    </section>
  );
}
