// Browser side of the Airtable calls. Same methods the pages always used, but each one
// asks the server (/api/airtable) instead of talking to Airtable with a token in the page.
// On failure the methods return the same empty values as before ([], null, false).
import { Project, Contact } from '../types';
import { getDashboardKey, signalAccessDenied } from './dashboardKey';

async function call<T>(method: string, args: unknown[], fallback: T): Promise<T> {
  const key = getDashboardKey();
  if (!key) {
    signalAccessDenied();
    return fallback;
  }
  try {
    const res = await fetch('/api/airtable', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dashboard-key': key },
      body: JSON.stringify({ method, args }),
    });
    if (res.status === 401) {
      signalAccessDenied();
      return fallback;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error(`Airtable ${method} failed (${res.status}):`, body.error);
      return fallback;
    }
    return (body.result ?? fallback) as T;
  } catch (error) {
    console.error(`Airtable ${method} failed:`, error);
    return fallback;
  }
}

export interface DashboardIdentity {
  role: 'team' | 'design' | 'fulfill';
  name: string;
}

export class AirtableService {
  static whoami(): Promise<DashboardIdentity | null> {
    return call('whoami', [], null);
  }

  // Projects operations
  static getProjects(): Promise<Project[]> {
    return call('getProjects', [], []);
  }

  static getProject(id: string): Promise<Project | null> {
    return call('getProject', [id], null);
  }

  static createProject(projectData: Partial<Project>): Promise<Project | null> {
    return call('createProject', [projectData], null);
  }

  static updateProject(id: string, updates: Partial<Project>): Promise<Project | null> {
    return call('updateProject', [id, updates], null);
  }

  static deleteProject(id: string): Promise<boolean> {
    return call('deleteProject', [id], false);
  }

  // Contacts operations. The server returns 100 per call (one call for the whole table
  // would pass Netlify's time limit), so this loops until Airtable has no more pages.
  static async getContacts(): Promise<Contact[]> {
    const all: Contact[] = [];
    let offset: string | undefined;
    do {
      const page = await call<{ contacts: Contact[]; offset?: string } | null>(
        'getContactsPage', [offset], null
      );
      if (!page) return []; // same as before: a failed load shows nothing, never half a list
      all.push(...page.contacts);
      offset = page.offset;
    } while (offset);
    return all;
  }

  static searchContactsByName(query: string, limit: number = 10): Promise<Contact[]> {
    if (!(query || '').trim()) return Promise.resolve([]);
    return call('searchContactsByName', [query, limit], []);
  }

  static getContactsByIds(contactIds: string[]): Promise<Contact[]> {
    if (!contactIds || contactIds.length === 0) return Promise.resolve([]);
    return call('getContactsByIds', [contactIds], []);
  }

  static createContact(contactData: Partial<Contact>): Promise<Contact | null> {
    return call('createContact', [contactData], null);
  }

  static updateContact(id: string, updates: Partial<Contact>): Promise<Contact | null> {
    return call('updateContact', [id, updates], null);
  }

  static deleteContact(id: string): Promise<boolean> {
    return call('deleteContact', [id], false);
  }

  static linkContactToProject(projectId: string, contactId: string): Promise<boolean> {
    return call('linkContactToProject', [projectId, contactId], false);
  }

  static unlinkContactFromProject(projectId: string, contactId: string): Promise<boolean> {
    return call('unlinkContactFromProject', [projectId, contactId], false);
  }
}
