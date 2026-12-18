import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  serverExternalPackages: ["@electric-sql/pglite", "exceljs"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
