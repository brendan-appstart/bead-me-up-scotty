import type { MetadataRoute } from "next";
import { APP_TITLE } from "@/lib/app-title";
import { basePath, withBasePath } from "@/lib/base-path";

// Lets Chrome, Edge and Safari install the app in its own window. The
// installed app is bound to this origin's port, hence the stable-port logic
// in bin/bead-me-up-scotty.mjs. Next serves this file under SCOTTY_BASE_PATH
// but leaves the URLs inside it alone, so they carry the base path themselves.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_TITLE,
    short_name: "Scotty",
    description: "A local web UI for the beads (bd) issue tracker",
    start_url: basePath || "/",
    display: "standalone",
    background_color: "#f6f6f8",
    theme_color: "#6d5ef0",
    icons: [
      { src: withBasePath("/icon-192.png"), sizes: "192x192", type: "image/png" },
      { src: withBasePath("/icon-512.png"), sizes: "512x512", type: "image/png" },
      { src: withBasePath("/icon-maskable-512.png"), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
