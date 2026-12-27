import { beforeEach, expect, test } from "vitest";
import type { AdminApi } from "@/lib/api/contract";
import { buildDemoStore, demoApi, type DemoStore } from "@/lib/api/demo/api";
import { demoAdmins } from "@/lib/api/demo/seed";

let db: DemoStore;
let api: AdminApi;
const as = (role: string) => demoApi(demoAdmins().find((a) => a.role === role)!, db);
beforeEach(() => { db = buildDemoStore(); api = as("super_admin"); });

/** A wallet's two balances are what its entries add up to. */
function checkWallets() {
  for (const w of db.ops.wallets) {
    const sum = (bucket: string) => (db.ops.entries.get(w.id) ?? []).filter((e) => e.bucket === bucket).reduce((n, e) => n + e.amountKobo, 0);
    expect([sum("balance"), sum("credit")], w.owner.legalName).toEqual([w.balanceKobo, w.creditKobo]);
  }
}
const waiting = (reason: string) => db.ops.approvals.find((a) => a.reason === reason)!;

test("wallet balances are the sum of their entries", () => checkWallets());

test("credit reaches a wallet once, and only after somebody else approves it", async () => {
  const wallet = db.ops.wallets[0]!;
  const before = wallet.creditKobo;
  await as("finance").requestWalletChange(wallet.id, { bucket: "credit", amountKobo: 50_000, note: "Late trip" });
  const { id } = waiting("Late trip");
  await expect(as("finance").approve(id)).rejects.toMatchObject({ code: "OWN_REQUEST" });
  expect(wallet.creditKobo).toBe(before);
  await api.approve(id);
  await expect(api.approve(id)).rejects.toThrow(/already decided/);
  expect(wallet.creditKobo).toBe(before + 50_000);
  checkWallets();
});

test("a declined change moves nothing and needs a reason", async () => {
  const wallet = db.ops.wallets[0]!;
  const before = wallet.balanceKobo;
  await as("finance").requestWalletChange(wallet.id, { bucket: "balance", amountKobo: 70_000, note: "Correction" });
  const { id } = waiting("Correction");
  await expect(api.decline(id, " ")).rejects.toThrow();
  await api.decline(id, "Not owed");
  await expect(api.approve(id)).rejects.toThrow();
  expect(wallet.balanceKobo).toBe(before);
});

test("a refund above the limit waits, can't be asked for twice, and can go to the wallet", async () => {
  db.settings.refundApprovalAboveKobo = 100_000;
  const payment = db.payments.find((p) => p.amountKobo > 300_000 && p.refundedKobo === 0 && db.settlements.some((s) => s.bookingId === p.bookingId && s.status === "pending"))!;
  await api.refundPayment(payment.id, { reason: "Small", amountKobo: 100_000, to: "wallet" });
  expect(payment.refundedKobo).toBe(100_000);
  await api.refundPayment(payment.id, { reason: "Large", amountKobo: 200_000, to: "wallet" });
  expect(payment.refundedKobo).toBe(100_000);
  await expect(api.refundPayment(payment.id, { reason: "Again", amountKobo: 1_000 })).rejects.toThrow(/waiting for approval/);
  await as("finance").approve(waiting("Large").id);
  expect(payment.refundedKobo).toBe(300_000);
  expect(db.ops.entries.get(`wal-${payment.passenger.id}`)!.filter((e) => e.type === "refund").slice(0, 2).map((e) => e.amountKobo).sort()).toEqual([100_000, 200_000]);
  checkWallets();
});

test("no identity check runs without the person's consent, and a check decides nothing", async () => {
  const people = db.ops.kyc.filter((k) => k.subjectType === "customer" && k.status === "pending");
  await expect(api.runCheck(people.find((k) => !k.consentAt)!.id, "nin")).rejects.toThrow(/not agreed/);
  const agreed = people.find((k) => k.consentAt && k.availableChecks.includes("nin"))!;
  await api.runCheck(agreed.id, "nin");
  const after = (await api.kycCase(agreed.id))!;
  expect(after.status).toBe("pending");
  expect(after.checkHistory[0]).toMatchObject({ type: "nin", provider: "test" });
});

test("a company's new name sends it back for review; a new phone number does not", async () => {
  const company = db.ops.companies.find((c) => c.status === "approved")!;
  await api.updateCompany(company.id, { phone: "+2348030000001" });
  expect((await api.company(company.id))!.status).toBe("approved");
  await api.updateCompany(company.id, { name: "Another Name" });
  expect((await api.company(company.id))!.status).toBe("pending");
  expect((await api.kycCase(company.kycCaseId))!.status).toBe("pending");
});

test("each role is refused what is not its work", async () => {
  await expect(as("support").approve("x")).rejects.toMatchObject({ status: 403 });
  await expect(as("support").freezeWallet("x", "y")).rejects.toMatchObject({ status: 403 });
  await expect(as("finance").kycCases({})).rejects.toMatchObject({ status: 403 });
  await expect(as("finance").runCheck("x", "nin")).rejects.toMatchObject({ status: 403 });
  await expect(as("verifier").wallets({})).rejects.toMatchObject({ status: 403 });
  await expect(as("finance").admins({})).rejects.toMatchObject({ status: 403 });
});

test("liveness: only a check that did not happen is null, and an administrator can't run one", async () => {
  const people = db.ops.kyc.filter((k) => k.subjectType !== "company");
  for (const status of ["passed", "unavailable"]) expect(people.some((k) => k.liveness?.status === status), status).toBe(true);
  expect(people.some((k) => !k.liveness)).toBe(true);
  for (const k of people) expect(k.checks.some((c) => c.type === "liveness")).toBe(k.liveness !== null);
  for (const l of people.flatMap((k) => k.liveness ?? [])) if (l.status === "passed") expect(l.doubts).toEqual([]);
  // Photos go after 30 days.
  const today = new Date().toISOString().slice(0, 10);
  const photos = people.flatMap((k) => k.liveness ?? []).map((l) => ({ past: l.photosDeletedOn < today, due: l.photosDeletedOn === today, kept: l.photos.some((p) => p.fileId) }));
  expect(photos.some((p) => p.past)).toBe(true);
  for (const p of photos) if (!p.due) expect(p.kept).toBe(!p.past);
  expect(db.ops.kyc.flatMap((k) => k.availableChecks as string[])).not.toContain("liveness");
});
