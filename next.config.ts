import type { NextConfig } from "next";
import { assertPublicEnv } from "./lib/env";

if (process.env.VERCEL) {
  assertPublicEnv();
}

const nextConfig: NextConfig = {
  // Move it out of experimental and into the main object
  allowedDevOrigins: ["192.168.1.200"],
};

export default nextConfig;