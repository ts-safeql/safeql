--# setup

CREATE TYPE money_pair AS (amount numeric, currency text);
CREATE DOMAIN tag_list AS text[] CHECK (cardinality(VALUE) <= 10);

CREATE TABLE item_detail (
  labels tag_list NOT NULL DEFAULT '{}',
  prices money_pair[] NOT NULL DEFAULT '{}',
  grid int[][]
);

--# when a column is a domain over an array or an array of composites
--# then tag_list and money_pair[] are string arrays, subscripts nullable
SELECT l.labels, l.labels[1] AS first_label, l.prices, l.grid
FROM item_detail l
--> { labels: string[]; first_label: string | null; prices: string[]; grid: number[] | null }

--# then the first money_pair element and the amount field are nullable
SELECT l.prices[1] AS first_price, (l.prices[1]).amount AS first_amount
FROM item_detail l
--> { first_price: string | null; first_amount: string | null }
