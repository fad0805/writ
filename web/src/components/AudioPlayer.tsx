"use client";
import { useRef, useState, useEffect, useCallback } from "react";
import { FaPause, FaPlay } from "react-icons/fa6";

export default function AudioPlayer({ src, className }: { src: string; className?: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seeking, setSeeking] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    setError(false);
    setPlaying(false);
    setCurrent(0);
    setDuration(0);
  }, [src]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onTime = () => { if (!seeking) setCurrent(a.currentTime); };
    const onDur = () => setDuration(a.duration || 0);
    const onEnd = () => setPlaying(false);
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("loadedmetadata", onDur);
    a.addEventListener("ended", onEnd);
    return () => { a.removeEventListener("timeupdate", onTime); a.removeEventListener("loadedmetadata", onDur); a.removeEventListener("ended", onEnd); };
  }, [seeking]);

  const toggle = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) {
      setPlaying(true);
      const p = a.play();
      if (p) p.catch(() => { setPlaying(false); setError(true); });
    } else { a.pause(); setPlaying(false); }
  }, []);

  const onSeek = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value);
    setCurrent(v);
    if (audioRef.current) audioRef.current.currentTime = v;
  }, []);

  const fmt = (s: number) => {
    if (!isFinite(s)) return "0:00";
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  const pct = duration > 0 ? (current / duration) * 100 : 0;

  return (
    <div className={`audio-player${className ? ` ${className}` : ""}`}>
      <audio ref={audioRef} src={src} preload="metadata" onError={() => { setError(true); setPlaying(false); }} />
      <button className="ap-play" onClick={toggle} type="button" disabled={error} title={error ? "오디오를 불러올 수 없습니다." : undefined} aria-label={playing ? "Pause" : "Play"}>
        {playing ? (
          <FaPause size={20} />
        ) : (
          <FaPlay size={20} />
        )}
      </button>
      <span className="ap-time">{error ? "재생 불가" : fmt(current)}</span>
      <input
        className="ap-seek"
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        value={current}
        onMouseDown={() => setSeeking(true)}
        onMouseUp={() => setSeeking(false)}
        onTouchStart={() => setSeeking(true)}
        onTouchEnd={() => setSeeking(false)}
        onChange={onSeek}
        style={{ background: `linear-gradient(to right, var(--accent) ${pct}%, var(--border) ${pct}%)` }}
      />
      <span className="ap-time">{fmt(duration)}</span>
    </div>
  );
}
