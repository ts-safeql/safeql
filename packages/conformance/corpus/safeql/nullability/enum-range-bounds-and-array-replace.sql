--# setup
CREATE TYPE mood AS ENUM ('calm', 'busy', 'away');

CREATE TABLE member (
  id integer PRIMARY KEY,
  mood mood,
  tags text[] NOT NULL,
  old_tags text[],
  shift tstzrange NOT NULL,
  leave daterange
);

INSERT INTO member VALUES (1, NULL, '{a}', NULL, '[2026-01-01, 2026-01-02)', NULL);

--# when an enum function reads only the type of its argument
--# then enum_first(), enum_last() and enum_range() are non-null for a NULL value
SELECT enum_first(mood) AS first, enum_last(mood) AS last, enum_range(mood, NULL) AS from_mood FROM member
--> { first: 'calm' | 'busy' | 'away'; last: 'calm' | 'busy' | 'away'; from_mood: ('calm' | 'busy' | 'away')[] }

--# when lower_inc() or upper_inc() reads a range
--# then a not-null range gives a non-null boolean
SELECT lower_inc(shift) AS starts_inclusive, upper_inc(shift) AS ends_inclusive FROM member
--> { starts_inclusive: boolean; ends_inclusive: boolean }

--# then a nullable range gives a nullable boolean
SELECT lower_inc(leave) AS starts_inclusive, upper_inc(leave) AS ends_inclusive FROM member
--> { starts_inclusive: boolean | null; ends_inclusive: boolean | null }

--# when array_replace() replaces an element
--# then a not-null array gives back an array, whatever it replaces
SELECT array_replace(tags, 'a', NULL) AS cleared, array_replace(tags, NULL, 'b') AS filled FROM member
--> { cleared: (string | null)[]; filled: string[] }

--# then a nullable array gives a nullable array
SELECT array_replace(old_tags, 'a', 'b') AS renamed FROM member
--> { renamed: string[] | null }
