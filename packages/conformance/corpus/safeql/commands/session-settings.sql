--# when a statement reads or changes a session setting
--# then SET statement_timeout has no result columns
set statement_timeout = 5000
--> none

--# then SET LOCAL search_path has no result columns
set local search_path to public
--> none

--# then SHOW search_path is a non-null string
show search_path
--> { search_path: string }

--# then SHOW "ALL" lists every setting, like SHOW ALL, and keeps nullable columns
show "ALL"
--> { name: string | null; setting: string | null; description: string | null }
--~ name is never null: every setting has a name
--~ setting is never null: an unset setting is shown as an empty string
--~ description is never null: every built-in setting has a description

--# then RESET ALL has no result columns
reset all
--> none

--# then set_config() returns a nullable string
select set_config('app.tenant', $1, true) as tenant
--> { tenant: string | null }
--~ tenant is never null: set_config() returns the new setting, an empty string for NULL
