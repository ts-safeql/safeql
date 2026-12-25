--# setup
CREATE TYPE mood AS ENUM ('happy', 'sad');
CREATE DOMAIN rating AS int;
CREATE DOMAIN top_rating AS rating;
CREATE DOMAIN visit_day AS date;
CREATE DOMAIN answer AS boolean;
CREATE DOMAIN settings AS jsonb;
CREATE DOMAIN price AS numeric;
CREATE DOMAIN member_mood AS mood;

CREATE TABLE member (
  id int PRIMARY KEY,
  rating rating NOT NULL,
  last_rating rating,
  top_rating top_rating NOT NULL,
  mood member_mood NOT NULL,
  ratings rating[] NOT NULL,
  visits visit_day[] NOT NULL,
  answers answer[] NOT NULL,
  settings settings[] NOT NULL,
  prices price[] NOT NULL
);

INSERT INTO member VALUES
  (1, 4, NULL, 5, 'happy', '{1,2}', '{2020-01-01}', '{t}', '{"{\"theme\": \"dark\"}"}', '{1.5}'),
  (2, 3, 2, 5, 'sad', '{3,4}', '{2020-01-02}', '{f}', '{1}', '{2.5}');

--# when a column is an array of a domain
--# then each element is the text PostgreSQL sends
SELECT ratings, visits, answers, settings, prices FROM member
--> { ratings: string[]; visits: string[]; answers: string[]; settings: string[]; prices: string[] }

--# when a query builds an array of a domain
--# then array_agg() gives strings, and null for a NULL value
SELECT array_agg(rating) AS ratings, array_agg(last_rating) AS last_ratings, array_agg(top_rating) AS top_ratings
FROM member
GROUP BY mood
--> { ratings: string[]; last_ratings: (string | null)[]; top_ratings: string[] }

--# then ARRAY[] and ARRAY() give strings, and null for a NULL value
SELECT ARRAY[rating] AS one, ARRAY[last_rating] AS last, ARRAY(SELECT m.rating FROM member m) AS every
FROM member
--> { one: string[]; last: (string | null)[]; every: string[] }

--# then a cast to the domain's array gives strings
SELECT '{1,2}'::rating[] AS typed, ARRAY[id]::rating[] AS built FROM member
--> { typed: string[]; built: string[] }

--# then two-dimensional arrays hold arrays of strings, and || a flat one
SELECT ARRAY[[rating, rating], [rating, rating]] AS grid, ARRAY[ratings] AS nested, ratings || rating AS appended
FROM member
--> { grid: string[][]; nested: string[][]; appended: string[] }

--# then a domain over an enum keeps the labels
SELECT array_agg(mood) AS moods FROM member GROUP BY id
--> { moods: ('happy' | 'sad')[] }

--# when PostgreSQL turns the array back into the base type
--# then the elements are numbers
SELECT ARRAY[rating, 1] AS mixed, ARRAY[rating + 1] AS computed, ratings || 1 AS appended, ratings::int[] AS plain
FROM member
--> { mixed: number[]; computed: number[]; appended: number[]; plain: number[] }

--# when an element is read out of the array
--# then it has the domain's base type
SELECT ratings[1] AS first_rating, unnest(visits) AS visit FROM member
--> { first_rating: number | null; visit: Date }

--# when the array is turned into JSON
--# then the elements are JSON numbers and booleans
SELECT to_jsonb(ARRAY[rating]) AS built, to_jsonb(answers) AS answers, json_build_object('ratings', ratings) AS stored
FROM member
--> { built: number[]; answers: boolean[]; stored: { ratings: number[] } }
