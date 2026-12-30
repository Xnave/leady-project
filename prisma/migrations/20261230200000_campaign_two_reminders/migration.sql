-- AlterTable
ALTER TABLE "CampaignSend" ADD COLUMN     "remindersSent" INTEGER NOT NULL DEFAULT 0;

-- Reminders already sent count as the first one, so nobody gets it again. A finished claim is closed.
UPDATE "CampaignSend" SET "remindersSent" = 1, "reminderClaimedAt" = NULL WHERE "reminderSentAt" IS NOT NULL;
