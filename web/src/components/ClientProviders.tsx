"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import NotifSound from "@/components/NotifSound";
import AnnouncementToast from "@/components/AnnouncementToast";
import DeactivatedRedirect from "@/components/DeactivatedRedirect";
import CsrfInit from "@/components/CsrfInit";
import ScrollRestoration from "@/components/ScrollRestoration";
import AccountHoverCard from "@/components/AccountHoverCard";
import ComposerPreloader from "@/components/ComposerPreloader";
import { RewriteProvider } from "@/components/RewriteProvider";
import { storageGet, storageSet } from "@/lib/storage";

const DECK_SIDEBAR_KEY = "writ:deck-sidebar-collapsed";

const RightSidebar = dynamic(() => import("@/components/RightSidebar"), { loading: () => null });
const MobileNav = dynamic(() => import("@/components/MobileNav"), { loading: () => null });
const KeyboardShortcuts = dynamic(() => import("@/components/KeyboardShortcuts"), { loading: () => null });

export default function ClientProviders({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const padded =
    pathname?.startsWith("/admin") || pathname?.startsWith("/users/settings");
  const isDeck = pathname?.startsWith("/deck");
  const [deckSidebarCollapsed, setDeckSidebarCollapsed] = useState(false);

  useEffect(() => {
    const id = setTimeout(
      () => setDeckSidebarCollapsed(storageGet(DECK_SIDEBAR_KEY) === "1"),
      0,
    );
    return () => clearTimeout(id);
  }, []);

  const toggleDeckSidebar = () => {
    setDeckSidebarCollapsed((prev) => {
      const next = !prev;
      storageSet(DECK_SIDEBAR_KEY, next ? "1" : "0");
      return next;
    });
  };

  const deckCollapsed = isDeck && deckSidebarCollapsed;

  return (
    <RewriteProvider>
      <div
        className={`layout${isDeck ? " layout-deck" : ""}${deckCollapsed ? " layout-deck-collapsed" : ""}`}
        id="app-layout"
      >
        <Sidebar
          deckCollapsed={deckCollapsed}
          onToggleDeckCollapse={isDeck ? toggleDeckSidebar : undefined}
        />
        <main className={`main-content${padded ? " main-content-padded" : ""}`}>{children}</main>
        {!isDeck && <RightSidebar />}
        <MobileNav />
        <KeyboardShortcuts />
        <ComposerPreloader />
        <ScrollRestoration />
        <NotifSound />
        <AnnouncementToast />
        <DeactivatedRedirect />
        <CsrfInit />
        <AccountHoverCard />
      </div>
    </RewriteProvider>
  );
}
