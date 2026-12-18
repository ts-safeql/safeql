--# setup

CREATE TABLE item_log (
  sensor_id integer NOT NULL,
  taken_at date NOT NULL,
  reading numeric
) PARTITION BY RANGE (taken_at);
CREATE TABLE item_log_2025 PARTITION OF item_log
  FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');

--# when a table is partitioned by range
--# then only the column the partitioned table leaves optional is nullable
SELECT sensor_id, taken_at, reading FROM item_log
--> { sensor_id: number; taken_at: Date; reading: string | null }

--# then a partition's columns match the partitioned table's types
SELECT sensor_id, taken_at FROM item_log_2025
--> { sensor_id: number; taken_at: Date }
