-- 功能⑦：站点时光机（带备注快照）
CREATE TABLE IF NOT EXISTS site_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_snap_created ON site_snapshots (created_at DESC);

-- 功能⑩：只读访客口令
CREATE TABLE IF NOT EXISTS viewer_tokens (
  token TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used INTEGER NOT NULL DEFAULT 0,
  hits INTEGER NOT NULL DEFAULT 0
);

-- 功能⑧：图片 AI alt 描述
CREATE TABLE IF NOT EXISTS image_alts (
  key TEXT PRIMARY KEY,
  alt TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
