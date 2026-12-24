-- Explicit QA approval is required even for a rehearsal. A missing commit switch rolls back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='opt075_isolated_qa'
    AND nspowner = current_user::regrole) THEN
    RAISE EXCEPTION 'Missing isolated QA marker';
  END IF;
END;
$guard$;
\ir contract.sql
\if :qa_valid
\else
  \echo :qa_blockers
  DO $$ BEGIN RAISE EXCEPTION 'QA contract mismatch'; END $$;
\endif
\set opt075_undo :qa_undo
\echo Keep the first nonempty undo block for this target only
\echo :opt075_undo
SELECT :'qa_grants' WHERE :'qa_grants' <> '' \gexec
\ir contract.sql
SELECT :qa_missing = 0 AND :'qa_valid'::boolean AS verified \gset
\if :verified
\else
  DO $$ BEGIN RAISE EXCEPTION 'QA verification failed'; END $$;
\endif
\if :{?opt075_commit}
  \if :opt075_commit
    COMMIT;
  \else
    ROLLBACK;
  \endif
\else
  ROLLBACK;
\endif
