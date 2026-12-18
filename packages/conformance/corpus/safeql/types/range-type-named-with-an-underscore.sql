--# setup
CREATE TYPE _span AS RANGE (subtype = int4);
CREATE TABLE item (span _span NOT NULL, spans _span[] NOT NULL);

--# when the name of a range type starts with an underscore
--# then its values are ranges, not arrays
SELECT i.span, i.spans, jsonb_build_object('span', i.span, 'spans', i.spans) AS built FROM item i
--> { span: string; spans: string[]; built: { span: string; spans: string[] } }
