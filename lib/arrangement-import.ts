import { z } from "zod";
import { arrangementSchema, type Arrangement } from "./arrangement";

export const ARRANGEMENT_FILE_BYTES = 8 * 1024 * 1024;

const envelope = z.object({
  format: z.literal("xianjian-arrangement"),
  scoreTitle: z.string().trim().min(1).max(100),
  capo: z.number().int().min(0).max(12),
  arrangement: z.unknown(),
}).strict();

export type ArrangementImportPreview = {
  scoreTitle: string;
  capo: number;
  arrangement: Arrangement;
  removedPageLinks: number;
};

export async function readArrangementFile(file: Blob): Promise<ArrangementImportPreview> {
  if (!file.size) throw new Error("这个文件是空的，请重新选择。");
  if (file.size > ARRANGEMENT_FILE_BYTES) throw new Error("编排文件不能超过 8 MB。");

  let data: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    data = JSON.parse(text, (_, value: unknown) => {
      // Even the largest score array (eight verses of lyrics) has at most
      // 768 entries. Avoid constructing huge lists of schema diagnostics.
      if (Array.isArray(value) && value.length > 768) throw new Error();
      return value;
    });
  } catch {
    throw new Error("无法读取文件，请检查是否为完整的 UTF-8 编排 JSON。");
  }
  const outer = envelope.safeParse(data);
  if (!outer.success) throw new Error("请选择弦间「导出编排」生成的 JSON 文件。");
  const { scoreTitle, capo } = outer.data;
  const parsed = arrangementSchema.safeParse(outer.data.arrangement);
  if (!parsed.success) {
    const reason = parsed.error.issues.find(issue => issue.code === "custom")?.message;
    throw new Error(reason ?? "编排校验失败，请检查版本、和弦、音符与小节时值。");
  }
  const arrangement = parsed.data;
  if (!arrangement.sections.length) throw new Error("编排中没有小节，请选择有内容的文件。");

  // The export has no score ID. Even a matching title cannot establish
  // ownership of a page. Only modify the newly validated local copy.
  let removedPageLinks = 0;
  for (const section of arrangement.sections) {
    for (const bar of section.bars) {
      if (bar.pageId) {
        removedPageLinks++;
        delete bar.pageId;
      }
    }
  }
  return { scoreTitle, capo, arrangement, removedPageLinks };
}
