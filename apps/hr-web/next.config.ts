import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The shared UI package ships TypeScript source.
  transpilePackages: ["@hrlodex/ui"],
};

export default config;
