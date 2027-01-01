-- 功能②：站内问答知识缺口追踪（记录读者真实提问与站内检索命中情况）
CREATE TABLE IF NOT EXISTS ai_ask_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  has_reference INTEGER NOT NULL DEFAULT 0,
  unanswered INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ask_created ON ai_ask_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ask_unanswered ON ai_ask_log (unanswered, created_at DESC);
