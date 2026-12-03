-- Last observed WhatsApp template billing result, stored on the channel.
ALTER TABLE "ChannelConnection" ADD COLUMN "waPaymentStatus" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ChannelConnection" ADD COLUMN "waPaymentCheckedAt" TIMESTAMP(3);
ALTER TABLE "ChannelConnection" ADD COLUMN "waPaymentDetail" TEXT NOT NULL DEFAULT '';
