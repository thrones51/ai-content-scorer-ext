-- AI Content Scorer D1 Schema (Free Tier: 100K writes/day, 5M reads/day)
-- Run once after creating D1:
--   npx wrangler d1 execute ai-content-scorer-db --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS score_cache (
  cache_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_score_cache_expires ON score_cache(expires_at);

CREATE TABLE IF NOT EXISTS daily_quota (
  quota_key TEXT PRIMARY KEY,
  cnt INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS monthly_global_quota (
  month_key TEXT PRIMARY KEY,
  cnt INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS licenses (
  license_key TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'active',
  plan TEXT NOT NULL DEFAULT 'pro',
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);
