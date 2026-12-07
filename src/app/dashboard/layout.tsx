import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth-gate";
import { DashboardNav } from "@/components/dashboard-nav";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <DashboardNav />
      <AuthGate>{children}</AuthGate>
    </>
  );
}
