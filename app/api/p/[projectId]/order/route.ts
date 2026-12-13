import { z } from "zod";
import { getConfig, isReadOnly } from "@/lib/config";
import { getColumnOrders, setColumnOrder } from "@/lib/order-store";
import { getStore } from "@/lib/store";
import { ok, fail } from "@/lib/api";
import { checkRequest } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

const putSchema = z.object({
  columnId: z.string().min(1),
  ids: z.array(z.string()),
});

/**
 * Whether this read may also copy the order saved in this app into beads (see
 * getColumnOrders): only when the same request could write. proxy.ts refuses a
 * write in read-only mode and one from another site, but it lets every GET
 * through, so the read applies both checks itself.
 */
function readMayWrite(req: Request): boolean {
  if (isReadOnly(req)) return false;
  return checkRequest({
    method: "PUT",
    host: req.headers.get("host"),
    origin: req.headers.get("origin"),
    secFetchSite: req.headers.get("sec-fetch-site"),
    allowedHosts: process.env.SCOTTY_ALLOWED_HOSTS,
  }).ok;
}

export async function GET(req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params;
    const copyAs = readMayWrite(req) ? getConfig().humanActor : undefined;
    return ok({ orders: await getColumnOrders(projectId, () => getStore(projectId), copyAs) });
  } catch (e) {
    return fail(e);
  }
}

export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params;
    const { columnId, ids } = putSchema.parse(await req.json());
    const cfg = getConfig();
    return ok({
      orders: await setColumnOrder(projectId, columnId, ids, () => getStore(projectId), cfg.humanActor),
    });
  } catch (e) {
    return fail(e);
  }
}
