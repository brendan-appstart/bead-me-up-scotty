import fs from "node:fs";
import path from "node:path";

/** A built showcase site: its folder and its index page. */
export interface ShowcaseSite {
  outDir: string;
  indexPath: string;
}

/**
 * The one path a Publish "open" or "deploy" request may act on, or null.
 *
 * The request names a path, and the server then hands it to the desktop's
 * opener or to the Vercel CLI. So the path must be exactly a site this server
 * builds for the project: the index page for "open", the site folder for
 * "deploy". It must also exist and really sit in the site's own parent folder,
 * so a link planted at that place does not lead somewhere else.
 */
export function builtSiteTarget(
  action: "open" | "deploy",
  requested: string,
  sites: ShowcaseSite[],
): string | null {
  for (const site of sites) {
    const target = action === "open" ? site.indexPath : site.outDir;
    if (requested !== target) continue;
    try {
      const parent = path.dirname(site.outDir);
      const expected = path.join(fs.realpathSync(parent), path.relative(parent, target));
      if (fs.realpathSync(target) === expected) return target;
    } catch {
      // Not built yet, or not readable: not a target.
    }
  }
  return null;
}
