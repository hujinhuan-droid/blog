-- 0022: 打怪拾荒小游戏排行榜
CREATE TABLE IF NOT EXISTS game_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT '匿名猎人',
  score INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  duration INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'manual',
  ip TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_game_score ON game_scores (score DESC, created_at);
CREATE INDEX IF NOT EXISTS idx_game_ip ON game_scores (ip, created_at);
