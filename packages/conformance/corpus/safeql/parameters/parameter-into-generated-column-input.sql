--# setup
CREATE TABLE ledger (
  region text NOT NULL,
  amount integer,
  total integer GENERATED ALWAYS AS (coalesce(amount, 0)) STORED
) PARTITION BY LIST (region);
CREATE TABLE ledger_eu PARTITION OF ledger (total GENERATED ALWAYS AS (amount * 2) STORED) FOR VALUES IN ('eu');
CREATE TABLE ledger_us PARTITION OF ledger FOR VALUES IN ('us');

--# when a parameter fills the input of a generated column
--# then the parent's total is nullable, since a partition computes it another way
INSERT INTO ledger (region, amount) VALUES ('eu', $1) RETURNING total
--> { total: number | null }

--# then the partition that keeps the parent's expression returns total as non-null
INSERT INTO ledger_us (region, amount) VALUES ('us', $1) RETURNING total
--> { total: number }

--# then the partition with its own expression returns total as nullable
INSERT INTO ledger_eu (region, amount) VALUES ('eu', $1) RETURNING total
--> { total: number | null }
