import { Prisma } from "@prisma/client";
import { NonRetriableError } from "inngest";

/** Neon is suspended or gone. Retrying inside this run will not bring it back. */
export function databaseUnreachable(err: unknown): boolean {
  const message = err instanceof Error ? err.message : "";
  const code =
    err instanceof Prisma.PrismaClientKnownRequestError
      ? err.code
      : err instanceof Prisma.PrismaClientInitializationError
        ? err.errorCode
        : undefined;
  return code === "P1001" || /can't reach database server/i.test(message);
}

/** Run a cron step. A dead database fails the run once; any other error still retries. */
export async function cronStep<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (databaseUnreachable(err)) {
      throw new NonRetriableError(err instanceof Error ? err.message : "database unreachable");
    }
    throw err;
  }
}
