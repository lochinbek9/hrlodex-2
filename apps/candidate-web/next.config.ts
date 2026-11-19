import type { NextConfig } from "next";

// Load the monorepo root .env (local dev only). Passing --env-file to node breaks
// Next.js, which forwards node flags to its workers via NODE_OPTIONS.
try {
  process.loadEnvFile(new URL("../../.env", import.meta.url));
} catch {
  // No root .env (CI, production): rely on the real environment.
}

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The shared UI package ships TypeScript source.
  transpilePackages: ["@hrlodex/ui"],
};

export default config;
