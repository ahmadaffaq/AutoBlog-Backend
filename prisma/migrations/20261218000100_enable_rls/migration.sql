-- Supabase exposes every table in the "public" schema through its auto-generated
-- REST/GraphQL API. AutoBlog only talks to the database through the backend
-- (Prisma connects as the "postgres" role, which bypasses RLS), so we enable
-- Row Level Security with NO policies: the public anon/authenticated API keys
-- can then read or write nothing, even if they leak.

ALTER TABLE "User"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Site"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Post"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Workflow"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SocialAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SocialShare"   ENABLE ROW LEVEL SECURITY;

-- Prisma's bookkeeping table should not be reachable through the public API either.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = '_prisma_migrations') THEN
    EXECUTE 'ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY';
  END IF;
END $$;
