import { ThaID } from 'thaid';

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set, see .env.example`);
  return value;
};

// Made on first use, because "next build" loads this file without your secrets.
let client: ThaID | undefined;
export const thaid = () =>
  (client ??= new ThaID({
    clientId: env('THAID_CLIENT_ID'),
    clientSecret: env('THAID_CLIENT_SECRET'),
    redirectUri: env('THAID_REDIRECT_URI'),
    issuer: process.env.THAID_ISSUER, // empty means production
    scopes: ['pid', 'name'],
  }));
