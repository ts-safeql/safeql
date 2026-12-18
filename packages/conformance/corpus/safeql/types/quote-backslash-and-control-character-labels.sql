--# setup
CREATE TYPE quoted_enum AS ENUM ('ok', 'it''s', 'a\b');
CREATE TYPE control_enum AS ENUM (E'line\nbreak', E'tab\tchar', E'carriage\rreturn');

CREATE TABLE test_quoted_enum (
  col quoted_enum NOT NULL
);

CREATE TABLE test_control_enum (
  col control_enum NOT NULL
);

--# when an enum label or string literal has a quote, backslash or control char
--# then enum labels with a quote or backslash are escaped
SELECT col FROM test_quoted_enum
--> { col: 'ok' | 'it\'s' | 'a\\b' }

--# then enum labels with newline, tab and carriage return are escaped
SELECT col FROM test_control_enum
--> { col: 'line\nbreak' | 'tab\tchar' | 'carriage\rreturn' }

--# then string literals with a quote or backslash are escaped
SELECT 'it''s' AS quoted, 'a\b' AS path
--> { quoted: 'it\'s'; path: 'a\\b' }
