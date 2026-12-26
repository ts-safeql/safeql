--# options {"overrides":{"types":{"rating":"Rating","date":"LocalDate","_price":"Price[]","labels":"Labels"}}}

--# setup
CREATE DOMAIN rating AS int;
CREATE DOMAIN visit_day AS date;
CREATE DOMAIN price AS int;
CREATE DOMAIN labels AS text[];
CREATE DOMAIN answer AS boolean;

CREATE TABLE member (
  ratings rating[] NOT NULL,
  visits visit_day[] NOT NULL,
  prices price[] NOT NULL,
  versions labels[] NOT NULL,
  answers answer[] NOT NULL
);

INSERT INTO member VALUES ('{1}', '{2020-01-01}', '{2}', '{"{a}"}', '{t}');

--# when the overrides option maps a domain, its base type or its array type
--# then an array of the domain uses the override, and other domains stay strings
SELECT ratings, visits, prices, versions, answers FROM member
--> { ratings: Rating[]; visits: LocalDate[]; prices: Price[]; versions: Labels[]; answers: string[] }
