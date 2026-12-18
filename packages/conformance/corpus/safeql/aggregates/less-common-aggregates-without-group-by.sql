--# setup
CREATE TABLE team (
  id integer PRIMARY KEY
);

CREATE TABLE member (
  first_name text NOT NULL,
  team_id integer NOT NULL REFERENCES team (id),
  active boolean NOT NULL,
  flags integer NOT NULL,
  score double precision NOT NULL,
  rating numeric NOT NULL,
  nicknames text[] NOT NULL,
  profile xml NOT NULL
);

--# when a less common aggregate is taken without GROUP BY
--# then bool_and(), bool_or() and every() are nullable
SELECT bool_and(active) AS all_active, bool_or(active) AS any_active, every(active) AS every_active FROM member
--> { all_active: boolean | null; any_active: boolean | null; every_active: boolean | null }

--# then bit_and() and bit_or() are nullable
SELECT bit_and(flags) AS common_flags, bit_or(flags) AS any_flags FROM member
--> { common_flags: number | null; any_flags: number | null }

--# then stddev() and variance() are nullable
SELECT stddev(score) AS sd, stddev_samp(score) AS sd_samp, stddev_pop(score) AS sd_pop, variance(rating) AS var, var_samp(rating) AS var_samp, var_pop(rating) AS var_pop FROM member
--> { sd: number | null; sd_samp: number | null; sd_pop: number | null; var: string | null; var_samp: string | null; var_pop: string | null }

--# then corr() and the covariances are nullable
SELECT corr(score, flags) AS c, covar_pop(score, flags) AS cp, covar_samp(score, flags) AS cs FROM member
--> { c: number | null; cp: number | null; cs: number | null }

--# then the regression aggregates are nullable except regr_count()
SELECT regr_slope(score, flags) AS slope, regr_intercept(score, flags) AS intercept, regr_r2(score, flags) AS r2, regr_avgx(score, flags) AS avgx, regr_avgy(score, flags) AS avgy, regr_sxx(score, flags) AS sxx, regr_syy(score, flags) AS syy, regr_sxy(score, flags) AS sxy, regr_count(score, flags) AS pairs FROM member
--> { slope: number | null; intercept: number | null; r2: number | null; avgx: number | null; avgy: number | null; sxx: number | null; syy: number | null; sxy: number | null; pairs: string }

--# then xmlagg() and string_agg() are nullable
SELECT xmlagg(profile) AS profiles, string_agg(first_name, ',') AS names FROM member
--> { profiles: string | null; names: string | null }

--# then array_agg() of an array column is a nullable 2D array
SELECT array_agg(nicknames) AS nickname_sets FROM member
--> { nickname_sets: string[][] | null }

--# when a less common aggregate is taken in a scalar subquery
--# then every aggregate except regr_count() is nullable
SELECT t.id, (SELECT bool_or(m.active) FROM member m WHERE m.team_id = t.id) AS any_active, (SELECT variance(m.score) FROM member m WHERE m.team_id = t.id) AS spread, (SELECT regr_count(m.score, m.flags) FROM member m WHERE m.team_id = t.id) AS pairs FROM team t
--> { id: number; any_active: boolean | null; spread: number | null; pairs: string }

--# when a less common aggregate is wrapped in COALESCE
--# then COALESCE of the boolean and bit aggregates is non-null
SELECT coalesce(bool_and(active), true) AS all_active, coalesce(bool_or(active), false) AS any_active, coalesce(every(active), true) AS every_active, coalesce(bit_and(flags), 0) AS common_flags, coalesce(bit_or(flags), 0) AS any_flags FROM member
--> { all_active: boolean; any_active: boolean; every_active: boolean; common_flags: number; any_flags: number }

--# then COALESCE of the statistics is non-null
SELECT coalesce(stddev(score), 0) AS sd, coalesce(var_pop(rating), 0) AS var_pop, coalesce(corr(score, flags), 0) AS c, coalesce(covar_samp(score, flags), 0) AS cs, coalesce(regr_slope(score, flags), 0) AS slope, coalesce(regr_sxy(score, flags), 0) AS sxy FROM member
--> { sd: number; var_pop: string; c: number; cs: number; slope: number; sxy: number }

--# then COALESCE of xmlagg(), string_agg() and array_agg() is non-null
SELECT coalesce(xmlagg(profile), '<none/>'::xml) AS profiles, coalesce(string_agg(first_name, ','), '') AS names, coalesce(array_agg(nicknames), '{}') AS nickname_sets FROM member
--> { profiles: string; names: string; nickname_sets: string[][] }
