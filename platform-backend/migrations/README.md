# SQL Migrations

Place **only** idempotent/ordered numbered schema migrations (`001_*.sql` .. `036_*.sql`) in this directory.

`migrate.js` executes every `*.sql` file inside `migrations/` in lexical order.
Never place destructive cleanup or reset scripts (such as `cleanup_data.sql`) in this folder; store manual maintenance scripts in `../scripts/sql/` instead.
