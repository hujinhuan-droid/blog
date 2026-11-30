/** 同类文章合并：把多篇原文拼成一篇带翻页标记的合集长文。
 *  标记格式：正文首行 <!--COLLECTION:[id1,id2,...]-->，分页处 <!--PAGEBREAK-->。
 *  HTML 注释对读者不可见，爬虫端 SSR 会剥离这两个标记输出连续正文。 */

export const COLLECTION_MARK = "<!--COLLECTION:";
export const PAGEBREAK = "<!--PAGEBREAK-->";

export interface MergeSource {
  id: number;
  title: string;
  content: string;
}

export interface MergeResult {
  content: string;
  pageCount: number;
  chars: number;
}

export function buildMergedContent(sources: MergeSource[]): MergeResult {
  const ids = sources.map((p) => Number(p.id)).filter((n) => Number.isInteger(n) && n > 0);
  const pages = sources.map((p) => {
    const title = String(p.title || "未命名文章").trim();
    // 去掉原文开头的 H1，避免合集里出现重复大标题
    const body = String(p.content || "")
      .replace(/^#\s+[^\r\n]*(?:\r?\n|$)/, "")
      .trim();
    return `## ${title}\n\n${body || "（原文正文为空）"}`.trim();
  });
  const content = `${COLLECTION_MARK}${JSON.stringify(ids)}-->\n\n${pages.join(`\n\n${PAGEBREAK}\n\n`)}\n`;
  return {
    content,
    pageCount: pages.length,
    chars: pages.reduce((n, s) => n + s.length, 0),
  };
}

/** SSR 用：剥离合集标记与分页符，输出对爬虫连续的正文 */
export function stripMergeMarks(raw: string): string {
  return String(raw || "")
    .replace(/^<!--COLLECTION:\[[^\]]*\]-->\s*/, "")
    .split(PAGEBREAK)
    .join("\n\n")
    .trim();
}
