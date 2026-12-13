import { createHash, timingSafeEqual } from "node:crypto";

/** Short tokens can be guessed, so they count as not configured. */
const MIN_TOKEN_LENGTH = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** True only for `Authorization: Bearer <MCP_TOKEN>`. No token configured means no access. */
export function isMcpAuthorized(header: string | null, token: string | undefined): boolean {
  if (!token || token.length < MIN_TOKEN_LENGTH) return false;
  if (!header?.startsWith("Bearer ")) return false;
  return timingSafeEqual(digest(header.slice("Bearer ".length)), digest(token));
}
