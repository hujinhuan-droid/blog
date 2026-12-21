-- 0016 访问质量埋点：停留时长与回访判定
-- 说明：随正常访问自然积累，不回填历史；旧行新字段有默认值，聚合时按「未知」处理。
-- duration  : 停留秒数（pagehide 时补报，0 表示秒退 / 未上报）
-- is_return : 1=回访访客（同一浏览器曾访问过），0=新访客
ALTER TABLE visit_log ADD COLUMN duration INTEGER NOT NULL DEFAULT 0;
ALTER TABLE visit_log ADD COLUMN is_return INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_visit_return ON visit_log (is_return, day);
