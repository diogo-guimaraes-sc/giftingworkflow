import { describe, expect, it } from 'vitest';
import type { Contact } from '../types';
import { escapeFormulaString } from './airtableCore';
import { AccessError, Core, Identity, run, stageFormula } from './gateway';
import { hashKey, identify, parseKeyTable } from './keys';

const ID = (n: number) => `rec${String(n).padStart(14, '0')}`;

const contact = (n: number, stage: string, extra: Partial<Contact> = {}): Contact =>
  ({
    id: ID(n),
    name: `Person ${n}`,
    company: 'Co',
    email: `p${n}@example.com`,
    phone: '+1 555 0100',
    streetLine1: '1 Main St',
    city: 'Town',
    postCode: '12345',
    countryCode: 'USA',
    additionalContactContext: 'private notes',
    confirmAddressUrl: 'https://forms.example/x',
    specificStage: stage,
    flavorText: 'lore',
    latestTrackingNumber: '',
    ...extra,
  }) as unknown as Contact;

function fakeCore(contacts: Contact[]) {
  const calls: { method: string; args: unknown[] }[] = [];
  const log = (method: string, ...args: unknown[]) => calls.push({ method, args });
  const core: Core = {
    getProjects: async () => (log('getProjects'), []),
    getProject: async (id) => (log('getProject', id), null),
    createProject: async (d) => (log('createProject', d), null),
    updateProject: async (id, u) => (log('updateProject', id, u), null),
    deleteProject: async (id) => (log('deleteProject', id), true),
    getContactsPage: async (offset, formula) => (log('getContactsPage', offset, formula), { contacts }),
    searchContactsByName: async (q, l, f) => (log('searchContactsByName', q, l, f), contacts),
    getContactsByIds: async (ids) => (log('getContactsByIds', ids), contacts.filter((c) => ids.includes(c.id))),
    createContact: async (d) => (log('createContact', d), { ...contacts[0], ...d } as Contact),
    updateContact: async (id, u) => {
      log('updateContact', id, u);
      const c = contacts.find((x) => x.id === id)!;
      return { ...c, ...u } as Contact;
    },
    deleteContact: async (id) => (log('deleteContact', id), true),
    linkContactToProject: async (p, c) => (log('linkContactToProject', p, c), true),
    unlinkContactFromProject: async (p, c) => (log('unlinkContactFromProject', p, c), true),
  };
  return { core, calls };
}

const team: Identity = { role: 'team', name: 'Team' };
const designer: Identity = { role: 'design', name: 'Designer' };
const allegra: Identity = { role: 'fulfill', name: 'Allegra' };

const rejects = async (p: Promise<unknown>, status: number) => {
  await expect(p).rejects.toBeInstanceOf(AccessError);
  await expect(p).rejects.toMatchObject({ status });
};

describe('method allowlist', () => {
  const { core } = fakeCore([contact(1, 'Shipped')]);
  it('blocks outside roles from admin-only methods', async () => {
    for (const who of [designer, allegra]) {
      await rejects(run(core, who, 'deleteContact', [ID(1)]), 403);
      await rejects(run(core, who, 'getProjects', []), 403);
      await rejects(run(core, who, 'createContact', [{}]), 403);
    }
  });
  it('rejects unknown methods', async () => {
    await rejects(run(core, team, 'constructor', []), 403);
    await rejects(run(core, team, '__proto__', []), 403);
  });
});

describe('fulfill (print shop)', () => {
  const data = [contact(1, 'Fulfillment'), contact(2, 'Shipped'), contact(3, 'In design')];

  it('asks Airtable for fulfillment stages only; keeps address + email (bulk upload), strips the rest', async () => {
    const { core, calls } = fakeCore(data);
    const page = (await run(core, allegra, 'getContactsPage', [])) as { contacts: Partial<Contact>[] };
    expect(calls[0].args[1]).toBe(stageFormula(['Fulfillment', 'Shipped']));
    expect(page.contacts.map((c) => c.id)).toEqual([ID(1), ID(2)]);
    for (const c of page.contacts) {
      expect(c.email).toBe(`p${c.id === ID(1) ? 1 : 2}@example.com`); // bulk upload matches by email
      expect(c.phone).toBeUndefined();
      expect(c.additionalContactContext).toBeUndefined();
      expect(c.confirmAddressUrl).toBeUndefined();
      expect(c.streetLine1).toBe('1 Main St'); // needs the address to ship
    }
  });

  it('may only write tracking fields and only move to Shipped', async () => {
    const { core, calls } = fakeCore(data);
    await run(core, allegra, 'updateContact', [
      ID(1),
      { latestTrackingNumber: '1Z', specificStage: 'Shipped', email: '', streetLine1: 'hacked', name: 'x' },
    ]);
    expect(calls.at(-1)).toEqual({
      method: 'updateContact',
      args: [ID(1), { latestTrackingNumber: '1Z', specificStage: 'Shipped' }],
    });
    await rejects(run(core, allegra, 'updateContact', [ID(1), { specificStage: 'Design review' }]), 403);
  });

  it('cannot touch records outside fulfillment', async () => {
    const { core } = fakeCore(data);
    await rejects(run(core, allegra, 'updateContact', [ID(3), { latestTrackingNumber: '1Z' }]), 403);
  });
});

describe('design', () => {
  const data = [contact(1, 'In design'), contact(2, 'Shipped')];

  it('sees design records and notes, without email, phone or address', async () => {
    const { core } = fakeCore(data);
    const page = (await run(core, designer, 'getContactsPage', [])) as { contacts: Partial<Contact>[] };
    expect(page.contacts.map((c) => c.id)).toEqual([ID(1)]);
    const [c] = page.contacts;
    expect(c.email).toBeUndefined();
    expect(c.phone).toBeUndefined();
    expect(c.streetLine1).toBeUndefined();
    expect(c.city).toBeUndefined();
    expect(c.flavorText).toBe('lore');
    expect(c.additionalContactContext).toBe('private notes'); // designer needs the notes
  });

  it('drops fields it may not write, so a full-form save cannot blank them', async () => {
    const { core, calls } = fakeCore(data);
    await run(core, designer, 'updateContact', [
      ID(1),
      { flavorText: 'new', email: '', phone: '', streetLine1: '', contactAddedBy: 'Designer', specificStage: 'Design review' },
    ]);
    expect(calls.at(-1)!.args[1]).toEqual({ flavorText: 'new', specificStage: 'Design review' });
  });

  it('search results are scoped and stripped too', async () => {
    const { core } = fakeCore(data);
    const found = (await run(core, designer, 'searchContactsByName', ['Person', 999])) as Partial<Contact>[];
    expect(found.map((c) => c.id)).toEqual([ID(1)]);
    expect(found[0].email).toBeUndefined();
  });

  it('search sends the stage filter to Airtable so the limit counts only its records', async () => {
    const { core, calls } = fakeCore(data);
    await run(core, designer, 'searchContactsByName', ['Person', 8]);
    expect(calls.at(-1)!.args).toEqual(['Person', 8, stageFormula(['Gathering details', 'Drafting copy', 'In design', 'Design rejected'])]);
  });

  it('cannot change the gifters\' review verdicts', async () => {
    const { core, calls } = fakeCore(data);
    await run(core, designer, 'updateContact', [
      ID(1),
      { rejectRound1: false, round1DraftFeedback: '', rejectRound2: false, round2DraftFeedback: '', latestDesignFeedback: 'fixed' },
    ]);
    expect(calls.at(-1)!.args[1]).toEqual({ latestDesignFeedback: 'fixed' });
  });

  it('only stores http(s) links, so a javascript: link cannot run on admin pages', async () => {
    const { core, calls } = fakeCore(data);
    await rejects(run(core, designer, 'updateContact', [ID(1), { linkedinUrl: 'javascript:alert(1)' }]), 400);
    await rejects(run(core, designer, 'updateContact', [ID(1), { linkedinUrl: ' JavaScript:alert(1)' }]), 400);
    await rejects(run(core, designer, 'updateContact', [ID(1), { designFiles: [{ url: 'data:text/html,x' }] }]), 400);
    await rejects(run(core, designer, 'updateContact', [ID(1), { headshot: ['javascript:x'] }]), 400);
    await run(core, designer, 'updateContact', [ID(1), { linkedinUrl: 'linkedin.com/in/someone' }]);
    expect(calls.at(-1)!.args[1]).toEqual({ linkedinUrl: 'https://linkedin.com/in/someone' });
    await run(core, designer, 'updateContact', [ID(1), { designFiles: [{ url: 'https://res.cloudinary.com/x.pdf', filename: 'x' }] }]);
    expect(calls.at(-1)!.args[1]).toEqual({ designFiles: [{ url: 'https://res.cloudinary.com/x.pdf', filename: 'x' }] });
  });
});

describe('team', () => {
  it('keeps every page working: all contacts with every field, all methods', async () => {
    const { core } = fakeCore([contact(1, ''), contact(2, 'Shipped')]);
    const page = (await run(core, team, 'getContactsPage', [])) as { contacts: Contact[] };
    expect(page.contacts).toHaveLength(2);
    expect(page.contacts[0].email).toBe('p1@example.com');
    await run(core, team, 'createContact', [{ name: 'New', contactAddedBy: 'John' }]);
    await run(core, team, 'deleteContact', [ID(1)]);
    await run(core, team, 'getProjects', []);
  });
});

describe('input validation', () => {
  it('rejects malformed record ids', async () => {
    const { core } = fakeCore([contact(1, '')]);
    await rejects(run(core, team, 'deleteContact', ['rec123/../../x']), 400);
    await rejects(run(core, team, 'updateContact', ['nope', {}]), 400);
  });
  it('escapes backslashes and quotes in search text', () => {
    expect(escapeFormulaString('a"b\\')).toBe('a\\"b\\\\');
  });
});

describe('passwords', () => {
  const pw = 'abcde-fghjk-mnpqr-stuvw';
  const table = parseKeyTable(JSON.stringify({ [hashKey(pw)]: { role: 'fulfill', name: 'Allegra' } }));
  it('finds a password by its hash, ignoring case and stray spaces', () => {
    expect(identify(table, pw)).toEqual({ role: 'fulfill', name: 'Allegra' });
    expect(identify(table, `  ${pw.toUpperCase()} `)).toEqual({ role: 'fulfill', name: 'Allegra' });
  });
  it('rejects missing, short and unknown passwords', () => {
    expect(identify(table, null)).toBeNull();
    expect(identify(table, 'short')).toBeNull();
    expect(identify(table, 'zzzzz-zzzzz-zzzzz-zzzzz')).toBeNull();
  });
  it('refuses a broken key table instead of guessing', () => {
    expect(() => parseKeyTable('{"abc": {"role": "team", "name": "x"}}')).toThrow();
    expect(() => parseKeyTable(JSON.stringify({ [hashKey(pw)]: { role: 'root', name: 'x' } }))).toThrow();
  });
});
