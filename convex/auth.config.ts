import type { AuthConfig } from "convex/server";

// Convex accepts Clerk-issued JWTs for this issuer whose audience is "convex"
// (Clerk's Convex integration, or a JWT template named "convex").
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
