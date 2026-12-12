"use client";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { isStaff } from "@/lib/permissions";
import { useRouter, usePathname } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import Icon from "./Icon";
import Avatar from "./Avatar";
import AccountSwitcher from "./AccountSwitcher";
import { subscribeAnnouncementStatus, refreshAnnouncementStatus } from "@/lib/announcements";
import { csrfHeaders } from "@/lib/api";
import { storageGet } from "@/lib/storage";

function NavItem({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  const handleClick = (e: React.MouseEvent) => {
    if (active) {
      e.preventDefault();
      document.querySelector(".main-content")?.scrollTo({ top: 0, behavior: "smooth" });
    }
  };
  return (
    <li>
      <Link href={href} className={active ? "active" : ""} onClick={handleClick}>
        <span className="nav-item-inner">{children}</span>
      </Link>
    </li>
  );
}

export default function Sidebar({ deckCollapsed = false, onToggleDeckCollapse }: { deckCollapsed?: boolean; onToggleDeckCollapse?: () => void }) {
  const { user, loading, refresh } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [isDark, setIsDark] = useState(() => storageGet("theme") === "dark");
  const [mounted, setMounted] = useState(false);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [deckNotifVisible, setDeckNotifVisible] = useState(false);
  const originalFaviconRef = useRef<string>("");
  const [sidebarQ, setSidebarQ] = useState("");
  const [sidebarServerName, setSidebarServerName] = useState("WRIT");
  const [sidebarLogo, setSidebarLogo] = useState("");
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);
  const [timelineTab, setTimelineTab] = useState("home");
  const [showAccountSwitcher, setShowAccountSwitcher] = useState(false);
  const [hasAnnouncement, setHasAnnouncement] = useState(false);
  const [unreadAnnouncement, setUnreadAnnouncement] = useState(false);

  useEffect(() => {
    fetch("/api/server-info")
      .then((r) => r.json())
      .then((d) => { setSidebarServerName((d.name || "WRIT").slice(0, 20)); setSidebarLogo(d.logo || ""); })
      .catch(() => {});
  }, [sidebarRefreshKey]);

  useEffect(() => {
    const id = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(id);
  }, []);
  useEffect(() => {
    if (storageGet("theme") === "dark" && !document.body.classList.contains("dark-theme")) {
      document.body.classList.add("dark-theme");
    }
  }, []);
  useEffect(() => {
    const id = setTimeout(() => setTimelineTab(storageGet("lastTimelineTab") || "home"), 0);
    return () => clearTimeout(id);
  }, [pathname]);
  useEffect(() => {
    if (!user) return;
    const update = () => {
      if (typeof window !== "undefined") {
        const unread = (window as unknown as { __unreadNotifs?: number }).__unreadNotifs;
        if (unread !== undefined) setUnreadNotifs(unread);
      }
    };
    update();
    const handler = () => { setUnreadNotifs(0); (window as unknown as { __unreadNotifs: number }).__unreadNotifs = 0; };
    const profileHandler = () => refresh();
    window.addEventListener("notificationsread", handler);
    window.addEventListener("profilechange", profileHandler);
    window.addEventListener("notifchange", update);
    const serverHandler = () => setSidebarRefreshKey((k) => k + 1);
    window.addEventListener("serverchange", serverHandler);
    return () => { window.removeEventListener("notificationsread", handler); window.removeEventListener("profilechange", profileHandler); window.removeEventListener("notifchange", update); window.removeEventListener("serverchange", serverHandler); };
  }, [user, refresh]);
  useEffect(() => {
    const handler = (event: Event) => {
      setDeckNotifVisible(Boolean((event as CustomEvent).detail));
    };
    const id = setTimeout(() => setDeckNotifVisible(Boolean((window as unknown as { __deckNotifVisible?: boolean }).__deckNotifVisible)), 0);
    window.addEventListener("decknotifvisible", handler);
    return () => { clearTimeout(id); window.removeEventListener("decknotifvisible", handler); };
  }, []);
  useEffect(() => {
    if (!user) return;
    const unsubscribe = subscribeAnnouncementStatus((status) => {
      setHasAnnouncement(status.has_active);
      setUnreadAnnouncement(status.unread_count > 0);
    });
    const handler = () => refreshAnnouncementStatus();
    window.addEventListener("announcementchange", handler);
    return () => { unsubscribe(); window.removeEventListener("announcementchange", handler); };
  }, [user]);
  const showUnreadNotifs = unreadNotifs > 0 && !deckNotifVisible;
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>("link[rel~=icon]");
    if (!link) return;
    if (!originalFaviconRef.current) originalFaviconRef.current = link.href;
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = originalFaviconRef.current;
    img.onload = () => {
      ctx.drawImage(img, 0, 0, 32, 32);
      if (showUnreadNotifs) {
        ctx.beginPath();
        ctx.arc(28, 4, 5, 0, 2 * Math.PI);
        ctx.fillStyle = "#689f38";
        ctx.fill();
      }
      link.href = canvas.toDataURL();
    };
  }, [showUnreadNotifs]);
  useEffect(() => {
    const id = setTimeout(() => setIsDark(document.body.classList.contains("dark-theme")), 0);
    const handler = () => setIsDark(document.body.classList.contains("dark-theme"));
    window.addEventListener("themechange", handler);
    return () => { clearTimeout(id); window.removeEventListener("themechange", handler); };
  }, []);

  const toggleTheme = () => {
    (window as unknown as { __toggleTheme: () => void }).__toggleTheme();
    window.dispatchEvent(new Event("themechange"));
  };

  const handleLogout = async () => {
    const { api } = await import("@/lib/api");
    await api.logout();
    await refresh();
    router.replace("/");
  };

  const isActive = (href: string) => {
    if (!pathname) return false;
    if (href === "/timeline/home") return pathname.startsWith("/timeline") || pathname.startsWith("/deck");
    if (href === "/series/my") return pathname === "/series/my";
    if (href === "/series") return pathname === "/series";
    if (user && href === `/@${user.username}`) return pathname === `/@${user.username}`;
    return pathname === href || pathname.startsWith(href + "/") || pathname.startsWith(href + "?");
  };

  if (!mounted || loading) {
    return (
      <aside className={`sidebar${deckCollapsed ? " collapsed" : ""}`}>
        <div className="sidebar-header">
          <Link href="/" className="sidebar-home-link"><h2>{sidebarLogo ? <img src={sidebarLogo} alt="" className="sidebar-logo-img" /> : <span className="sidebar-logo-icon" />} <span>{sidebarServerName}</span></h2></Link>
        </div>
      </aside>
    );
  }

  if (!user) {
    return (
      <aside className={`sidebar${deckCollapsed ? " collapsed" : ""}`}>
        <div className="sidebar-header">
          <Link href="/" className="sidebar-home-link"><h2>{sidebarLogo ? <img src={sidebarLogo} alt="" className="sidebar-logo-img" /> : <span className="sidebar-logo-icon" />} <span>{sidebarServerName}</span></h2></Link>
        </div>
        <ul className="nav-links">
          <NavItem href="/explore" active={isActive("/explore")}>
            <Icon name="search" /> 탐색
          </NavItem>
          <li className="nav-divider" />
          <NavItem href="/series" active={isActive("/series")}>
            <Icon name={isActive("/series") ? "shelf" : "shelf_outline"} /> 모든 시리즈
          </NavItem>
          <li className="nav-divider" />
          <NavItem href="/rules" active={isActive("/rules")}>
            <Icon name="shield" /> 서버 규칙
          </NavItem>
        </ul>
        <div className="spacer" />
        <button className="theme-toggle" onClick={toggleTheme}>
          <Icon name={isDark ? "star" : "moon"} /> {isDark ? "라이트모드" : "다크모드"}
        </button>
        <div className="sidebar-login-btns">
          <Link href="/login" className="btn btn-primary sidebar-login-btn">로그인</Link>
          <Link href="/register" className="btn btn-outline sidebar-login-btn">가입</Link>
        </div>
      </aside>
    );
  }

  const isDeactivated = (user as unknown as { is_deactivated?: boolean } | undefined)?.is_deactivated;

  if (isDeactivated) {
    return (
      <aside className={`sidebar${deckCollapsed ? " collapsed" : ""}`}>
        <div className="sidebar-header">
          <Link href="/users/settings/deactivated" className="sidebar-home-link"><h2>{sidebarLogo ? <img src={sidebarLogo} alt="" className="sidebar-logo-img" /> : <span className="sidebar-logo-icon" />} <span>{sidebarServerName}</span></h2></Link>
        </div>
        <ul className="nav-links">
          <NavItem href="/explore" active={isActive("/explore")}>
            <Icon name="search" /> 탐색
          </NavItem>
          <li className="nav-divider" />
          <NavItem href="/series" active={isActive("/series")}>
            <Icon name={isActive("/series") ? "shelf" : "shelf_outline"} /> 모든 시리즈
          </NavItem>
          <li className="nav-divider" />
          <NavItem href="/rules" active={isActive("/rules")}>
            <Icon name="shield" /> 서버 규칙
          </NavItem>
          <li className="nav-divider" />
          <NavItem href="/users/settings" active={isActive("/users/settings")}>
            <Icon name="settings_solid" /> 설정 관리
          </NavItem>
        </ul>
        <div className="spacer" />
        <button className="theme-toggle" onClick={toggleTheme}>
          <Icon name={isDark ? "star" : "moon"} /> {isDark ? "라이트모드" : "다크모드"}
        </button>
        <button className="sidebar-btn sidebar-btn-logout" onClick={handleLogout}>
          <Icon name="logout" /> 로그아웃
        </button>
      </aside>
    );
  }

  return (
    <aside className={`sidebar${deckCollapsed ? " collapsed" : ""}`}>
      <div className="sidebar-header">
        <h2 style={{ "--title-size": `${Math.max(0.75, 1.4 - sidebarServerName.length * 0.035)}em` } as React.CSSProperties}>
          <Link href="/" className="sidebar-home-link">
            {sidebarLogo ? <img src={sidebarLogo} alt="" className="sidebar-logo-img" /> : <span className="sidebar-logo-icon" />} <span>{sidebarServerName}</span>
          </Link>
          {onToggleDeckCollapse && !deckCollapsed && (
            <button
              type="button"
              className="sidebar-collapse-btn"
              onClick={onToggleDeckCollapse}
              title="사이드바 접기"
              aria-label="사이드바 접기"
            >
              <Icon name="chevron_left" size={16} />
            </button>
          )}
        </h2>
      </div>
      {onToggleDeckCollapse && deckCollapsed && (
        <div className="sidebar-collapsed-toggle">
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onToggleDeckCollapse}
            title="사이드바 펼치기"
            aria-label="사이드바 펼치기"
          >
            <Icon name="chevron_right" size={16} />
          </button>
        </div>
      )}
      {user && <form className="sidebar-search" onSubmit={async (e) => {
        e.preventDefault();
        const q = (e.target as HTMLFormElement).q.value.trim();
        if (!q) return;
        if (q.startsWith("http")) {
          const segments = q.replace(/\/$/, "").split("/");
          const lastSegment = segments[segments.length - 1];
          const hasPostId = /^[\w-]{20,}$/.test(lastSegment);
          const toExplore = () => { setSidebarQ(""); router.push(`/explore?q=${encodeURIComponent(q)}`); };
          if (q.includes("/@") && !hasPostId) {
            try {
              const form = new FormData(); form.append("url", q);
              const res = await fetch("/api/fetch-actor", { method: "POST", credentials: "include", body: form, headers: csrfHeaders() });
              if (res.ok) { const d = await res.json(); setSidebarQ(""); router.push(`/@${d.username}`); return; }
            } catch {}
            toExplore();
          } else {
            try {
              const form = new FormData(); form.append("url", q);
              const res = await fetch("/api/fetch-post", { method: "POST", credentials: "include", body: form, headers: csrfHeaders() });
              if (res.ok) { const d = await res.json(); setSidebarQ(""); if (d.type === "user" && d.redirect) { router.push(d.redirect); } else { router.push(d.number ? `/@${d.author.username}/${d.number}` : `/post/${d.id}`); } return; }
            } catch {}
            toExplore();
          }
        } else {
          router.push(`/explore?q=${encodeURIComponent(q)}`);
        }
      }}>
        <span className="sidebar-search-icon" onClick={(ev) => { const f = (ev.target as HTMLElement).closest('form'); if (f) f.requestSubmit(); }}>
          <Icon name="search" size={14} />
        </span>
        <input type="text" name="q" placeholder="검색..." className="sidebar-search-input padded" value={sidebarQ} onChange={e => setSidebarQ(e.target.value)} />
        {sidebarQ && (
          <span className="sidebar-search-clear" onClick={() => setSidebarQ("")}>
            <Icon name="x" size={14} />
          </span>
        )}
      </form>}
      <div className="user-info-card">
        <Link href={`/@${user.username}`} className="user-info-link">
          <div className="user-info">
             <Avatar user={user} className="sidebar-avatar rounded-[8px] flex items-center justify-center text-white font-bold text-lg" />
            <div className="user-info-text-mini">
              <strong>{user.display_name} {user.is_locked && <Icon name="lock_filled" style={{ fontSize: "0.65em", verticalAlign: "middle", color: "var(--text-muted)", marginLeft: 2 }} />} {(user.role === "admin" || user.role === "moderator" || user.role === "owner") && <Icon name="role_badge" style={{ color: user.role === "owner" ? "var(--accent)" : user.role === "admin" ? "#27ae60" : "#cc8800", fontSize: "0.7em", verticalAlign: "middle", marginLeft: 3 }} title={user.role === "owner" ? "오너" : user.role === "admin" ? "관리자" : "조율자"} />}</strong>
              <span>@{user.display_handle || user.username}</span>
            </div>
          </div>
        </Link>
        <button className="sidebar-switch-btn" onClick={() => setShowAccountSwitcher(true)} title="계정 전환">
          <Icon name="repeat" size={14} />
        </button>
      </div>
      <ul className="nav-links">
        <NavItem href={`/timeline/${timelineTab}`} active={pathname.startsWith("/timeline") || pathname.startsWith("/deck")}>
          <Icon name="home_solid" /> 타임라인
        </NavItem>
        {hasAnnouncement && (
          <NavItem href="/announcements" active={isActive("/announcements")}>
            <Icon name="star_filled" style={{ color: unreadAnnouncement ? "#f1c40f" : undefined }} /> 공지사항
            {unreadAnnouncement && <span className="notif-dot" style={{ background: "#f1c40f" }} />}
          </NavItem>
        )}
        <NavItem href="/notifications" active={isActive("/notifications")}>
          <Icon name="bell_solid" /> 알림
          {showUnreadNotifs && <span className="notif-dot" />}
        </NavItem>
        <NavItem href="/tags/followed" active={isActive("/tags/followed")}>
          <Icon name="tag" /> 팔로우 태그
        </NavItem>
        <li className="nav-divider" />
        <NavItem href="/explore" active={isActive("/explore")}>
          <Icon name="search" /> 탐색
        </NavItem>
        <li className="nav-divider" />
        <NavItem href="/series/my" active={isActive("/series/my")}>
          <Icon name="book_solid" /> 내 시리즈
        </NavItem>
        <NavItem href="/series/followed" active={isActive("/series/followed")}>
          <Icon name="bookmark_solid" /> 구독 시리즈
        </NavItem>
        <NavItem href="/series" active={isActive("/series")}>
          <Icon name={isActive("/series") ? "shelf" : "shelf_outline"} /> 모든 시리즈
        </NavItem>
        <li className="nav-divider" />
        <NavItem href="/lists" active={isActive("/lists")}>
          <Icon name="list" /> 리스트
        </NavItem>
        <NavItem href="/bookmarks" active={isActive("/bookmarks")}>
          <Icon name="bookmark_solid" /> 북마크
        </NavItem>
        <NavItem href="/favorites" active={isActive("/favorites")}>
          <Icon name="star_filled" /> 즐겨찾기
        </NavItem>
        <li className="nav-divider" />
        <NavItem href="/users/settings" active={isActive("/users/settings")}>
          <Icon name="settings_solid" /> 설정 관리
        </NavItem>
        {isStaff(user) && (
          <NavItem href="/admin" active={isActive("/admin")}>
            <Icon name="settings" /> 서버 관리
          </NavItem>
        )}
      </ul>
      <div className="spacer" />
      <button className="theme-toggle" onClick={toggleTheme}>
        <Icon name={isDark ? "star" : "moon"} /> {isDark ? "라이트모드" : "다크모드"}
      </button>
      <button className="sidebar-btn sidebar-btn-logout" onClick={handleLogout}>
        <Icon name="logout" /> 로그아웃
      </button>
      <AccountSwitcher open={showAccountSwitcher} onClose={() => setShowAccountSwitcher(false)} />
    </aside>
  );
}
