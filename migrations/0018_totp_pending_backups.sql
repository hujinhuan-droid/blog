-- 2FA 备用码服务端绑定：setup 时把待确认备用码哈希暂存，enable 时校验 TOTP 后才转正
ALTER TABLE users ADD COLUMN totp_pending_backups TEXT NOT NULL DEFAULT '[]';
