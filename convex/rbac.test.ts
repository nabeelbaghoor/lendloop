import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { ADMIN, createTool, inDays, setup } from "./test.helpers";

beforeEach(() => {
  // Freeze scheduled notification deliveries; they are covered in automation.test.ts.
  vi.useFakeTimers();
  vi.stubEnv("ADMIN_USER_IDS", ADMIN.subject);
  vi.stubEnv("ADMIN_EMAILS", "");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("authentication", () => {
  it("rejects anonymous writes", async () => {
    const { t } = setup();
    await expect(
      t.mutation(api.tools.create, {
        name: "Ladder",
        category: "ladders",
        condition: "good",
        description: "",
      }),
    ).rejects.toThrow(/UNAUTHENTICATED/);
  });

  it("returns empty private lists when signed out", async () => {
    const { t } = setup();
    expect(await t.query(api.tools.list, {})).toEqual([]);
    expect(await t.query(api.loans.myRequests, {})).toEqual([]);
    expect(await t.query(api.users.me, {})).toBeNull();
  });
});

describe("public listing", () => {
  it("exposes only name and category, never owner details", async () => {
    const { t, alice } = setup();
    await createTool(alice);
    const list = await t.query(api.tools.listPublic, {});
    expect(list).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
  });
});

describe("listing ownership", () => {
  it("lets owners edit and delete their own listings", async () => {
    const { alice } = setup();
    const toolId = await createTool(alice);
    await alice.mutation(api.tools.update, {
      toolId,
      name: "Hammer drill",
      category: "power_tools",
      condition: "fair",
      description: "",
    });
    await alice.mutation(api.tools.remove, { toolId });
    expect(await alice.query(api.tools.mine, {})).toEqual([]);
  });

  it("forbids editing or deleting someone else's listing", async () => {
    const { alice, bob } = setup();
    const toolId = await createTool(alice);
    await expect(
      bob.mutation(api.tools.update, {
        toolId,
        name: "Mine now",
        category: "power_tools",
        condition: "good",
        description: "",
      }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(bob.mutation(api.tools.remove, { toolId })).rejects.toThrow(
      /FORBIDDEN/,
    );
  });

  it("lets an admin remove any listing", async () => {
    const { alice, admin } = setup();
    const toolId = await createTool(alice);
    await admin.mutation(api.tools.remove, { toolId });
    expect(await alice.query(api.tools.mine, {})).toEqual([]);
  });

  it("validates listing input on the server", async () => {
    const { alice } = setup();
    await expect(
      alice.mutation(api.tools.create, {
        name: " x ",
        category: "garden",
        condition: "good",
        description: "",
      }),
    ).rejects.toThrow(/INVALID_INPUT/);
    await expect(
      alice.mutation(api.tools.create, {
        name: "Rake",
        // @ts-expect-error: not a category, rejected by the Convex validator
        category: "weapons",
        condition: "good",
        description: "",
      }),
    ).rejects.toThrow();
  });
});

describe("borrow requests", () => {
  it("only lets the tool owner approve, decline or mark returned", async () => {
    const { alice, bob, carol } = setup();
    const toolId = await createTool(alice);
    const loanId = await bob.mutation(api.loans.request, {
      toolId,
      startDate: inDays(1),
      endDate: inDays(3),
    });

    for (const actor of [bob, carol]) {
      await expect(actor.mutation(api.loans.approve, { loanId })).rejects.toThrow(
        /FORBIDDEN/,
      );
      await expect(actor.mutation(api.loans.decline, { loanId })).rejects.toThrow(
        /FORBIDDEN/,
      );
    }

    await alice.mutation(api.loans.approve, { loanId });
    await expect(
      carol.mutation(api.loans.markReturned, { loanId }),
    ).rejects.toThrow(/FORBIDDEN/);
    await alice.mutation(api.loans.markReturned, { loanId });

    const [loan] = await bob.query(api.loans.myRequests, {});
    expect(loan.status).toBe("returned");
  });

  it("only lets the borrower cancel their own request", async () => {
    const { alice, bob, carol } = setup();
    const toolId = await createTool(alice);
    const loanId = await bob.mutation(api.loans.request, {
      toolId,
      startDate: inDays(1),
      endDate: inDays(2),
    });
    await expect(carol.mutation(api.loans.cancel, { loanId })).rejects.toThrow(
      /FORBIDDEN/,
    );
    await bob.mutation(api.loans.cancel, { loanId });
  });

  it("rejects borrowing your own tool and bad date ranges", async () => {
    const { alice, bob } = setup();
    const toolId = await createTool(alice);
    await expect(
      alice.mutation(api.loans.request, {
        toolId,
        startDate: inDays(1),
        endDate: inDays(2),
      }),
    ).rejects.toThrow(/own tool/);
    await expect(
      bob.mutation(api.loans.request, {
        toolId,
        startDate: inDays(5),
        endDate: inDays(2),
      }),
    ).rejects.toThrow(/on or after/);
    await expect(
      bob.mutation(api.loans.request, {
        toolId,
        startDate: inDays(-10),
        endDate: inDays(-8),
      }),
    ).rejects.toThrow(/past/);
    await expect(
      bob.mutation(api.loans.request, {
        toolId,
        startDate: "2026-02-30",
        endDate: "2026-03-02",
      }),
    ).rejects.toThrow(/valid calendar dates/);
  });

  it("rejects requests that overlap an approved loan", async () => {
    const { alice, bob, carol } = setup();
    const toolId = await createTool(alice);
    const loanId = await bob.mutation(api.loans.request, {
      toolId,
      startDate: inDays(2),
      endDate: inDays(5),
    });
    await alice.mutation(api.loans.approve, { loanId });

    await expect(
      carol.mutation(api.loans.request, {
        toolId,
        startDate: inDays(5),
        endDate: inDays(7),
      }),
    ).rejects.toThrow(/overlap/);
    // Back-to-back is fine.
    await carol.mutation(api.loans.request, {
      toolId,
      startDate: inDays(6),
      endDate: inDays(7),
    });
  });

  it("auto-declines overlapping pending requests when one is approved", async () => {
    const { alice, bob, carol } = setup();
    const toolId = await createTool(alice);
    const bobLoan = await bob.mutation(api.loans.request, {
      toolId,
      startDate: inDays(1),
      endDate: inDays(4),
    });
    await carol.mutation(api.loans.request, {
      toolId,
      startDate: inDays(3),
      endDate: inDays(6),
    });
    await alice.mutation(api.loans.approve, { loanId: bobLoan });
    const [carolLoan] = await carol.query(api.loans.myRequests, {});
    expect(carolLoan.status).toBe("declined");
  });

  it("blocks owners from deleting a tool that is out on loan", async () => {
    const { alice, bob } = setup();
    const toolId = await createTool(alice);
    const loanId = await bob.mutation(api.loans.request, {
      toolId,
      startDate: inDays(0),
      endDate: inDays(2),
    });
    await alice.mutation(api.loans.approve, { loanId });
    await expect(alice.mutation(api.tools.remove, { toolId })).rejects.toThrow(
      /CONFLICT/,
    );
  });
});

describe("admin-only functions", () => {
  it("rejects regular users", async () => {
    const { alice, bob } = setup();
    await createTool(alice);
    const me = await alice.query(api.users.me, {});
    expect(me?.isAdmin).toBe(false);

    await expect(
      bob.mutation(api.users.setTrustedLender, { userId: me!.id, trusted: true }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(bob.query(api.loans.listAll, {})).rejects.toThrow(/FORBIDDEN/);
    await expect(bob.query(api.users.listLenders, {})).rejects.toThrow(/FORBIDDEN/);
    await expect(bob.query(api.automation.recentFailures, {})).rejects.toThrow(
      /FORBIDDEN/,
    );
  });

  it("lets admins mark a Trusted Lender, visible to other users", async () => {
    const { alice, bob, admin } = setup();
    await createTool(alice);
    await admin.mutation(api.users.store, {});
    expect((await admin.query(api.users.me, {}))?.isAdmin).toBe(true);

    const [lender] = await admin.query(api.users.listLenders, {});
    expect(lender).toMatchObject({ name: "Alice Lender", listingCount: 1 });
    await admin.mutation(api.users.setTrustedLender, {
      userId: lender.id,
      trusted: true,
    });

    await bob.mutation(api.users.store, {});
    const [card] = await bob.query(api.tools.list, {});
    expect(card.owner).toEqual({ name: "Alice Lender", isTrustedLender: true });
    expect(await admin.query(api.loans.listAll, {})).toEqual([]);
  });

  it("derives admin from verified emails only, never from the client", async () => {
    vi.stubEnv("ADMIN_EMAILS", "boss@example.com");
    const { t } = setup();
    const verified = t.withIdentity({
      subject: "user_boss",
      email: "Boss@Example.com",
      emailVerified: true,
    });
    const unverified = t.withIdentity({
      subject: "user_impostor",
      email: "boss@example.com",
      emailVerified: false,
    });
    await verified.mutation(api.users.store, {});
    await unverified.mutation(api.users.store, {});
    expect((await verified.query(api.users.me, {}))?.isAdmin).toBe(true);
    expect((await unverified.query(api.users.me, {}))?.isAdmin).toBe(false);
  });
});
