-- AlterTable
ALTER TABLE "ClientSource" ADD COLUMN     "syncStartedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ClientSourceVersion" ADD COLUMN     "decisions" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "addedVersion" INTEGER,
ADD COLUMN     "edits" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "needsReview" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "removedAt" TIMESTAMP(3),
ADD COLUMN     "review" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "reviewedHash" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "seenAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Contact_sourceId_createdAt_idx" ON "Contact"("sourceId", "createdAt");

-- Clients of a CSV source came from the newest version that existed when they were stored.
UPDATE "Contact" c
SET "addedVersion" = (
  SELECT MAX(v."number") FROM "ClientSourceVersion" v
  WHERE v."sourceId" = c."sourceId" AND v."createdAt" <= c."createdAt"
)
FROM "ClientSource" s
WHERE s."id" = c."sourceId" AND s."kind" = 'csv';

-- Lets the counts of the last sync before this release be opened as a list.
UPDATE "ClientSource" SET "syncStartedAt" = "lastSyncAt" - interval '10 minutes' WHERE "lastSyncAt" IS NOT NULL AND "syncStartedAt" IS NULL;
