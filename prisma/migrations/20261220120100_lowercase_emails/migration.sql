-- Emails are now stored lower case. A row that would collide with another
-- account is skipped; such pairs need a manual merge.
UPDATE "users" AS u
SET "email" = lower(u."email")
WHERE u."email" <> lower(u."email")
  AND NOT EXISTS (
    SELECT 1 FROM "users" AS other
    WHERE other."id" <> u."id" AND lower(other."email") = lower(u."email")
  );

UPDATE "user_invites" SET "email" = lower("email") WHERE "email" <> lower("email");
