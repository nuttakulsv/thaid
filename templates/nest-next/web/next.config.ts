import type { NextConfig } from 'next';

const api = process.env.API_URL ?? 'http://localhost:4000';

// The browser only ever sees one address. That way the cookies just work, and there is no CORS to set up.
export default {
  rewrites: async () => [
    { source: '/callback', destination: `${api}/callback` },
    { source: '/api/:path*', destination: `${api}/:path*` },
  ],
} satisfies NextConfig;
