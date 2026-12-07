"use client";

import { useAuth } from "@clerk/nextjs";
import { ConvexReactClient, useConvexAuth, useMutation } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { useEffect, type ReactNode } from "react";
import { api } from "@convex/_generated/api";

// One client per browser tab, created at module load (outside of rendering).
// Guarded so a build without the URL cannot crash; the root layout shows a
// configuration notice in that case and never renders the provider.
const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
const convex = convexUrl ? new ConvexReactClient(convexUrl) : null;

/** Connects Convex to the Clerk session so every call carries the user's JWT. */
export function ConvexClientProvider({ children }: { children: ReactNode }) {
  if (!convex) return <>{children}</>;
  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      <StoreUserOnSignIn />
      {children}
    </ConvexProviderWithClerk>
  );
}

/** Creates or refreshes the user's row in Convex once the session is verified. */
function StoreUserOnSignIn() {
  const { isAuthenticated } = useConvexAuth();
  const storeUser = useMutation(api.users.store);
  useEffect(() => {
    if (isAuthenticated) {
      storeUser().catch((error) => console.error("Could not store user", error));
    }
  }, [isAuthenticated, storeUser]);
  return null;
}
