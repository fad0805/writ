"use client";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";

/**
 * 글쓰기 모달은 처음 열 때 청크를 내려받아야 해서, 네트워크/개발 서버 컴파일
 * 상황에 따라 모달이 늦게 뜨는 것처럼 보인다. 로그인 후 유휴 시간에 미리
 * 받아두어 첫 클릭부터 바로 열리게 한다.
 */
export default function ComposerPreloader() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const preload = () => {
      if (cancelled) return;
      void import("./NewPostModal");
      void import("./RewriteModal");
      void import("./ReplyModal");
    };

    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preload, { timeout: 3000 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(id);
      };
    }

    const id = window.setTimeout(preload, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [user]);

  return null;
}
