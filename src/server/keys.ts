// Server-only. Dashboard passwords are stored as SHA-256 hashes in the DASHBOARD_KEYS env var:
//   {"<sha256 hex of password>": {"role": "fulfill", "name": "Allegra"}, ...}
// so the env var alone can't be turned back into working passwords. Passwords are long and
// random (scripts/make-dashboard-passwords.mjs), which is what makes a plain hash enough.
import { createHash } from "node:crypto";
import type { Identity, Role } from "./gateway";

const ROLES: ReadonlySet<string> = new Set<Role>(["team", "design", "fulfill"]);

// Typed by people: ignore case and stray spaces.
export const normalizeKey = (key: string): string => key.trim().toLowerCase();
export const hashKey = (key: string): string =>
  createHash("sha256").update(normalizeKey(key)).digest("hex");

export function parseKeyTable(raw: string | undefined): Map<string, Identity> {
  const table = new Map<string, Identity>();
  if (!raw) return table;
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null) throw new Error("DASHBOARD_KEYS must be a JSON object");
  for (const [hash, value] of Object.entries(parsed as Record<string, unknown>)) {
    const v = value as Partial<Identity> | null;
    if (!/^[a-f0-9]{64}$/.test(hash) || !v || !ROLES.has(String(v.role)) || typeof v.name !== "string") {
      throw new Error(`DASHBOARD_KEYS has an invalid entry (${hash.slice(0, 8)}...)`);
    }
    table.set(hash, { role: v.role as Role, name: v.name });
  }
  return table;
}

export function identify(table: Map<string, Identity>, key: string | null): Identity | null {
  if (!key || key.length > 200 || normalizeKey(key).length < 16) return null;
  return table.get(hashKey(key)) ?? null;
}
