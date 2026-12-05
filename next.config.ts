import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // 127.0.0.1 로 열어도 개발 서버가 dev 전용 리소스(_next/hmr 등)를 막지 않도록 허용합니다.
  // (localhost 는 기본 허용, 127.0.0.1 은 명시해야 hydration 이 정상 동작합니다. 와일드카드 아님)
  allowedDevOrigins: ['127.0.0.1'],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
