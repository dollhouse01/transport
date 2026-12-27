import type { NextConfig } from "next";

const headers = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const config: NextConfig = {
  poweredByHeader: false,
  // Company papers are uploaded through a server action; the API takes files up to 10 MB.
  experimental: { serverActions: { bodySizeLimit: "11mb" } },
  turbopack: { root: __dirname },
  async headers() {
    return [{ source: "/:path*", headers }];
  },
};

export default config;
