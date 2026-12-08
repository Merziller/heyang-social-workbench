/**
 * 禾杨推流工坊 · 极简 SQLite 数据层 (node:sqlite WAL 模式)
 * 严格遵循核心 6 表 + 轻量支撑表设计，零外部数据库依赖。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const CORE_TABLES = Object.freeze([
  'social_accounts',
  'content_metrics',
  'ai_diagnostics',
  'publish_jobs',
  'comment_leads',
  'synergy_attributions',
])

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

-- 1. 多平台账号健康与授权台账（0 明文密钥）
CREATE TABLE IF NOT EXISTS social_accounts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  handle TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  platform_uid TEXT NOT NULL DEFAULT '',
  profile_url TEXT NOT NULL DEFAULT '',
  relay_window_id TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  followers_count INTEGER NOT NULL DEFAULT 0,
  verified_status TEXT NOT NULL DEFAULT 'unverified',
  last_synced_at TEXT NOT NULL DEFAULT '',
  adapter_id TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'L1_OFFICIAL_CLI',
  status TEXT NOT NULL DEFAULT 'active',
  auth_expires_at TEXT DEFAULT '',
  daily_quota INTEGER NOT NULL DEFAULT 10,
  daily_used INTEGER NOT NULL DEFAULT 0,
  min_interval_sec INTEGER NOT NULL DEFAULT 1800,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. 归一化跨平台作品指标与抖音 2s/5s 留存曲线
CREATE TABLE IF NOT EXISTS content_metrics (
  id TEXT PRIMARY KEY,
  account_id TEXT DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'douyin',
  item_id TEXT NOT NULL,
  title TEXT NOT NULL,
  publish_time TEXT DEFAULT '',
  views INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  shares INTEGER NOT NULL DEFAULT 0,
  saves INTEGER NOT NULL DEFAULT 0,
  avg_watch_sec REAL NOT NULL DEFAULT 0,
  duration_sec REAL NOT NULL DEFAULT 0,
  drop_2s_rate REAL NOT NULL DEFAULT 0,
  stay_5s_rate REAL NOT NULL DEFAULT 0,
  completion_rate REAL NOT NULL DEFAULT 0,
  like_view_ratio REAL NOT NULL DEFAULT 0,
  comment_view_ratio REAL NOT NULL DEFAULT 0,
  share_view_ratio REAL NOT NULL DEFAULT 0,
  traffic_pool TEXT NOT NULL DEFAULT '500',
  traffic_pool_tier TEXT NOT NULL DEFAULT 'pool_500',
  traffic_curve_json TEXT NOT NULL DEFAULT '[]',
  source_type TEXT NOT NULL DEFAULT 'csv_import',
  raw_meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_content_metrics_platform_time
  ON content_metrics(platform, created_at DESC);

-- 3. AI 留存诊断报告（恒定 allow_paid_fallback = 0）
CREATE TABLE IF NOT EXISTS ai_diagnostics (
  id TEXT PRIMARY KEY,
  metric_id TEXT DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'douyin',
  scope TEXT NOT NULL DEFAULT 'single',
  engine TEXT NOT NULL DEFAULT 'local_rule_engine',
  model TEXT NOT NULL DEFAULT 'rule-engine-v1',
  allow_paid_fallback INTEGER NOT NULL DEFAULT 0,
  health_score INTEGER NOT NULL DEFAULT 0,
  bottleneck_stage TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  hooks_json TEXT NOT NULL DEFAULT '[]',
  breakdowns_json TEXT NOT NULL DEFAULT '[]',
  cta_suggestions_json TEXT NOT NULL DEFAULT '[]',
  raw_report_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

-- 4. 跨平台发布/草稿任务与右豹 2h 回填台账
CREATE TABLE IF NOT EXISTS publish_jobs (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE NOT NULL,
  platform TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'preview_gate',
  safety_lock TEXT NOT NULL DEFAULT 'draft_only',
  status TEXT NOT NULL DEFAULT 'draft_ready',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  media_json TEXT NOT NULL DEFAULT '[]',
  preview_gate_token TEXT DEFAULT '',
  preview_approved INTEGER NOT NULL DEFAULT 0,
  preflight_json TEXT NOT NULL DEFAULT '{}',
  pan_package_id TEXT DEFAULT '',
  youbao_keyword TEXT DEFAULT '',
  published_at TEXT DEFAULT '',
  youbao_deadline_at TEXT DEFAULT '',
  youbao_backfilled_at TEXT DEFAULT '',
  external_url TEXT DEFAULT '',
  error_message TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_publish_jobs_platform_status
  ON publish_jobs(platform, status, created_at DESC);

-- 5. 高意向评论线索聚合收割表
CREATE TABLE IF NOT EXISTS comment_leads (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL DEFAULT 'douyin',
  content_item_id TEXT DEFAULT '',
  content_title TEXT DEFAULT '',
  author_name TEXT NOT NULL DEFAULT '',
  comment_text TEXT NOT NULL,
  intent_score INTEGER NOT NULL DEFAULT 0,
  intent_tags_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'new',
  reply_drafts_json TEXT NOT NULL DEFAULT '[]',
  selected_reply TEXT DEFAULT '',
  replied_at TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_comment_leads_score
  ON comment_leads(intent_score DESC, created_at DESC);

-- 6. 内容 ⇄ 网盘拉新 / 聚合搜盘 / GitHub Star 转化归因流水
CREATE TABLE IF NOT EXISTS synergy_attributions (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  content_id TEXT DEFAULT '',
  content_title TEXT NOT NULL DEFAULT '',
  pan_package_id TEXT DEFAULT '',
  pan_package_title TEXT NOT NULL DEFAULT '',
  guide_channel TEXT NOT NULL DEFAULT 'so_heyangai',
  guide_code TEXT NOT NULL DEFAULT '',
  clicks INTEGER NOT NULL DEFAULT 0,
  transfers INTEGER NOT NULL DEFAULT 0,
  github_stars_delta INTEGER NOT NULL DEFAULT 0,
  estimated_revenue_cny REAL NOT NULL DEFAULT 0,
  recorded_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 轻量支撑表 A：AES-256-GCM 密文金库（0 明文）
CREATE TABLE IF NOT EXISTS vault_secrets (
  key_name TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT 'general',
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  tag_b64 TEXT NOT NULL,
  masked_preview TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 轻量支撑表 B：3:4 批量图文工厂卡片与 Gate 2 审批态（含 V4.5 真 AI 生图元数据）
CREATE TABLE IF NOT EXISTS atelier_cards (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  seq_index INTEGER NOT NULL,
  total_planned INTEGER NOT NULL DEFAULT 1,
  topic TEXT NOT NULL,
  platform_target TEXT NOT NULL DEFAULT 'xiaohongshu',
  style_variant TEXT NOT NULL DEFAULT 'editorial_grid',
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  bullets_json TEXT NOT NULL DEFAULT '[]',
  cta_text TEXT NOT NULL DEFAULT '',
  svg_markup TEXT NOT NULL DEFAULT '',
  html_markup TEXT NOT NULL DEFAULT '',
  gate2_status TEXT NOT NULL DEFAULT 'pending_approval',
  status TEXT NOT NULL DEFAULT 'pilot_ready',
  engine TEXT NOT NULL DEFAULT 'local_template_engine',
  allow_paid_fallback INTEGER NOT NULL DEFAULT 0,
  render_mode TEXT NOT NULL DEFAULT 'template_card',
  aspect_ratio TEXT NOT NULL DEFAULT '3:4',
  image_style TEXT NOT NULL DEFAULT 'editorial_photo',
  image_prompt TEXT NOT NULL DEFAULT '',
  image_rel_path TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  image_provider_id TEXT NOT NULL DEFAULT '',
  image_provider_name TEXT NOT NULL DEFAULT '',
  image_model TEXT NOT NULL DEFAULT '',
  image_width INTEGER NOT NULL DEFAULT 0,
  image_height INTEGER NOT NULL DEFAULT 0,
  image_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_atelier_cards_batch
  ON atelier_cards(batch_id, seq_index ASC);

-- 轻量支撑表 C：6 席 AI Agent 协同运行记录
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  agent_target TEXT NOT NULL DEFAULT 'all',
  topic TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running',
  steps_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  finished_at TEXT DEFAULT ''
);

-- 轻量支撑表 D：Heyang Relay MV3 浏览器扩展客户端注册表
CREATE TABLE IF NOT EXISTS relay_clients (
  client_id TEXT NOT NULL,
  window_id TEXT NOT NULL,
  account_id TEXT NOT NULL DEFAULT '',
  platform_hints_json TEXT NOT NULL DEFAULT '[]',
  ext_version TEXT NOT NULL DEFAULT '1.0.0',
  mode_hint TEXT NOT NULL DEFAULT 'draft_only',
  server_mode TEXT NOT NULL DEFAULT 'social_draft_only',
  safety_lock TEXT NOT NULL DEFAULT 'draft_only',
  status TEXT NOT NULL DEFAULT 'online',
  last_seen_at TEXT NOT NULL,
  registered_at TEXT NOT NULL,
  PRIMARY KEY (client_id, window_id)
);

-- 轻量支撑表 E：Heyang Relay MV3 任务队列（强锁 draft_only）
CREATE TABLE IF NOT EXISTS relay_tasks (
  task_id TEXT PRIMARY KEY,
  target_client_id TEXT DEFAULT '',
  target_window_id TEXT DEFAULT '',
  platform TEXT NOT NULL,
  target_url TEXT NOT NULL DEFAULT '',
  action_type TEXT NOT NULL DEFAULT 'fill_draft',
  safety_lock TEXT NOT NULL DEFAULT 'draft_only',
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued',
  claimed_by_client_id TEXT DEFAULT '',
  claimed_by_window_id TEXT DEFAULT '',
  ack_message TEXT DEFAULT '',
  diagnostics_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_relay_tasks_status
  ON relay_tasks(status, created_at ASC);

-- 轻量支撑表 F：开放式多模型 AI 算力供应商路由配置（API Key 仅存金库键名，0 明文）
CREATE TABLE IF NOT EXISTS ai_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  preset TEXT NOT NULL,
  base_url TEXT NOT NULL,
  model_id TEXT NOT NULL,
  api_key_vault_key TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 0,
  is_free_or_local INTEGER NOT NULL DEFAULT 0,
  protocol TEXT NOT NULL DEFAULT 'openai_compat',
  capability TEXT NOT NULL DEFAULT 'text',
  extra_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_providers_active
  ON ai_providers(is_active DESC, updated_at DESC);

-- 轻量支撑表 G：工作台用户自定义设置（后台批跑省钱护栏、自定义落地页、社群与署名）
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`

const MIGRATION_COLUMNS = Object.freeze({
  social_accounts: [
    { name: 'platform_uid', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'profile_url', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'relay_window_id', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'avatar_url', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'followers_count', ddl: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'verified_status', ddl: "TEXT NOT NULL DEFAULT 'unverified'" },
    { name: 'last_synced_at', ddl: "TEXT NOT NULL DEFAULT ''" },
  ],
  ai_providers: [
    { name: 'capability', ddl: "TEXT NOT NULL DEFAULT 'text'" },
  ],
  atelier_cards: [
    { name: 'render_mode', ddl: "TEXT NOT NULL DEFAULT 'template_card'" },
    { name: 'aspect_ratio', ddl: "TEXT NOT NULL DEFAULT '3:4'" },
    { name: 'image_style', ddl: "TEXT NOT NULL DEFAULT 'editorial_photo'" },
    { name: 'image_prompt', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'image_rel_path', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'image_url', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'image_provider_id', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'image_provider_name', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'image_model', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'image_width', ddl: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'image_height', ddl: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'image_bytes', ddl: 'INTEGER NOT NULL DEFAULT 0' },
  ],
})

export function runAutoMigrations(db) {
  for (const [tableName, columns] of Object.entries(MIGRATION_COLUMNS)) {
    const existingRows = db.prepare(`PRAGMA table_info(${tableName})`).all()
    const existingCols = new Set(existingRows.map((r) => String(r.name || '')))
    for (const col of columns) {
      if (!existingCols.has(col.name)) {
        db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${col.name} ${col.ddl}`)
      }
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_ai_providers_capability_active ON ai_providers(capability, is_active DESC, updated_at DESC)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_social_accounts_platform_uid ON social_accounts(platform, platform_uid)')
}

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }
  const db = new DatabaseSync(dbPath)
  db.exec(SCHEMA_SQL)
  runAutoMigrations(db)
  return db
}

export function safeJsonParse(raw, fallback) {
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

export function nowIso() {
  return new Date().toISOString()
}
