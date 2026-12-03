import type { MetadataRoute } from "next";
import { APP_URL } from "@/lib/config";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/explorer", "/verify", "/privacy", "/help", "/tutorials"],
        disallow: ["/dashboard", "/admin", "/chat", "/organizations", "/invite", "/api"],
      },
    ],
    sitemap: `${APP_URL}/sitemap.xml`,
    host: APP_URL,
  };
}
