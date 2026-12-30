-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "nextStepSource" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "agentReplies" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "replyOutcomes" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "CampaignSend" ADD COLUMN     "lastReplyAt" TIMESTAMP(3),
ADD COLUMN     "outcome" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "outcomeAt" TIMESTAMP(3),
ADD COLUMN     "outcomeLabel" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "outcomeReason" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "outcomeSource" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "outcomeThroughAt" TIMESTAMP(3),
ADD COLUMN     "repliedAt" TIMESTAMP(3),
ADD COLUMN     "suggestedStepAt" TIMESTAMP(3),
ADD COLUMN     "suggestedStepText" TEXT;


-- Who already answered: messages from this phone after the send and before the next campaign to it.
UPDATE "CampaignSend" s
SET "repliedAt" = r."first", "lastReplyAt" = r."last"
FROM (
  SELECT cs."id", MIN(m."createdAt") AS "first", MAX(m."createdAt") AS "last"
  FROM "CampaignSend" cs
  JOIN "Lead" l ON l."tenantId" = cs."tenantId" AND (l."id" = cs."leadId" OR l."externalUserId" IN (cs."phone", '+' || cs."phone"))
  JOIN "Conversation" c ON c."leadId" = l."id"
  JOIN "Message" m ON m."conversationId" = c."id" AND m."role" = 'lead' AND m."createdAt" > cs."sentAt"
  WHERE cs."sentAt" IS NOT NULL
    AND cs."status" IN ('sending', 'sent', 'unknown')
    AND NOT EXISTS (
      SELECT 1 FROM "CampaignSend" n
      WHERE n."tenantId" = cs."tenantId" AND n."phone" = cs."phone" AND n."sentAt" > cs."sentAt" AND n."sentAt" <= m."createdAt"
    )
  GROUP BY cs."id"
) r
WHERE s."id" = r."id";
