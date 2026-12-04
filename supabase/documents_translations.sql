-- Cached pre-translations for contract documents (so workers open contracts
-- instantly in their language). Stored as { "<lang>": { text, labels } }.
-- Run this ONCE in the Supabase SQL editor BEFORE deploying the pre-translate
-- build. Idempotent; safe to run again.

alter table documents add column if not exists translations jsonb default '{}'::jsonb;
