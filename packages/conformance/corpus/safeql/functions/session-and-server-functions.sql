--# when a built-in function describes the session or the server
--# then each result is non-null
SELECT pg_backend_pid() AS pid, version() AS version, current_database() AS database, pg_current_xact_id()::text AS xact, txid_current() AS txid, pg_postmaster_start_time() AS started_at
--> { pid: number; version: string; database: string; xact: string; txid: string; started_at: Date }

--# when a built-in function takes no argument
--# then timeofday() and pi() are non-null
SELECT timeofday() AS today, pi() AS pi
--> { today: string; pi: number }
