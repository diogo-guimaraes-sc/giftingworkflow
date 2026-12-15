// The Airtable token and base id live only on the server (Netlify env: AIRTABLE_TOKEN,
// AIRTABLE_BASE_ID). Never add VITE_AIRTABLE_* back: Vite puts VITE_ vars in the public JS.

export const PREDEFINED_CONTACT_CREATORS: string[] = [
  'Wiz',   // REPLACE WITH YOUR ACTUAL CREATOR NAMES FROM AIRTABLE
  'Daniel', // REPLACE WITH YOUR ACTUAL CREATOR NAMES FROM AIRTABLE
  'John',   // REPLACE WITH YOUR ACTUAL CREATOR NAMES FROM AIRTABLE
  // Add all other actual names from your Airtable "Contact Added By" field here
].sort(); // This sorts the names alphabetically
