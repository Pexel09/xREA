-- Fix-prompt cache (template prompts now, LLM-generated prompts later).
--
-- Keyed by (finding_id, file_hash): finding_id is a stable signature of
-- the finding (category, rule, file, line, title), file_hash is a hash of
-- the flagged file's relevant excerpt. A prompt is regenerated only when
-- the file changes; stale rows for old hashes are simply never read again.
-- This table stores remediation text only — never findings, never secrets.

CREATE TABLE IF NOT EXISTS fix_prompts (
  finding_id    TEXT NOT NULL,
  prompt_text   TEXT NOT NULL,
  generated_by  TEXT NOT NULL CHECK (generated_by IN ('template', 'llm')),
  file_hash     TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (finding_id, file_hash)
);
