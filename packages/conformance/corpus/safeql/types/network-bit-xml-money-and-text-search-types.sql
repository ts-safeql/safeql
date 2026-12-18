--# setup
CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name name NOT NULL,
  rate money NOT NULL,
  flags bit(4) NOT NULL,
  features varbit,
  network inet,
  subnet cidr NOT NULL,
  device macaddr NOT NULL,
  device8 macaddr8,
  peers inet[] NOT NULL,
  floor_plan xml,
  search tsvector NOT NULL,
  key uuid NOT NULL DEFAULT gen_random_uuid()
);

CREATE TABLE request (
  item_id int NOT NULL REFERENCES item (id),
  member text NOT NULL,
  query tsquery
);

--# when network, bit, xml, money and text search columns are selected
--# then inet, cidr and macaddr columns come back as string
SELECT r.network, r.subnet, r.device, r.device8, r.peers
FROM item r
--> { network: string | null; subnet: string; device: string; device8: string | null; peers: string[] }

--# then bit and varbit columns come back as string
SELECT r.flags, r.features
FROM item r
--> { flags: string; features: string | null }

--# then xml, tsvector and tsquery columns come back as string
SELECT r.floor_plan, r.search, b.query
FROM item r
JOIN request b ON b.item_id = r.id
--> { floor_plan: string | null; search: string; query: string | null }

--# then name, money and uuid columns come back as string
SELECT r.name, r.rate, r.key
FROM item r
--> { name: string; rate: string; key: string }

--# when built-in functions take bit, xml, money, network and search values
--# then to_tsvector() is a string; plainto_tsquery(), ts_rank() and @@ nullable
SELECT to_tsvector('english', b.member) AS doc, plainto_tsquery('english', b.member) AS q, ts_rank(r.search, b.query) AS rank, r.search @@ b.query AS hit
FROM request b
JOIN item r ON r.id = b.item_id
--> { doc: string; q: string | null; rank: number | null; hit: boolean | null }
--~ q is never null: plainto_tsquery() of the not-null member is never NULL

--# then bits is a number and broadcast a string; the rest are nullable
SELECT host(r.network) AS host, masklen(r.subnet) AS bits, r.network << r.subnet AS inside, broadcast(r.subnet) AS broadcast, family(r.network) AS family
FROM item r
--> { host: string | null; bits: number; inside: boolean | null; broadcast: string; family: number | null }

--# then &, ::int, get_bit() and bit_count() of a NOT NULL bit are non-null
SELECT r.flags & B'1010' AS masked, r.flags::int AS as_int, get_bit(r.flags, 0) AS first, bit_count(r.flags) AS ones
FROM item r
--> { masked: string; as_int: number; first: number; ones: string }

--# then xmlelement(), xpath() and xmlforest() results are nullable
SELECT xmlelement(name item, r.name) AS element, xpath('/plan/@floors', r.floor_plan) AS floors, xmlforest(r.id, r.name) AS forest
FROM item r
--> { element: string | null; floors: string[] | null; forest: string | null }
--~ element is never null: xmlelement() always builds an element
--~ forest is never null: id and name are not null, so xmlforest() has elements

--# then xmlagg() and XMLSERIALIZE results are nullable
SELECT xmlagg(xmlelement(name member, b.member)) AS members, XMLSERIALIZE(CONTENT xmlelement(name x, 1) AS text) AS text_form
FROM request b
--> { members: string | null; text_form: string | null }
--~ text_form is never null: XMLSERIALIZE() of a built element is its text

--# then money arithmetic, casts and sum() OVER come back as string
SELECT r.rate * 2 AS double_rate, r.rate::numeric AS rate_number, sum(r.rate) OVER () AS total
FROM item r
--> { double_rate: string; rate_number: string; total: string }
