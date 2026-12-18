--# setup
CREATE TYPE money_pair AS (amount int, currency text);
CREATE DOMAIN price AS money_pair;
CREATE DOMAIN score_list AS int[];
CREATE TYPE offer AS (price money_pair, scores int[], tags text[]);
CREATE TABLE item (offer offer NOT NULL, price price NOT NULL, scores score_list NOT NULL, offers offer[] NOT NULL);

--# when a JSON field selects part of a composite or array value
--# then every step of the selection is typed
SELECT jsonb_build_object('amount', (i.offer).price.amount, 'score', (i.offer).scores[1], 'tags', (i.offer).tags, 'some', (i.offer).tags[1:2], 'currency', (i.offers[1]).price.currency) AS part FROM item i
--> { part: { amount: number | null; score: number | null; tags: string[] | null; some: string[] | null; currency: string | null } }

--# then a domain is read as the type under it
SELECT jsonb_build_object('amount', (i.price).amount, 'score', i.scores[1]) AS part FROM item i
--> { part: { amount: number | null; score: number | null } }
