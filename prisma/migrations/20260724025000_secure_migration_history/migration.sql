-- Prisma owns this table through the server database role. RLS prevents the
-- exposed anon/authenticated PostgREST roles from reading migration metadata.
ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
