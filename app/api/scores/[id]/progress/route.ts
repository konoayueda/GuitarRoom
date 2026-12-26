import { progressSchema, updateProgress } from "@/lib/progress-storage";
import { ApiError, checkOrigin, db, noCache, owner, safe } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return safe(async () => {
    checkOrigin(req);
    const user = await owner();
    const { id } = await params;
    const { lastOpened, lastPage } = progressSchema.parse(
      await req.json().catch(() => null),
    );
    const result = await db()
      .prepare(updateProgress)
      .bind(lastOpened, lastPage ?? null, user, id)
      .first<{ lastOpened: number; lastPage: number; pageCount: number }>();
    if (!result) throw new ApiError(404, "找不到这份曲谱。");
    if (lastPage !== undefined && lastPage >= result.pageCount)
      throw new ApiError(400, "阅读页码超出曲谱范围。");
    return noCache({ lastOpened: result.lastOpened, lastPage: result.lastPage });
  }, req);
}
