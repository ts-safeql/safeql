--# setup
CREATE TYPE role AS ENUM ('owner', 'admin', 'editor', 'contributor', 'viewer', 'guest');

CREATE TABLE member_assignment (
  role role NOT NULL
);

CREATE TABLE test_date_column (
    date_col DATE NOT NULL,
    date_array date[] NOT NULL,
    instant_arr timestamptz[] NOT NULL,
    time_arr time[] NOT NULL,
    timetz_arr timetz[] NOT NULL,
    local_date_time_arr timestamp[] NOT NULL,
    nullable_date_arr date[] NULL
);

CREATE TYPE my_enum AS ENUM ('A', 'B', 'C');

CREATE TABLE test_tbl (col my_enum[] NOT NULL);

--# when a column has a date or enum type
--# then date and timestamp columns come back as Date, time columns as string
SELECT * FROM test_date_column
--> { date_col: Date; date_array: Date[]; instant_arr: Date[]; time_arr: string[]; timetz_arr: string[]; local_date_time_arr: Date[]; nullable_date_arr: Date[] | null }

--# then an enum column comes back as a union of the enum labels
SELECT role from member_assignment
--> { role: 'owner' | 'admin' | 'editor' | 'contributor' | 'viewer' | 'guest' }

--# then an enum array column comes back as an array of the label union
SELECT col FROM test_tbl
--> { col: ('A' | 'B' | 'C')[] }
