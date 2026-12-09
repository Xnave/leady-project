-- Allow multiple ClientSource rows per tenant (including same connector kind).
DROP INDEX IF EXISTS "ClientSource_tenantId_kind_key";

-- Kind lookups (documents / Smart NPV) stay indexed without uniqueness.
CREATE INDEX "ClientSource_tenantId_kind_idx" ON "ClientSource"("tenantId", "kind");
