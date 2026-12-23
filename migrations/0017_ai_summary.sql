-- 功能 1：AI 一句话摘要 + 关键要点（构建/发布期生成，运行时零 AI 调用）
CREATE TABLE IF NOT EXISTS ai_summary (
  post_id INTEGER PRIMARY KEY,
  tldr TEXT NOT NULL DEFAULT '',
  points TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
