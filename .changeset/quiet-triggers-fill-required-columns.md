---
"@ts-safeql/generate": patch
---

Skip missing NOT NULL column checks when an enabled BEFORE INSERT row trigger on the table or one of its partitions can fill the column.
