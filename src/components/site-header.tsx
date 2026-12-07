"use client";

import { SignInButton, UserButton, useAuth } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { Logo } from "./logo";
import { Button } from "./ui";

export function SiteHeader() {
  const { isLoaded, isSignedIn } = useAuth();
  const me = useQuery(api.users.me);

  return (
    <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Logo />
          LendLoop
        </Link>
        <nav className="flex items-center gap-2 text-sm">
          {isLoaded && isSignedIn && (
            <>
              <Link
                href="/dashboard"
                className="rounded-lg px-3 py-2 font-medium text-stone-700 hover:bg-stone-100"
              >
                Dashboard
              </Link>
              {me?.isAdmin && (
                <Link
                  href="/admin"
                  className="rounded-lg px-3 py-2 font-medium text-stone-700 hover:bg-stone-100"
                >
                  Admin
                </Link>
              )}
              <UserButton />
            </>
          )}
          {isLoaded && !isSignedIn && (
            <SignInButton mode="modal" forceRedirectUrl="/dashboard">
              <Button size="sm">Sign in</Button>
            </SignInButton>
          )}
        </nav>
      </div>
    </header>
  );
}
