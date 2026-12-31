import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep `next dev` from writing its own instructions into AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
