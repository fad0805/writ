"use client";

import Icon from "@/components/Icon";

export default function RemoteBadge({
  url,
  className = "",
  onClick,
}: {
  url?: string | null;
  className?: string;
  onClick?: () => void;
}) {
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`remote-link ${className}`.trim()}
      title="원격 페이지 열기"
      onClick={(e) => { e.stopPropagation(); onClick?.(); }}
    >
      <Icon name="link" size={12} /> 원본 보기
    </a>
  );
}
