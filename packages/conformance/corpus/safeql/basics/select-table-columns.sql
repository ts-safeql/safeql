--# setup
CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL
);

CREATE TABLE all_types (
  id SERIAL PRIMARY KEY NOT NULL,
  text_column TEXT NOT NULL,
  varchar_column VARCHAR(255) NOT NULL,
  char_column CHAR(10) NOT NULL,
  int_column INTEGER NOT NULL,
  smallint_column SMALLINT NOT NULL,
  bigint_column BIGINT NOT NULL,
  decimal_column DECIMAL(10, 2) NOT NULL,
  numeric_column NUMERIC(14, 4) NOT NULL,
  real_column REAL NOT NULL,
  double_column DOUBLE PRECISION NOT NULL,
  serial_column SERIAL NOT NULL,
  bigserial_column BIGSERIAL NOT NULL,
  boolean_column BOOLEAN NOT NULL,
  date_column DATE NOT NULL,
  time_column TIME NOT NULL,
  time_with_timezone_column TIME WITH TIME ZONE NOT NULL,
  timestamp_column TIMESTAMP NOT NULL,
  timestamp_with_timezone_column TIMESTAMP WITH TIME ZONE NOT NULL,
  interval_column INTERVAL NOT NULL,
  uuid_column UUID NOT NULL,
  json_column JSON NOT NULL,
  jsonb_column JSONB NOT NULL,
  array_text_column TEXT[] NOT NULL,
  array_int_column INTEGER[] NOT NULL,
  bytea_column BYTEA NOT NULL,
  inet_column INET NOT NULL,
  cidr_column CIDR NOT NULL,
  macaddr_column MACADDR NOT NULL,
  macaddr8_column MACADDR8 NOT NULL,
  tsvector_column TSVECTOR NOT NULL,
  tsquery_column TSQUERY NOT NULL,
  xml_column XML NOT NULL,
  point_column POINT NOT NULL,
  line_column LINE NOT NULL,
  lseg_column LSEG NOT NULL,
  box_column BOX NOT NULL,
  path_column PATH NOT NULL,
  polygon_column POLYGON NOT NULL,
  circle_column CIRCLE NOT NULL,
  money_column MONEY NOT NULL,
  bit_column BIT(3) NOT NULL,
  bit_varying_column BIT VARYING(5) NOT NULL
);

--# when columns are selected from a table
--# then integer and text columns come back as number and string
SELECT id, first_name, last_name from member LIMIT 1
--> { id: number; first_name: string; last_name: string }

--# then SELECT * gives each built-in column type its TypeScript type
SELECT * FROM all_types
--> { id: number; text_column: string; varchar_column: string; char_column: string; int_column: number; smallint_column: number; bigint_column: string; decimal_column: string; numeric_column: string; real_column: number; double_column: number; serial_column: number; bigserial_column: string; boolean_column: boolean; date_column: Date; time_column: string; time_with_timezone_column: string; timestamp_column: Date; timestamp_with_timezone_column: Date; interval_column: string; uuid_column: string; json_column: any; jsonb_column: any; array_text_column: string[]; array_int_column: number[]; bytea_column: any; inet_column: string; cidr_column: string; macaddr_column: string; macaddr8_column: string; tsvector_column: string; tsquery_column: string; xml_column: string; point_column: string; line_column: string; lseg_column: string; box_column: string; path_column: string; polygon_column: string; circle_column: string; money_column: string; bit_column: string; bit_varying_column: string }

--# then a quoted camelCase alias comes back as written
SELECT first_name as "firstName" from member LIMIT 1
--> { firstName: string }

--# then a string literal after a star comes back as a string
SELECT *, 'x' AS label FROM member
--> { id: number; first_name: string; last_name: string; label: string }
