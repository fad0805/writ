"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";

export type ViewerMedia = { url: string; type?: string; alt?: string };

export default function MediaViewer({ media, index, onIndexChange, onClose }: {
  media: ViewerMedia[];
  index: number;
  onIndexChange: (i: number) => void;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const lastTouchDist = useRef(0);
  const lastTouchCenter = useRef({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [isPinching, setIsPinching] = useState(false);
  const panStart = useRef({ x: 0, y: 0 });
  const panOrigin = useRef({ x: 0, y: 0 });
  const swipeStartX = useRef(0);
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const imgRef = useRef<HTMLImageElement>(null);
  const onCloseRef = useRef(onClose);
  const onIndexChangeRef = useRef(onIndexChange);
  onCloseRef.current = onClose;
  onIndexChangeRef.current = onIndexChange;
  zoomRef.current = zoom;
  panRef.current = pan;

  useEffect(() => {
    if (index < 0) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    zoomRef.current = 1;
    panRef.current = { x: 0, y: 0 };

    // 모바일 백 버튼 처리: 브라우저 히스토리에 모달 상태를 push하고
    // popstate(백 버튼) 발생 시 모달만 닫는다.
    window.history.pushState({ mediaViewer: true }, "");

    const handler = (e: KeyboardEvent) => {
      // 뷰어가 열려 있는 동안 화살표 키가 뒤쪽 덱 칼럼을 가로로 스크롤하지 않도록 막는다.
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (index > 0) onIndexChangeRef.current(index - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (index < media.length - 1) onIndexChangeRef.current(index + 1);
      }
    };

    const handlePopState = () => { onCloseRef.current(); };

    window.addEventListener("keydown", handler);
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [index, media.length]);

  const applyZoom = useCallback((target: number, focal: { x: number; y: number }) => {
    const z2 = Math.min(5, Math.max(0.5, target));
    const z1 = zoomRef.current;
    if (z1 === z2) return;
    const rect = imgRef.current?.getBoundingClientRect();
    if (rect) {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const k = z2 / z1;
      panRef.current = {
        x: k * panRef.current.x + (1 - k) * (focal.x - cx),
        y: k * panRef.current.y + (1 - k) * (focal.y - cy),
      };
      setPan(panRef.current);
    }
    zoomRef.current = z2;
    setZoom(z2);
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    applyZoom(zoomRef.current + (e.deltaY > 0 ? -0.15 : 0.15), { x: e.clientX, y: e.clientY });
  }, [applyZoom]);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      lastTouchDist.current = Math.hypot(dx, dy);
      lastTouchCenter.current = {
        x: (e.touches[0].clientX + e.touches[1].clientX) / 2,
        y: (e.touches[0].clientY + e.touches[1].clientY) / 2,
      };
      panStart.current = { ...lastTouchCenter.current };
      panOrigin.current = { ...panRef.current };
      setIsPinching(true);
    } else if (e.touches.length === 1 && zoomRef.current > 1) {
      setIsPanning(true);
      panStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      panOrigin.current = { ...panRef.current };
    } else if (e.touches.length === 1) {
      swipeStartX.current = e.touches[0].clientX;
    }
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      if (isPinching) {
        panRef.current = {
          x: panRef.current.x + (cx - lastTouchCenter.current.x),
          y: panRef.current.y + (cy - lastTouchCenter.current.y),
        };
        setPan(panRef.current);
      }
      if (lastTouchDist.current > 0) {
        applyZoom(zoomRef.current * (dist / lastTouchDist.current), { x: cx, y: cy });
      }
      lastTouchDist.current = dist;
      lastTouchCenter.current = { x: cx, y: cy };
    } else if (e.touches.length === 1 && isPanning) {
      e.preventDefault();
      const dx = e.touches[0].clientX - panStart.current.x;
      const dy = e.touches[0].clientY - panStart.current.y;
      setPan({ x: panOrigin.current.x + dx, y: panOrigin.current.y + dy });
    }
  }, [isPinching, applyZoom]);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    if (swipeStartX.current !== 0 && zoomRef.current <= 1) {
      const dx = e.changedTouches[0].clientX - swipeStartX.current;
      if (Math.abs(dx) > 60) {
        if (dx > 0 && index > 0) onIndexChange(index - 1);
        else if (dx < 0 && index < media.length - 1) onIndexChange(index + 1);
      }
    }
    swipeStartX.current = 0;
    lastTouchDist.current = 0;
    if (e.touches.length === 1 && zoomRef.current > 1) {
      const t = e.touches[0];
      setIsPanning(true);
      panStart.current = { x: t.clientX, y: t.clientY };
      panOrigin.current = { ...panRef.current };
    } else {
      setIsPanning(false);
    }
    if (e.touches.length < 2) setIsPinching(false);
  }, [index, media.length, onIndexChange]);

  const handleDblClick = useCallback((e: React.MouseEvent) => {
    if (zoomRef.current > 1) {
      setZoom(1);
      zoomRef.current = 1;
      setPan({ x: 0, y: 0 });
      panRef.current = { x: 0, y: 0 };
    } else {
      applyZoom(2, { x: e.clientX, y: e.clientY });
    }
  }, [applyZoom]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (zoom > 1) {
      setIsPanning(true);
      panStart.current = { x: e.clientX, y: e.clientY };
      panOrigin.current = { ...pan };
      e.preventDefault();
    }
  }, [zoom, pan]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (isPanning) {
      const dx = e.clientX - panStart.current.x;
      const dy = e.clientY - panStart.current.y;
      setPan({ x: panOrigin.current.x + dx, y: panOrigin.current.y + dy });
    }
  }, []);

  const handleMouseUp = useCallback(() => { setIsPanning(false); }, []);

  if (index < 0 || !media[index] || typeof document === "undefined") return null;
  const m = media[index];
  // 뷰어를 body에 포털로 렌더링해 부모 카드/칼럼의 스택 컨텍스트나 overflow에
  // 가려지지 않도록 한다. (특히 민감 미디어 오버레이가 뷰어 위에 겹치는 문제 방지)
  return createPortal(
    <div className="reply-modal-backdrop active" onClick={onClose} style={{ zIndex: 2000, padding: 0 }}>
      {index > 0 && (
        <button onClick={(e) => { e.stopPropagation(); onIndexChange(index - 1); }} style={{ position: "absolute", left: 16, top: "50%", transform: "translateY(-50%)", background: "rgba(0,0,0,0.5)", border: "none", borderRadius: "50%", width: 40, height: 40, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", zIndex: 10, fontSize: 20, color: "#fff" }}>‹</button>
      )}
      {index < media.length - 1 && (
        <button onClick={(e) => { e.stopPropagation(); onIndexChange(index + 1); }} style={{ position: "absolute", right: 16, top: "50%", transform: "translateY(-50%)", background: "rgba(0,0,0,0.5)", border: "none", borderRadius: "50%", width: 40, height: 40, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", zIndex: 10, fontSize: 20, color: "#fff" }}>›</button>
      )}
      <div className="media-viewer" onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }} style={{ width: "100vw", height: "100vh", maxWidth: "100vw", maxHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", position: "relative", overflow: "hidden", cursor: zoom > 1 ? "grab" : "default", touchAction: "none" }}
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        <button onClick={(e) => { e.stopPropagation(); onClose(); }} style={{ position: "absolute", top: 8, right: 8, background: "rgba(0,0,0,0.5)", border: "none", borderRadius: "50%", width: 36, height: 36, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 22, cursor: "pointer", zIndex: 10 }}>×</button>
        {zoom > 1 && <div style={{ position: "absolute", top: 8, left: 8, background: "rgba(0,0,0,0.5)", color: "#fff", borderRadius: 12, padding: "2px 10px", fontSize: 12, zIndex: 10, userSelect: "none" }}>{Math.round(zoom * 100)}%</div>}
        {m.type === "video" ? (
          <video src={m.url} controls style={{ maxWidth: "100%", maxHeight: "85vh", borderRadius: 8 }} />
        ) : (
          <img ref={imgRef} src={m.url} alt={m.alt || ""} draggable={false} onDoubleClick={handleDblClick} style={{ maxWidth: "100%", maxHeight: "85vh", borderRadius: zoom > 1 ? 0 : 8, objectFit: "contain", transform: `scale(${zoom}) translate(${pan.x / zoom}px, ${pan.y / zoom}px)`, transition: isPanning || isPinching ? "none" : "transform 0.15s ease", userSelect: "none" }} />
        )}
      </div>
    </div>,
    document.body,
  );
}
