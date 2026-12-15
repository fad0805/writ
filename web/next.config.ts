import type { NextConfig } from "next";

const API_HOST = process.env.API_HOST || "http://localhost:8000";

const nextConfig: NextConfig = {
  turbopack: undefined,
  experimental: {
    // proxy.ts가 /api/*를 백엔드로 넘길 때 Next.js 기본 10MB 제한이 걸린다.
    // 에피소드 배경음악(최대 20MB) 업로드가 잘리지 않도록 여유 있게 올린다.
    proxyClientMaxBodySize: "25mb",
    // 큰 파일 업로드 중 프록시 기본 타임아웃으로 연결이 끊기지 않게 한다.
    proxyTimeout: 120000,
  },
  // Mastodon 클라이언트(코끼리라디오 등)는 스트리밍 WebSocket 주소 끝에
  // 슬래시를 붙여 `/api/v1/streaming/?stream=public`로 접속한다. Next.js가
  // 슬래시를 제거하려고 308 리다이렉트를 반환하면 WebSocket 업그레이드가
  // 완료되지 않아 클라이언트가 연결 실패 → 재연결을 반복한다.
  skipTrailingSlashRedirect: true,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // CSP는 web/src/middleware.ts에서 요청 단위 nonce와 함께 설정한다.
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/about/rules",
        destination: "/rules",
        permanent: true,
      },
      {
        source: "/about/rules/:path*",
        destination: "/rules",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${API_HOST}/api/:path*`,
      },
      {
        source: "/.well-known/:path*",
        destination: `${API_HOST}/.well-known/:path*`,
      },
      {
        source: "/host-meta",
        destination: `${API_HOST}/host-meta`,
      },
      {
        source: "/host-meta/:path*",
        destination: `${API_HOST}/host-meta/:path*`,
      },
      {
        source: "/nodeinfo/:path*",
        destination: `${API_HOST}/nodeinfo/:path*`,
      },
      {
        source: "/inbox",
        destination: `${API_HOST}/inbox`,
      },
      {
        source: "/users/:path*",
        destination: `${API_HOST}/users/:path*`,
      },
      {
        source: "/posts/:path*",
        destination: `${API_HOST}/posts/:path*`,
      },
      {
        source: "/activities/:path*",
        destination: `${API_HOST}/activities/:path*`,
      },
      {
        source: "/favicon.ico",
        destination: `${API_HOST}/api/pwa/favicon`,
      },
      {
        source: "/static/:path*",
        destination: `${API_HOST}/static/:path*`,
      },
      {
        source: "/uploads/:path*",
        destination: `${API_HOST}/uploads/:path*`,
      },
      {
        source: "/emojis/:path*",
        destination: `${API_HOST}/emojis/:path*`,
      },
      {
        source: "/oauth/token",
        destination: `${API_HOST}/oauth/token`,
      },
      {
        source: "/@:username",
        destination: "/profile/:username",
      },
      {
        source: "/@:username/:number",
        destination: "/post/by-number/:username/:number",
      },
      {
        source: "/series/@:username/:number",
        destination: "/series/by-number/:username/:number",
      },
    ];
  },
};

export default nextConfig;
