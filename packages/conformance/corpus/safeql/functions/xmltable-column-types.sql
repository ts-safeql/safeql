--# setup
CREATE DOMAIN score AS integer CHECK (VALUE >= 0);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  body xml NOT NULL CHECK (body IS DOCUMENT)
);

INSERT INTO note (body) VALUES
  ('<rows><row id="1"><label>a</label><score>3</score><price>1.5</price></row><row id="2"/></rows>'),
  ('<rows/>');

--# when a query collects the columns of XMLTABLE()
--# then array_agg() and ARRAY() have elements of the declared type
SELECT array_agg(x.id) AS ids, array_agg(x.label) AS labels, array_agg(x.pos) AS positions,
  ARRAY(SELECT y.label FROM XMLTABLE('/rows/row' PASSING n.body COLUMNS label text PATH 'label') y) AS own
FROM note n, XMLTABLE('/rows/row' PASSING n.body
  COLUMNS id int PATH '@id' NOT NULL, label text PATH 'label', pos FOR ORDINALITY) x
GROUP BY n.id
--> { ids: number[]; labels: (string | null)[]; positions: number[]; own: (string | null)[] }

--# when JSON is built from the columns of XMLTABLE()
--# then the fields have the declared types
SELECT n.id, jsonb_agg(x) AS rows, jsonb_build_object('label', max(x.label)) AS last
FROM note n, XMLTABLE('/rows/row' PASSING n.body
  COLUMNS id int PATH '@id' NOT NULL, label text PATH 'label', pos FOR ORDINALITY,
    points score PATH 'score', price numeric(10,2) PATH 'price', raw xml PATH 'label') x
GROUP BY n.id
--> { id: number; rows: { id: number; label: string | null; pos: number; points: number | null; price: number | null; raw: string | null }[]; last: { label: string | null } }
