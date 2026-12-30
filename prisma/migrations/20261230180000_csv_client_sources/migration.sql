-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "contentHash" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "ClientSourceVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "fileName" TEXT NOT NULL DEFAULT '',
    "fileHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'applying',
    "mapping" JSONB NOT NULL DEFAULT '{}',
    "updateExisting" BOOLEAN NOT NULL DEFAULT true,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "stats" JSONB NOT NULL DEFAULT '{}',
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "ClientSourceVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientSourceChunk" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "rows" JSONB NOT NULL,

    CONSTRAINT "ClientSourceChunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientSourceVersion_tenantId_sourceId_status_idx" ON "ClientSourceVersion"("tenantId", "sourceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ClientSourceVersion_sourceId_number_key" ON "ClientSourceVersion"("sourceId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "ClientSourceChunk_versionId_index_key" ON "ClientSourceChunk"("versionId", "index");

-- AddForeignKey
ALTER TABLE "ClientSourceVersion" ADD CONSTRAINT "ClientSourceVersion_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientSourceVersion" ADD CONSTRAINT "ClientSourceVersion_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "ClientSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientSourceChunk" ADD CONSTRAINT "ClientSourceChunk_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ClientSourceVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

