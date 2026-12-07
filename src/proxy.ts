import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

// Clerk's middleware keeps the session cookie fresh and makes auth state
// available to the app. Access control is NOT done here: Convex functions check
// identity and roles on every call, and the UI only mirrors those checks.
// Without Clerk keys we pass requests through; the root layout then shows a
// configuration notice instead of the app.
export default process.env.CLERK_SECRET_KEY
  ? clerkMiddleware()
  : () => NextResponse.next();

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
