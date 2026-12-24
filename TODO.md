# TripSpend — Future TODOs

## 1. Move TripSpend to its own dedicated Supabase project
Currently, TripSpend shares the **`progressshelf`** Supabase project (`lieckszgurlqcujmyrjw`) using isolated `ts_trips` and `ts_expenses` tables plus the `trip-bills` Storage bucket. Nothing in ProgressShelf or Money Flow (`mf_*`) was modified.

When time permits, migrate TripSpend to a dedicated Supabase project:

1. Create a new Supabase project (e.g. `tripspend`).
2. Open **SQL Editor** in the new project and run [supabase/schema.sql](./supabase/schema.sql).
3. Copy any existing rows from `progressshelf`'s `ts_trips` and `ts_expenses` (and any files in the `trip-bills` bucket) into the new project.
4. Update `DEFAULT_SUPABASE_CONFIG` in [sync.js](./sync.js) with the new **Project URL** and **public publishable key** (never commit a secret/`service_role` key).
5. Bump `CACHE_NAME` in [sw.js](./sw.js) and push to `main`.
6. Once verified on all phones, clean up the old tables and bucket from `progressshelf`:
   ```sql
   drop table if exists public.ts_expenses;
   drop table if exists public.ts_trips;
   delete from storage.objects where bucket_id = 'trip-bills';
   delete from storage.buckets where id = 'trip-bills';
   ```

## 2. Optional future security upgrade
If TripSpend is later shared beyond personal/family trips, replace the open Trip Code RLS policies in [supabase/schema.sql](./supabase/schema.sql) with Supabase Auth-scoped policies (`auth.uid()`).
