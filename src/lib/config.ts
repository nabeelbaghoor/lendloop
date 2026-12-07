// Public configuration checks. NEXT_PUBLIC_* values are inlined at build time.

const REQUIRED_PUBLIC_ENV = {
  NEXT_PUBLIC_CONVEX_URL: process.env.NEXT_PUBLIC_CONVEX_URL,
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
};

/** Names of required public env vars that are missing for this build. */
export function missingPublicConfig(): string[] {
  return Object.entries(REQUIRED_PUBLIC_ENV)
    .filter(([, value]) => !value)
    .map(([name]) => name);
}
