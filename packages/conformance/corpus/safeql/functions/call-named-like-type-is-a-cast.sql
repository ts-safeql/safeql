--# setup

CREATE TABLE member (
  first_name text NOT NULL,
  short_name varchar(20) NOT NULL,
  nickname varchar(20)
);

CREATE DOMAIN length AS varchar;
CREATE DOMAIN max AS text;
CREATE TYPE ceil;
CREATE FUNCTION ceil_in(cstring) RETURNS ceil LANGUAGE internal IMMUTABLE STRICT AS 'int4in';
CREATE FUNCTION ceil_out(ceil) RETURNS cstring LANGUAGE internal IMMUTABLE STRICT AS 'int4out';
CREATE TYPE ceil (INPUT = ceil_in, OUTPUT = ceil_out, LIKE = integer);

--# when a domain or base type has the name of a function
--# then length() of varchar is a domain cast string, of text a number
SELECT length(short_name) AS cast_value, length(first_name) AS real_length FROM member
--> { cast_value: string; real_length: number }

--# then the cast of a nullable varchar column is nullable
SELECT length(nickname) AS cast_value FROM member
--> { cast_value: string | null }

--# then ceil('5') is a cast to the type ceil, ceil(2.5) a numeric string
SELECT ceil('5') AS cast_value, ceil(2.5) AS real_ceil
--> { cast_value: string; real_ceil: string }

--# then max() of a varchar column is a cast to the domain max
SELECT max(short_name) AS value FROM member
--> { value: string }

--# then max() of a text column runs the aggregate and comes back nullable
SELECT max(first_name) AS value FROM member
--> { value: string | null }
