# TripSpend — Offline-First Trip Expense Tracker (PWA)

A fast, mobile-first Progressive Web App for tracking solo or family trip expenses in **INR (₹)**.

## Features
- **Quick-Add home screen** (under 5 seconds): large numeric amount, one-tap categories, remembered stop/city & payment mode (`UPI` / `Cash` / `Card`), optional note & auto-compressed bill photo.
- **Interactive Category Donut Chart** right on the home screen (flat-cap ring, 2° gaps, tap any slice or legend chip to inspect its ₹ amount & percentage).
- **Stats Dashboard**: budget progress bar, KPI tiles (total, avg/day, biggest expense, entries), category donut + breakdown, daily bar chart, stop/city breakdown, and payment mode breakdown.
- **Expense List**: grouped by day (newest first), search & stop filters, swipe left or tap to edit/delete, 5-second **Undo** after delete.
- **Multiple Trips**: starts with `Agra · Kota · Jaipur` pre-loaded (`Agra`, `Kota`, `Jaipur`, `Transit` — all editable or removable).
- **One-button Export**: CSV and Excel (`.xls` workbook with `Expenses` + `Summary` sheets).
- **Offline-first IndexedDB + Optional Supabase Sync**: log with zero network; sync across devices or share with family using a 6-character **Trip Code**.
- **Sunlight-readable Light mode** default with optional **Dark mode**.

## Host on GitHub Pages
1. Push this folder to a GitHub repository.
2. Open **Settings → Pages**.
3. Under **Source**, pick `Deploy from a branch`, branch `main`, folder `/ (root)`, and click **Save**.
4. Open the published URL on your phone and tap **Add to Home Screen** to install it as a PWA.

## Supabase Sync (Trip Code)
TripSpend is already pre-configured with isolated `ts_trips` and `ts_expenses` tables plus the `trip-bills` storage bucket (using only the public publishable key — no secret key is stored in this repo).
- Open **Manage → Cloud sync (Supabase)** to view your 6-character **Trip Code**, sync manually, or join a shared trip on another phone.
- To point the app at a different Supabase project later, run [supabase/schema.sql](./supabase/schema.sql) in that project and paste its URL + publishable key under **Supabase connection settings**.
- Planned cleanup: see [TODO.md](./TODO.md) for migrating TripSpend off the shared `progressshelf` Supabase project into its own dedicated project.
