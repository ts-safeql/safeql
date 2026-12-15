--# options {"overrides":{"types":{"overriden_enum":"OverridenEnum","overriden_domain":"OverridenDomain"}}}

--# setup

CREATE TYPE overriden_enum AS ENUM ('foo', 'bar');

CREATE TABLE test_overriden_enum (
  col overriden_enum NOT NULL,
  nullable_col overriden_enum
);

CREATE DOMAIN overriden_domain AS TEXT CHECK (VALUE ~ '^[0-9]{3}-[0-9]{3}-[0-9]{4}$');

CREATE TABLE test_overriden_domain (
  col overriden_domain NOT NULL,
  nullable_col overriden_domain
);

--# when the overrides option maps an enum and a domain to TypeScript types
--# then an overridden enum column comes back as the override type
SELECT * FROM test_overriden_enum
--> { col: OverridenEnum; nullable_col: OverridenEnum | null }

--# then an overridden domain column comes back as the override type
SELECT * FROM test_overriden_domain
--> { col: OverridenDomain; nullable_col: OverridenDomain | null }
