"use client";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import type { PostData } from "@/lib/api";

const RewriteModal = dynamic(() => import("./RewriteModal"), { ssr: false });

export interface RewriteMedia {
  url: string;
  type: string;
  alt?: string;
}

export interface RewritePayload {
  post: PostData;
  initialContent: string;
  initialSummary?: string;
  initialMedia?: RewriteMedia[];
  beforeSubmit?: () => Promise<void> | void;
  onDone?: (newPost?: PostData) => void;
}

interface RewriteContextValue {
  openRewrite: (payload: RewritePayload) => void;
}

const RewriteCtx = createContext<RewriteContextValue | null>(null);

/**
 * "지우고 다시 쓰기" 모달을 앱 최상위에서 렌더링한다.
 *
 * 원글은 지우고 다시 쓰는 흐름이라 삭제 직후 카드가 목록에서 사라진다.
 * 모달을 PostCard 내부에 두면 카드가 언마운트되면서 모달도 함께 닫히기
 * 때문에, 어떤 화면(타임라인/덱/프로필/상세)에서 열어도 살아남도록
 * 레이아웃 레벨에서 상태를 보관한다.
 */
export function RewriteProvider({ children }: { children: ReactNode }) {
  const [payload, setPayload] = useState<RewritePayload | null>(null);

  const openRewrite = useCallback((next: RewritePayload) => {
    setPayload(next);
  }, []);

  const close = useCallback(() => setPayload(null), []);

  const value = useMemo(() => ({ openRewrite }), [openRewrite]);

  return (
    <RewriteCtx.Provider value={value}>
      {children}
      {payload && (
        <RewriteModal
          post={payload.post}
          initialContent={payload.initialContent}
          initialSummary={payload.initialSummary ?? ""}
          initialVisibility={payload.post.visibility}
          initialMedia={payload.initialMedia ?? []}
          beforeSubmit={payload.beforeSubmit}
          onClose={close}
          onDone={(newPost) => {
            const onDone = payload.onDone;
            setPayload(null);
            onDone?.(newPost);
          }}
        />
      )}
    </RewriteCtx.Provider>
  );
}

export function useRewrite() {
  return useContext(RewriteCtx);
}
