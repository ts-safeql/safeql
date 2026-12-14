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
