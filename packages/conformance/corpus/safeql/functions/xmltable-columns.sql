--# when XMLTABLE defines columns
--# then the XMLTABLE columns are nullable
SELECT x.id, x.label
FROM XMLTABLE('/rows/row' PASSING ('<rows><row id="1"><label>a</label></row></rows>'::xml)
  COLUMNS id integer PATH '@id', label text PATH 'label', pos FOR ORDINALITY) AS x
--> { id: number | null; label: string | null }
--~ id is never null: the document's one row has an id and a label
--~ label is never null: the document's one row has an id and a label

--# then a column declared NOT NULL comes back as non-null
SELECT x.id
FROM XMLTABLE('/rows/row' PASSING ('<rows><row id="1"/></rows>'::xml)
  COLUMNS id integer PATH '@id' NOT NULL) AS x
--> { id: number }
