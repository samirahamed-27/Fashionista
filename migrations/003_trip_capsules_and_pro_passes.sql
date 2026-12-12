-- Step 3: Additive trip_capsules and pro_passes tables (never modifies breeze tables)

CREATE TABLE IF NOT EXISTS trip_capsules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_hash text NOT NULL,
  destination_city text NOT NULL,
  days integer NOT NULL CHECK (days BETWEEN 1 AND 7),
  occasion_text text NOT NULL,
  weather_forecast jsonb NOT NULL DEFAULT '{}'::jsonb,
  capsule_item_ids uuid[] NOT NULL DEFAULT '{}',
  capsule_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  daily_outfits jsonb NOT NULL DEFAULT '[]'::jsonb,
  missing_piece jsonb NULL,
  packing_tip text NULL,
  card_image_url text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trip_capsules_user_created
  ON trip_capsules (user_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS pro_passes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_hash text NOT NULL,
  stripe_session_id text NOT NULL UNIQUE,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pro_passes_user_created
  ON pro_passes (user_hash, created_at DESC);
