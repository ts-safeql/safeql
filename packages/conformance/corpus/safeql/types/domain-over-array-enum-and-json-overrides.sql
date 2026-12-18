--# options {"overrides":{"types":{"tag_list":"TagList","mood_domain":"MoodDomain","settings":"Settings"}}}

--# setup
CREATE TYPE mood AS ENUM ('happy', 'sad');
CREATE DOMAIN tag_list AS text[];
CREATE DOMAIN mood_domain AS mood;
CREATE DOMAIN settings AS jsonb;
CREATE DOMAIN plain_tags AS text[];

CREATE TABLE member (
  tags tag_list NOT NULL,
  mood mood_domain NOT NULL,
  settings settings NOT NULL,
  other_tags plain_tags NOT NULL
);

INSERT INTO member VALUES ('{a,b}', 'happy', '{"theme": "dark"}', '{c}');

--# when the overrides option maps a domain over an array, enum or json type
--# then a column of an overridden domain comes back as the override type
SELECT tags, mood, settings FROM member
--> { tags: TagList; mood: MoodDomain; settings: Settings }

--# then a domain over an array without an override keeps the array type
SELECT other_tags FROM member
--> { other_tags: string[] }
