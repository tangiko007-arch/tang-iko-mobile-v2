---
name: TangIKO DB column types
description: Actual Postgres column types for TangIKO tables — critical for FK declarations
---

## Rule
`users.id` and `emergency_requests.id` are `uuid` type in the DB (with `gen_random_uuid()` default), NOT `text` — even though Drizzle schema declares them as `text('id')`.

Any table that has a FK to `users(id)` must declare that column as `UUID`, e.g.:
```sql
user_id UUID NOT NULL REFERENCES users(id)
```

`interpreters.id` was created as `TEXT` (manually seeded with UUID strings). FKs to it use `TEXT`.

**Why:** The `users` table was originally created via raw SQL (not Drizzle migration), using `uuid` type with `gen_random_uuid()`. Drizzle schema says `text` but the actual DB has `uuid`. This caused a FK type mismatch when creating the `bookings` table.

**How to apply:** Before creating any new table with a FK to `users`, declare the FK column as `UUID NOT NULL`. Before creating a FK to `interpreters`, use `TEXT NOT NULL`.
