/** 文章质量规则单一来源：全站 SEO 体检（/api/admin/insights）与发布前预检（/api/admin/preflight）共用。 */

export type QualityLevel = "critical" | "warning" | "info";

export interface QualityMetrics {
  title: string;
  excerpt: string;
  cover: string;
  tags: string[];
  contentLen: number;
  noAlt: number;
  duplicateTitle: boolean;
  missingSlug: boolean;
  status: string;
}

export interface QualityCheck {
  ok: boolean;
  detail: string;
}

export interface QualityRule {
  label: string;
  level: QualityLevel;
  evaluate: (m: QualityMetrics) => QualityCheck;
}

/** 去掉代码块 / 图片 / 链接与 markdown 标记后的正文字符数 */
export function plainTextLength(content: string): number {
  return String(content || "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*`_~\[\]()\-]/g, "")
    .replace(/\s+/g, "").length;
}

/** 缺少 alt 描述的图片数（![](url)） */
export function countNoAltImages(content: string): number {
  return (String(content || "").match(/!\[\s*\]\(/g) || []).length;
}

export const QUALITY_RULES: QualityRule[] = [
  {
    label: "标题长度", level: "warning",
    evaluate: (m) => ({ ok: m.title.length >= 10 && m.title.length <= 60, detail: `${m.title.length} 字（建议 10–60）` }),
  },
  {
    label: "摘要完整", level: "warning",
    evaluate: (m) => ({ ok: !!m.excerpt, detail: m.excerpt ? "已填写" : "缺少摘要，影响列表与分享卡片" }),
  },
  {
    label: "封面图", level: "warning",
    evaluate: (m) => ({ ok: !!m.cover, detail: m.cover ? "已设置" : "缺少封面图" }),
  },
  {
    label: "标签", level: "info",
    evaluate: (m) => ({ ok: m.tags.length > 0, detail: m.tags.length ? `${m.tags.length} 个标签` : "未设置标签" }),
  },
  {
    label: "正文字数", level: "warning",
    evaluate: (m) => ({ ok: m.contentLen >= 300, detail: `约 ${m.contentLen} 字（建议 ≥300）` }),
  },
  {
    label: "图片替代文本", level: "info",
    evaluate: (m) => ({ ok: m.noAlt === 0, detail: m.noAlt ? `${m.noAlt} 张图片缺少 alt 描述` : "全部有 alt" }),
  },
  {
    label: "标题唯一", level: "critical",
    evaluate: (m) => ({ ok: !m.duplicateTitle, detail: m.duplicateTitle ? "标题与其他文章重复" : "无重复标题" }),
  },
  {
    label: "发布标识", level: "critical",
    evaluate: (m) => ({ ok: !(m.status === "published" && m.missingSlug), detail: m.status === "published" && m.missingSlug ? "已发布文章缺少 slug" : "标识完整" }),
  },
];

/** 返回不通过项（供 SEO 体检聚合） */
export function failedQualityRules(m: QualityMetrics): Array<{ level: QualityLevel; label: string }> {
  const out: Array<{ level: QualityLevel; label: string }> = [];
  for (const rule of QUALITY_RULES) {
    const r = rule.evaluate(m);
    if (!r.ok) out.push({ level: rule.level, label: r.detail });
  }
  return out;
}
