-- Deleting a user keeps their requests, comments and schedules; only the link is cleared.

-- AlterTable
ALTER TABLE "work_order_requests" ALTER COLUMN "requestedBy" DROP NOT NULL;
ALTER TABLE "task_comments" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "recurring_tasks" ALTER COLUMN "createdBy" DROP NOT NULL;

-- DropForeignKey
ALTER TABLE "work_order_requests" DROP CONSTRAINT "work_order_requests_requestedBy_fkey";
ALTER TABLE "task_comments" DROP CONSTRAINT "task_comments_authorId_fkey";
ALTER TABLE "recurring_tasks" DROP CONSTRAINT "recurring_tasks_createdBy_fkey";

-- AddForeignKey
ALTER TABLE "work_order_requests" ADD CONSTRAINT "work_order_requests_requestedBy_fkey" FOREIGN KEY ("requestedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "recurring_tasks" ADD CONSTRAINT "recurring_tasks_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
