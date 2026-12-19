--# setup
CREATE TYPE request_state AS ENUM ('open', 'doing', 'done');

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  motto text,
  parent_id integer
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text NOT NULL,
  nickname text,
  team_id integer,
  joined_on date NOT NULL,
  salary numeric(10, 2) NOT NULL
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  member_id integer,
  team_id integer NOT NULL,
  title text NOT NULL,
  state request_state NOT NULL,
  estimate integer,
  done_at timestamptz
);

--# when a report statement runs to about a hundred lines
--# then columns from left-joined tables and WITH queries are nullable
WITH active_member AS (
  SELECT
    m.id,
    m.team_id,
    m.first_name,
    m.last_name,
    m.nickname,
    m.joined_on,
    m.salary
  FROM member m
  WHERE m.team_id IS NOT NULL
),
member_load AS (
  SELECT
    am.id AS member_id,
    am.team_id,
    count(t.id) AS open_tasks,
    sum(t.estimate) AS open_estimate,
    max(t.estimate) AS largest_task
  FROM active_member am
  LEFT JOIN request t
    ON t.member_id = am.id
   AND t.state <> 'done'
  GROUP BY am.id, am.team_id
),
team_load AS (
  SELECT
    ml.team_id,
    count(*) AS members,
    sum(ml.open_tasks) AS open_tasks,
    avg(ml.open_estimate) AS mean_estimate,
    max(ml.largest_task) AS largest_task
  FROM member_load ml
  GROUP BY ml.team_id
),
ranked AS (
  SELECT
    am.id,
    am.team_id,
    am.first_name || ' ' || am.last_name AS full_name,
    coalesce(am.nickname, am.first_name) AS shown_name,
    ml.open_tasks,
    rank() OVER (PARTITION BY am.team_id ORDER BY ml.open_tasks DESC, am.id) AS load_rank,
    lag(am.first_name) OVER (PARTITION BY am.team_id ORDER BY am.joined_on) AS joined_after,
    sum(am.salary) OVER (PARTITION BY am.team_id) AS team_payroll
  FROM active_member am
  JOIN member_load ml ON ml.member_id = am.id
)
SELECT
  tm.id AS team_id,
  tm.name AS team_name,
  parent.name AS parent_name,
  tl.members,
  tl.open_tasks,
  tl.mean_estimate,
  tl.largest_task,
  r.full_name AS busiest_member,
  r.shown_name,
  r.joined_after,
  r.team_payroll,
  (
    SELECT jsonb_build_object(
      'id', t.id,
      'title', t.title,
      'state', t.state,
      'estimate', t.estimate
    )
    FROM request t
    WHERE t.team_id = tm.id
    ORDER BY t.estimate DESC NULLS LAST, t.id
    LIMIT 1
  ) AS biggest_task,
  (
    SELECT jsonb_agg(
      jsonb_build_object('id', m2.id, 'name', m2.first_name, 'nickname', m2.nickname)
      ORDER BY m2.joined_on
    )
    FROM member m2
    WHERE m2.team_id = tm.id
  ) AS roster,
  (
    SELECT count(*)
    FROM request t
    WHERE t.team_id = tm.id
      AND t.state = 'done'
  ) AS done_tasks,
  row_number() OVER (ORDER BY tl.open_tasks DESC NULLS LAST, tm.id) AS team_rank
FROM team tm
LEFT JOIN team parent ON parent.id = tm.parent_id
LEFT JOIN team_load tl ON tl.team_id = tm.id
LEFT JOIN ranked r
  ON r.team_id = tm.id
 AND r.load_rank = 1
WHERE tm.name <> ''
ORDER BY team_rank
--> { team_id: number; team_name: string; parent_name: string | null; members: string | null; open_tasks: string | null; mean_estimate: string | null; largest_task: number | null; busiest_member: string | null; shown_name: string | null; joined_after: string | null; team_payroll: string | null; biggest_task: { id: number; title: string; state: 'open' | 'doing' | 'done'; estimate: number | null } | null; roster: { id: number; name: string; nickname: string | null }[] | null; done_tasks: string; team_rank: string }

--# then CASE labels form a union and left-joined team columns are nullable
WITH recent_task AS (
  SELECT
    t.id,
    t.member_id,
    t.team_id,
    t.title,
    t.state,
    t.done_at,
    row_number() OVER (PARTITION BY t.member_id ORDER BY t.done_at DESC NULLS LAST, t.id DESC) AS recency
  FROM request t
),
latest_three AS (
  SELECT rt.*
  FROM recent_task rt
  WHERE rt.recency <= 3
),
by_member AS (
  SELECT
    l3.member_id,
    json_agg(
      json_build_object(
        'id', l3.id,
        'title', l3.title,
        'state', l3.state,
        'doneAt', l3.done_at
      )
      ORDER BY l3.recency
    ) AS tasks,
    bool_or(l3.state = 'doing') AS busy
  FROM latest_three l3
  WHERE l3.member_id IS NOT NULL
  GROUP BY l3.member_id
)
SELECT
  m.id,
  m.first_name,
  m.last_name,
  m.nickname,
  team.name AS team_name,
  team.motto,
  bm.tasks,
  coalesce(bm.busy, false) AS busy,
  (
    SELECT t2.name
    FROM team t2
    WHERE t2.id = team.parent_id
  ) AS parent_team,
  (
    SELECT count(*)
    FROM member colleague
    WHERE colleague.team_id = m.team_id
      AND colleague.id <> m.id
  ) AS colleagues,
  (
    SELECT max(m3.salary)
    FROM member m3
    WHERE m3.team_id = m.team_id
  ) AS top_salary,
  dense_rank() OVER (PARTITION BY m.team_id ORDER BY m.salary DESC) AS salary_rank,
  first_value(m.first_name) OVER (PARTITION BY m.team_id ORDER BY m.joined_on) AS first_joiner,
  CASE
    WHEN bm.tasks IS NULL THEN 'idle'
    WHEN bm.busy THEN 'busy'
    ELSE 'between tasks'
  END AS status,
  CASE
    WHEN team.id IS NOT NULL THEN jsonb_build_object('id', team.id, 'name', team.name)
  END AS team_card,
  EXISTS (
    SELECT 1
    FROM request t
    WHERE t.member_id = m.id
      AND t.state = 'open'
  ) AS has_open_work,
  ARRAY(
    SELECT t.title
    FROM request t
    WHERE t.member_id = m.id
    ORDER BY t.id
  ) AS all_titles
FROM member m
LEFT JOIN team ON team.id = m.team_id
LEFT JOIN by_member bm ON bm.member_id = m.id
WHERE m.joined_on > DATE '2000-01-01'
ORDER BY m.team_id NULLS LAST, salary_rank, m.id
--> { id: number; first_name: string; last_name: string; nickname: string | null; team_name: string | null; motto: string | null; tasks: { id: number; title: string; state: 'open' | 'doing' | 'done'; doneAt: string | null }[] | null; busy: boolean; parent_team: string | null; colleagues: string; top_salary: string | null; salary_rank: string; first_joiner: string; status: 'idle' | 'busy' | 'between tasks'; team_card: { id: number; name: string } | null; has_open_work: boolean; all_titles: string[] }

--# when a statement nests derived tables four levels deep
--# then each level reads its columns by name, alias, star and whole row
SELECT l4.team_name, l4.first_name, l4.nickname, l4.tasks, l4.doc
FROM (
  SELECT l3.*, jsonb_build_object('name', l3.first_name, 'nick', nickname) AS doc
  FROM (
    SELECT team_name, l2.first_name, l2.nickname, tasks
    FROM (
      SELECT
        l1.team_name,
        m.first_name,
        m.nickname,
        (SELECT count(*) FROM request r WHERE r.member_id = m.id) AS tasks
      FROM (
        SELECT t.id AS team_id, t.name AS team_name FROM team t
      ) AS l1
      LEFT JOIN member m ON m.team_id = l1.team_id
    ) AS l2
  ) AS l3
) AS l4
--> { team_name: string; first_name: string | null; nickname: string | null; tasks: string; doc: { name: string | null; nick: string | null } }

--# then a WHERE at an inner level narrows the column for every level above it
SELECT l4.first_name, l4.doc
FROM (
  SELECT l3.first_name, to_jsonb(l3) AS doc
  FROM (
    SELECT l2.first_name, l2.team_name
    FROM (
      SELECT m.first_name, l1.team_name
      FROM (
        SELECT t.id AS team_id, t.name AS team_name FROM team t
      ) AS l1
      LEFT JOIN member m ON m.team_id = l1.team_id
    ) AS l2
    WHERE l2.first_name IS NOT NULL
  ) AS l3
) AS l4
--> { first_name: string; doc: { first_name: string; team_name: string } }
