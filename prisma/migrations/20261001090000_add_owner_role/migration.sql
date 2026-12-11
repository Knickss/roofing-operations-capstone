-- Keep this enum change isolated. PostgreSQL cannot safely use a newly added
-- enum value in the same migration transaction that adds the value.
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'OWNER';
