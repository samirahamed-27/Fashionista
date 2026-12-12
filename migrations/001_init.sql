-- Fashionista Core Wardrobe & Hybrid Vector Search Schema
-- Compatible with PostgreSQL 15+ / Supabase / Neon with pgvector

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS closet_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_hash text NOT NULL,
  source_image_url text NOT NULL,
  cutout_image_url text NOT NULL,
  category text NOT NULL CHECK (
    category IN ('top', 'bottom', 'shoes', 'outerwear', 'dress', 'accessory')
  ),
  formality smallint NOT NULL CHECK (formality BETWEEN 1 AND 5),
  weather_tags text[] NOT NULL DEFAULT '{}',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  search_text text NOT NULL,
  embedding vector(1536) NOT NULL,
  visual_embedding vector(512) NULL,
  wear_count integer NOT NULL DEFAULT 0,
  last_worn_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_closet_items_user_category
  ON closet_items (user_hash, category);

CREATE INDEX IF NOT EXISTS idx_closet_items_metadata_gin
  ON closet_items USING GIN (metadata);

CREATE INDEX IF NOT EXISTS idx_closet_items_embedding_hnsw
  ON closet_items USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

CREATE TABLE IF NOT EXISTS outfit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_hash text NOT NULL,
  occasion_text text NOT NULL,
  weather_context jsonb NOT NULL DEFAULT '{}'::jsonb,
  item_ids uuid[] NOT NULL DEFAULT '{}',
  accepted boolean NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outfit_logs_user_created
  ON outfit_logs (user_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS conversation_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_hash text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  redacted_text text NOT NULL,
  media_count integer NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conversation_turns_user_created
  ON conversation_turns (user_hash, created_at DESC);
