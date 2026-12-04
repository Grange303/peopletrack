-- Fill-in fields for contract documents (dropdowns, dates, text the worker
-- completes before signing). Applied to the PeopleTrack `documents` table.
-- Idempotent; safe to run again.

alter table documents add column if not exists fields jsonb default '[]'::jsonb;
