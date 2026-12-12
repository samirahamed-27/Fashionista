-- Step 2: Extend outfit_logs with selected_items snapshot, swap_options, and flat-lay card URL

ALTER TABLE outfit_logs
  ADD COLUMN IF NOT EXISTS selected_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS swap_options jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS card_image_url text NULL;
