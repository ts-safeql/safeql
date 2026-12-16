--# setup
CREATE TABLE doc (body xml);
INSERT INTO doc VALUES (NULL);

--# when a JSON field is an XML expression
--# then XML is a string and IS DOCUMENT is a boolean
SELECT jsonb_build_object('body', xmlconcat(d.body), 'single', d.body IS DOCUMENT, 'text', xmlserialize(CONTENT d.body AS text)) AS j FROM doc d
--> { j: { body: string | null; single: boolean | null; text: string | null } }
