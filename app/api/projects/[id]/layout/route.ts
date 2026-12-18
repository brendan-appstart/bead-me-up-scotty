import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { setBoardLayout } from "@/lib/config";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
const layoutSchema = z.object({ layout: z.array(z.string().min(1).max(128)).max(100) }).strict();

// This endpoint stores a local app preference only, including in viewer mode.
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { layout } = layoutSchema.parse(await req.json());
    return ok({ layout: setBoardLayout(id, layout) });
  } catch (e) {
    return fail(e);
  }
}
