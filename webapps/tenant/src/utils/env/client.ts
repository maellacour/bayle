'use client';

declare global {
  interface Window {
    // public/__ENV.js, written at start-up by
    // webapps/commonui/scripts/generateruntimeenvfile.js (as in the landlord
    // app) and loaded by the root layout before the app's code
    __ENV?: Record<string, string | undefined>;
  }
}

export default function getEnv(key: string) {
  if (typeof window === 'undefined') {
    return process.env[key];
  }
  return window.__ENV?.[`NEXT_PUBLIC_${key}`];
}
