import { withBotId } from "botid/next/config";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Build autocontido para Docker/VPS (BUILD_STANDALONE=true). Na Vercel fica desligado.
  output: process.env.BUILD_STANDALONE === "true" ? "standalone" : undefined,
  cacheComponents: true,
  images: {
    remotePatterns: [
      {
        hostname: "avatar.vercel.sh",
      },
      {
        protocol: "https",
        //https://nextjs.org/docs/messages/next-image-unconfigured-host
        hostname: "*.public.blob.vercel-storage.com",
      },
    ],
  },
};

// Fora da Vercel (Docker/VPS) não injeta as rewrites do BotID para api.vercel.com.
export default process.env.NEXT_PUBLIC_DISABLE_BOTID === "true"
  ? nextConfig
  : withBotId(nextConfig);
