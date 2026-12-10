"use client";

import Icon from "@/components/Icon";

export default function RemoteBadge({
  url,
  className = "",
}: {
  url?: string | null;
  className?: string;
}) {
  if (!url) return null;
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    host = "";
  }
  return (
    <span className={`remote-badge ${className}`.trim()} title={url}>
      <Icon name="globe" size={12} /> 원격{host ? ` · ${host}` : ""}
    </span>
  );
}
