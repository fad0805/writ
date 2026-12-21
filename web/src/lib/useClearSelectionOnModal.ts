"use client";
import { useEffect, useRef } from "react";

// 오버레이 모달 선택자. globals.css의 스크롤 잠금 선택자와 맞춘다.
export const MODAL_SELECTOR = [
  ".reply-modal-backdrop.active",
  ".shortcut-help-backdrop.active",
  ".mobile-composer-overlay",
  ".mobile-more-overlay",
  ".modal-overlay",
].join(", ");

export function hasOpenModal(): boolean {
  return document.querySelector(MODAL_SELECTOR) !== null;
}

// 모달이 새로 뜰 때 콜백을 실행한다. 클래스 토글로 열리는 모달과
// 조건부 렌더링으로 새로 추가되는 모달을 모두 감지한다.
export function useClearSelectionOnModal(clear: () => void) {
  const clearRef = useRef(clear);
  useEffect(() => {
    clearRef.current = clear;
  });

  useEffect(() => {
    const isModal = (node: Node | null): boolean => {
      if (node instanceof Element) {
        if (node.matches(MODAL_SELECTOR)) return true;
        return !!node.querySelector(MODAL_SELECTOR);
      }
      return false;
    };
    const observer = new MutationObserver((records) => {
      const modalAppeared = records.some((record) => {
        if (record.type === "attributes") {
          return record.target instanceof Element && record.target.matches(MODAL_SELECTOR);
        }
        if (record.type === "childList") {
          return Array.from(record.addedNodes).some(isModal);
        }
        return false;
      });
      if (modalAppeared) clearRef.current();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
}
