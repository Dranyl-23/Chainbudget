import type { MetadataRoute } from "next";
import { APP_URL } from "@/lib/config";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: `${APP_URL}/`, lastModified: now, changeFrequency: "weekly", priority: 1.0 },
    { url: `${APP_URL}/explorer`, lastModified: now, changeFrequency: "daily", priority: 0.9 },
    { url: `${APP_URL}/verify`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${APP_URL}/tutorials`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${APP_URL}/help`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${APP_URL}/privacy`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
  ];
}
