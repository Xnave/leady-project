-- Manual "Run now" cooldown / in-flight guard for campaign kicks.
ALTER TABLE "Campaign" ADD COLUMN "lastKickAt" TIMESTAMP(3);
