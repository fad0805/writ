"use client";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import NotifSound from "@/components/NotifSound";
import AnnouncementToast from "@/components/AnnouncementToast";
import DeactivatedRedirect from "@/components/DeactivatedRedirect";
import CsrfInit from "@/components/CsrfInit";
import ScrollRestoration from "@/components/ScrollRestoration";
import AccountHoverCard from "@/components/AccountHoverCard";
import ComposerPreloader from "@/components/ComposerPreloader";

const RightSidebar = dynamic(() => import("@/components/RightSidebar"), { loading: () => null });
const MobileNav = dynamic(() => import("@/components/MobileNav"), { loading: () => null });
const KeyboardShortcuts = dynamic(() => import("@/components/KeyboardShortcuts"), { loading: () => null });

export default function ClientProviders({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const padded =
    pathname?.startsWith("/admin") || pathname?.startsWith("/users/settings");
  const isDeck = pathname?.startsWith("/deck");
  return (
    <div className={`layout${isDeck ? " layout-deck" : ""}`} id="app-layout">
      <Sidebar />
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
  );
}
