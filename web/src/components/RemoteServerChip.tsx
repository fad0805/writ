"use client";
import { useEffect, useState } from "react";
import Icon from "./Icon";

const nameCache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

export function remoteDomainOf(url?: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function fetchServerName(domain: string): Promise<string> {
  const cached = nameCache.get(domain);
  if (cached !== undefined) return Promise.resolve(cached);
  const existing = pending.get(domain);
  if (existing) return existing;
  const request = fetch(`/api/remote-server-name?domain=${encodeURIComponent(domain)}`)
    .then((r) => (r.ok ? r.json() : { name: "" }))
    .then((d: { name?: string }) => {
      const name = d.name || "";
      nameCache.set(domain, name);
      return name;
    })
    .catch(() => {
      nameCache.set(domain, "");
      return "";
    })
    .finally(() => pending.delete(domain));
  pending.set(domain, request);
  return request;
}

export function getRemoteServerName(domain?: string | null): Promise<string> {
  const normalized = (domain || "").trim().toLowerCase();
  if (!normalized) return Promise.resolve("");
  return fetchServerName(normalized);
}

export default function RemoteServerChip({
  url,
  href,
  className = "",
}: {
  url?: string | null;
  href?: string | null;
  className?: string;
}) {
  const domain = remoteDomainOf(url);
  const [name, setName] = useState(() => (domain ? nameCache.get(domain) || "" : ""));

  useEffect(() => {
    if (!domain || nameCache.has(domain)) return;
    let cancelled = false;
    fetchServerName(domain).then((value) => {
      if (!cancelled) setName(value);
    });
    return () => {
      cancelled = true;
    };
  }, [domain]);

  if (!domain || !name) return null;
  const content = <><Icon name="globe" size={11} /> {name}</>;
  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={`remote-server-chip ${className}`.trim()}
        title={name}
        onClick={(e) => e.stopPropagation()}
      >
        {content}
      </a>
    );
  }
  return (
    <span className={`remote-server-chip ${className}`.trim()} title={name}>
      {content}
    </span>
  );
}
