"use client";

import { SignInButton, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { Button } from "./ui";

export function HeroCta() {
  const { isLoaded, isSignedIn } = useAuth();
  if (isLoaded && isSignedIn) {
    return (
      <Link
        href="/dashboard"
        className="inline-flex rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-800"
      >
        Go to your dashboard
      </Link>
    );
  }
  return (
    <SignInButton mode="modal" forceRedirectUrl="/dashboard">
      <Button className="px-5 py-2.5" disabled={!isLoaded}>
        Sign in to lend or borrow
      </Button>
    </SignInButton>
  );
}
