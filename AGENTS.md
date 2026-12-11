<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Project guidelines

## Code and architecture

- Use TypeScript; avoid `any` unless a documented boundary requires it.
- Prefer existing components and utilities before adding dependencies or duplicate abstractions.
- Keep server-only logic, credentials, and database access out of client components.
- Validate all user-controlled inputs on the server and enforce authorization on every data mutation.
- Preserve organization/customer scoping in all database queries and mutations.
- Do not change generated files or lockfiles unless the related dependency or configuration change requires it.
- Keep changes focused on the requested feature; do not perform unrelated refactors.
- After code changes, run relevant linting, type-checking, and targeted tests where available.

## UI design

- Favor purposeful page composition over a default grid of identical cards. Use layouts that reflect the task and content hierarchy.
- Use borders sparingly: add them only when they clarify grouping, separation, state, or interaction.
- Avoid decorative gradients by default. Use them only when they support the product’s established visual language.
- Do not wrap every section in a rounded container. Prefer whitespace, typography, and subtle background contrast to establish grouping first.
- Establish clear typography roles for page titles, section headings, body text, labels, and supporting information. Avoid arbitrary font sizes and weights.
- Create a strong visual hierarchy through spacing, alignment, size, contrast, and emphasis; primary actions and important information should be immediately identifiable.
- Reuse established design patterns, spacing, typography, colors, and interaction behavior throughout the app.
- Prioritize readability, accessibility, responsive behavior, and task completion over visual novelty.

## Database safety

- Treat `DROP`, `TRUNCATE`, destructive `DELETE` or `UPDATE`, `RESET`, and irreversible data transformations as destructive operations.
- Never perform a destructive database operation against a shared, staging, or production database without explicit approval.
- Before performing any destructive database operation:
  1. Explain the exact objects and data that will change, including expected row counts where practical.
  2. Check dependencies, including foreign keys, indexes, views, functions, triggers, RLS policies, application queries, and downstream integrations.
  3. Confirm that a current backup or point-in-time recovery plan exists and document the rollback or recovery approach.
  4. Create or update the appropriate migration; review its generated SQL before applying it.
  5. Test the migration and affected application flows in a representative non-production environment.
- Use version-controlled migrations for schema changes. Do not make untracked production schema changes.
- Never deploy or mark an implementation complete when application code expects unapplied schema changes. Verify migration status against every target environment and test `prisma migrate deploy` in CI against a clean database.
- Use descriptive migration names and review every migration’s SQL for data loss, locking risk, unsafe defaults, and unintended table rewrites.
- Prefer additive, backwards-compatible migrations: add new fields first, backfill data, update application code, then remove obsolete fields in a later migration.
- Do not manually modify migration-history tables such as Prisma’s `_prisma_migrations`.
- Do not run database reset, push, seed, or migration-deploy commands against production unless explicitly requested and the target environment has been confirmed.
- Keep schema ownership clear. Do not use Prisma and Supabase migrations independently to manage the same database objects.

## Prisma

- Treat `prisma db push` as a development/prototyping tool; use reviewed Prisma migrations for shared and production databases.
- Generate a migration for every Prisma schema change and inspect the generated SQL before applying it.
- Do not use `prisma migrate reset` on shared, staging, or production databases.
- For data-preserving changes—such as renaming a column, adding a required field, or changing a type—plan a multi-step migration and data backfill.
- Run Prisma validation and generate the client after schema changes, then update affected queries, types, and tests.
- Check for schema drift before production deployment and resolve it through reviewed migrations, not manual edits.

## Supabase

- Keep Supabase schema changes in version-controlled migrations; do not make untracked changes through the dashboard in shared or production projects.
- Create Supabase migration files through the Supabase CLI rather than inventing migration filenames manually.
- Enable Row Level Security (RLS) on every table in an exposed schema and create policies that match the actual access model.
- Test RLS policies using the roles and tenant contexts that the application uses; do not rely solely on service-role testing.
- Never expose Supabase `service_role` or secret keys to browsers, client components, source control, logs, or `NEXT_PUBLIC_` variables.
- Do not base authorization decisions on user-editable `user_metadata`; use server-controlled authorization data instead.
- Treat changes to RLS policies, database functions, triggers, views, Storage policies, and Auth configuration as security-sensitive changes that require review and testing.
- When creating views accessible through Supabase’s Data API, ensure they do not bypass RLS unintentionally.

## Git safety

- Do not create commits, push branches, or open pull requests unless explicitly requested.
- Never force-push or rewrite existing commits unless explicitly instructed.
- Do not stage, modify, or include unrelated files in a commit.
- Preserve pre-existing user changes; do not discard, revert, or overwrite them without explicit approval.

## Commit messages

Write commit messages the way a teammate would: human, specific, and focused on the outcome. Do not paste auto-generated essays that narrate the diff, and do not squash a multi-part change into one vague slogan.

- Use an imperative subject that names the change. Keep it to one line, but do not pad or truncate to a 50–72 character cap.
- Focus on *why* and the user- or system-visible result, not a play-by-play of files, hooks, helpers, or field lists. Reviewers can see those in the diff.
- Match the length to the change: a small, single-outcome edit can be one sentence. A larger implementation should use a subject plus a 1–4 sentence body that names each distinct behavior.
- Do not name implementation details (`useSyncExternalStore`, `persistDraft`, and similar) unless the commit is specifically about that API.
- After any implementation (Agent, Plan → Build, or executing a plan), the final chat reply must include a ready-to-paste commit message. This is a required wrap-up, not optional, even if the plan did not list it. Do not suggest a commit message in Ask mode or while only discussing a plan.
- Suggesting a commit message is not creating a commit. Do not commit unless the user asks.

Example for a multi-part change:

```
Add searchable POS history with receipt snapshots and admin voids

Staff can filter invoices, open a frozen itemized receipt, and reprint it. Admins can void a completed sale in place so stock is restored without deleting the original invoice.
```
