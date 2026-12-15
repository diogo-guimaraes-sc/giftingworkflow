// Server-only. Decides what each dashboard password may do, then runs the call on AirtableCore.
// Every rule lives here so it can be unit-tested without Netlify or Airtable.
import type { Contact } from "../types";
import { isRecordId } from "./airtableCore";

// team = Diogo, Wiz, John, Daniel, Daniela: every page, as before.
// design = the outside designer; fulfill = the print shop (Allegra).
export type Role = "team" | "design" | "fulfill";
export interface Identity {
  role: Role;
  name: string; // label only, e.g. "Team", "Designer", "Allegra"
}

// The subset of AirtableCore the gateway uses; a fake can stand in for it in tests.
export interface Core {
  getProjects(): Promise<unknown>;
  getProject(id: string): Promise<unknown>;
  createProject(data: unknown): Promise<unknown>;
  updateProject(id: string, updates: unknown): Promise<unknown>;
  deleteProject(id: string): Promise<boolean>;
  getContactsPage(offset?: string, filterFormula?: string): Promise<{ contacts: Contact[]; offset?: string }>;
  searchContactsByName(query: string, limit?: number, scopeFormula?: string): Promise<Contact[]>;
  getContactsByIds(ids: string[]): Promise<Contact[]>;
  createContact(data: Partial<Contact>): Promise<Contact | null>;
  updateContact(id: string, updates: Partial<Contact>): Promise<Contact | null>;
  deleteContact(id: string): Promise<boolean>;
  linkContactToProject(projectId: string, contactId: string): Promise<boolean>;
  unlinkContactFromProject(projectId: string, contactId: string): Promise<boolean>;
}

export type Method = keyof Core;

const ALL_METHODS: Method[] = [
  "getProjects", "getProject", "createProject", "updateProject", "deleteProject",
  "getContactsPage", "searchContactsByName", "getContactsByIds", "createContact",
  "updateContact", "deleteContact", "linkContactToProject", "unlinkContactFromProject",
];

// Only what each dashboard's pages actually call (mapped from the page code on 2026-12-15).
const METHODS: Record<Role, ReadonlySet<Method>> = {
  team: new Set(ALL_METHODS),
  design: new Set<Method>(["getContactsPage", "searchContactsByName", "updateContact"]),
  fulfill: new Set<Method>(["getContactsPage", "updateContact"]),
};

// Stages each outside role works on. Records in other stages are invisible to them.
const DESIGN_STAGES = ["Gathering details", "Drafting copy", "In design", "Design rejected"];
const FULFILL_STAGES = ["Fulfillment", "Shipped"];

// Fields each outside role may see. Anything not listed (email, phone, home address for the
// designer, notes for the print shop, any field added later) is stripped before it leaves.
const DESIGN_READ: ReadonlyArray<keyof Contact> = [
  "id", "name", "company", "companyLogo", "headshot", "linkedinUrl", "additionalContactContext",
  "contactAddedBy", "specificStage", "designFiles", "draftOrderItems", "magicCardsProjects",
  "sfsBookProjects", "goldenRecordProjects", "copyTitle1", "copyTitle2", "copyTitle3",
  "copyMainText", "imageDirection", "character", "headline", "subheadline", "flavorText",
  "artDirection", "copyStatus", "manaCost", "colorIdentity", "creatureType", "rarity", "power",
  "toughness", "rulesText", "round1Draft", "round1DraftFeedback", "rejectRound1", "round2Draft",
  "round2DraftFeedback", "rejectRound2", "round3Draft", "latestDesignDate",
  "latestDesignFeedback", "createdAt", "updatedAt",
];
const FULFILL_READ: ReadonlyArray<keyof Contact> = [
  // email: the bulk upload matches rows by it
  "id", "name", "company", "email", "linkedinUrl", "streetLine1", "streetLine2", "city", "state",
  "postCode", "countryCode", "designFiles", "draftOrderItems", "specificStage",
  "latestTrackingNumber", "latestShipDate", "fulfillFlag", "enteredFulfillmentAt",
  "createdAt", "updatedAt",
];

// Fields each outside role may change. Other keys in an update are dropped, so a form that
// sends back every field (ContactModal does) can't blank data the role never saw.
const DESIGN_WRITE: ReadonlyArray<keyof Contact> = [
  "name", "company", "companyLogo", "headshot", "linkedinUrl", "additionalContactContext",
  "specificStage", "designFiles", "copyTitle1", "copyTitle2", "copyTitle3", "copyMainText",
  "imageDirection", "character", "headline", "subheadline", "flavorText", "artDirection",
  "copyStatus", "manaCost", "colorIdentity", "creatureType", "rarity", "power", "toughness",
  "rulesText", "round1Draft", "round2Draft", "round3Draft", "latestDesignDate",
  "latestDesignFeedback",
  // Not rejectRound1/2 or round1/2DraftFeedback: those are the team's review verdicts.
];
const FULFILL_WRITE: ReadonlyArray<keyof Contact> = [
  "latestTrackingNumber", "latestShipDate", "fulfillFlag", "specificStage",
];
// Stages an outside role may move a record to.
const DESIGN_STAGE_TARGETS = [...DESIGN_STAGES, "Design review"];
const FULFILL_STAGE_TARGETS = ["Shipped"];

export class AccessError extends Error {
  constructor(public status: 400 | 403, message: string) {
    super(message);
  }
}

const stagesFor = (role: Role): string[] | null =>
  role === "design" ? DESIGN_STAGES : role === "fulfill" ? FULFILL_STAGES : null;

export const stageFormula = (stages: string[]): string =>
  `OR(${stages.map((s) => `{Specific Stage} = "${s}"`).join(", ")})`;

export function canCall(role: Role, method: string): method is Method {
  return (METHODS[role] as ReadonlySet<string>).has(method);
}

export function inScope(role: Role, contact: Pick<Contact, "specificStage">): boolean {
  const stages = stagesFor(role);
  return stages === null || stages.includes(contact.specificStage ?? "");
}

export function projectContact(role: Role, contact: Contact): Partial<Contact> {
  const fields = role === "design" ? DESIGN_READ : role === "fulfill" ? FULFILL_READ : null;
  if (!fields) return contact;
  const out: Partial<Contact> = {};
  for (const f of fields) {
    if (contact[f] !== undefined) (out as Record<string, unknown>)[f] = contact[f];
  }
  return out;
}

// Links an outside role writes are shown as <a href> on team pages, so only http(s) is
// allowed (a "javascript:" link could read the team password saved in that browser).
// Bare domains like "linkedin.com/in/x" get https:// added instead of being refused.
const LINK_FIELDS: ReadonlyArray<keyof Contact> = ["linkedinUrl"];
const ATTACHMENT_FIELDS: ReadonlyArray<keyof Contact> = [
  "designFiles", "headshot", "companyLogo", "round1Draft", "round2Draft", "round3Draft",
];

export function safeLink(value: unknown): string {
  if (typeof value !== "string") throw new AccessError(400, "link must be text");
  const v = value.trim();
  if (!v || /^https?:\/\//i.test(v)) return v;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) throw new AccessError(400, "links must start with https://");
  return `https://${v}`;
}

function safeAttachments(value: unknown): unknown {
  if (!Array.isArray(value)) throw new AccessError(400, "attachments must be a list");
  return value.map((item) => {
    if (typeof item === "string") return safeLink(item);
    if (typeof item === "object" && item !== null && "url" in item) {
      return { ...item, url: safeLink((item as { url: unknown }).url) };
    }
    if (typeof item === "object" && item !== null && "id" in item) return item; // existing Airtable attachment by id
    throw new AccessError(400, "invalid attachment");
  });
}

export function filterUpdates(role: Role, updates: Partial<Contact>): Partial<Contact> {
  const fields = role === "design" ? DESIGN_WRITE : role === "fulfill" ? FULFILL_WRITE : null;
  if (!fields) return updates;
  const targets = role === "design" ? DESIGN_STAGE_TARGETS : FULFILL_STAGE_TARGETS;
  const out: Partial<Contact> = {};
  for (const f of fields) {
    if (updates[f] === undefined) continue;
    if (f === "specificStage" && !targets.includes(String(updates[f]))) continue;
    let value: unknown = updates[f];
    if (LINK_FIELDS.includes(f)) value = safeLink(value);
    if (ATTACHMENT_FIELDS.includes(f)) value = safeAttachments(value);
    (out as Record<string, unknown>)[f] = value;
  }
  return out;
}

const requireId = (id: unknown): string => {
  if (!isRecordId(id)) throw new AccessError(400, "invalid record id");
  return id;
};
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export async function run(core: Core, who: Identity, method: string, args: unknown[]): Promise<unknown> {
  if (!canCall(who.role, method)) throw new AccessError(403, `not allowed: ${method}`);
  const { role } = who;
  const scoped = stagesFor(role) !== null;
  const view = (c: Contact) => projectContact(role, c);

  switch (method) {
    case "getContactsPage": {
      const offset = typeof args[0] === "string" ? args[0] : undefined;
      const stages = stagesFor(role);
      // Scoped roles: the stage filter runs inside Airtable, so other records never load.
      const page = await core.getContactsPage(offset, stages ? stageFormula(stages) : undefined);
      return { contacts: page.contacts.filter((c) => inScope(role, c)).map(view), offset: page.offset };
    }
    case "searchContactsByName": {
      const query = typeof args[0] === "string" ? args[0] : "";
      const limit = typeof args[1] === "number" ? Math.min(Math.max(args[1], 1), 50) : 10;
      const stages = stagesFor(role);
      const found = await core.searchContactsByName(query, limit, stages ? stageFormula(stages) : undefined);
      return found.filter((c) => inScope(role, c)).map(view);
    }
    case "updateContact": {
      const id = requireId(args[0]);
      if (!isObject(args[1])) throw new AccessError(400, "updates must be an object");
      if (scoped) {
        const [current] = await core.getContactsByIds([id]);
        if (!current || !inScope(role, current)) throw new AccessError(403, "record not in your dashboard");
      }
      const updates = filterUpdates(role, args[1] as Partial<Contact>);
      if (Object.keys(updates).length === 0) throw new AccessError(403, "no fields you may change");
      const updated = await core.updateContact(id, updates);
      return updated ? view(updated) : null;
    }
    case "createContact": {
      if (!isObject(args[0])) throw new AccessError(400, "contact must be an object");
      return core.createContact(args[0] as Partial<Contact>);
    }
    // Team-only methods (canCall already checked); validate ids and pass through.
    case "getProjects":
      return core.getProjects();
    case "getProject":
      return core.getProject(requireId(args[0]));
    case "createProject":
      if (!isObject(args[0])) throw new AccessError(400, "project must be an object");
      return core.createProject(args[0]);
    case "updateProject":
      if (!isObject(args[1])) throw new AccessError(400, "updates must be an object");
      return core.updateProject(requireId(args[0]), args[1]);
    case "deleteProject":
      return core.deleteProject(requireId(args[0]));
    case "getContactsByIds":
      return core.getContactsByIds(Array.isArray(args[0]) ? args[0].filter(isRecordId) : []);
    case "deleteContact":
      return core.deleteContact(requireId(args[0]));
    case "linkContactToProject":
      return core.linkContactToProject(requireId(args[0]), requireId(args[1]));
    case "unlinkContactFromProject":
      return core.unlinkContactFromProject(requireId(args[0]), requireId(args[1]));
    default:
      throw new AccessError(400, `unknown method: ${method}`);
  }
}
