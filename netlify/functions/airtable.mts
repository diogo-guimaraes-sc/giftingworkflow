// The only place the Airtable token is used. The browser sends {method, args} plus its
// dashboard key; the gateway decides what that key may do.
import { AirtableCore, configureAirtable } from "../../src/server/airtableCore";
import { AccessError, run } from "../../src/server/gateway";
import { identify, parseKeyTable } from "../../src/server/keys";

const token = process.env.AIRTABLE_TOKEN;
const baseId = process.env.AIRTABLE_BASE_ID;
if (token && baseId) configureAirtable(token, baseId);
const keys = parseKeyTable(process.env.DASHBOARD_KEYS);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export default async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!token || !baseId) return json({ error: "server not configured" }, 500);

  const who = identify(keys, req.headers.get("x-dashboard-key"));
  if (!who) return json({ error: "unauthorized" }, 401);

  let body: { method?: unknown; args?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid JSON" }, 400);
  }
  const method = typeof body.method === "string" ? body.method : "";
  const args = Array.isArray(body.args) ? body.args : [];

  if (method === "whoami") return json({ result: { role: who.role, name: who.name } });

  try {
    return json({ result: await run(AirtableCore, who, method, args) });
  } catch (err) {
    if (err instanceof AccessError) return json({ error: err.message }, err.status);
    // Log the method and role only: never record contents (addresses, emails).
    console.error(`airtable ${method} failed for ${who.role}:`, (err as Error).message);
    return json({ error: "airtable call failed" }, 502);
  }
};

export const config = { path: "/api/airtable" };
