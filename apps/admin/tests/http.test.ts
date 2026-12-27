import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { callerHeaders } from "@/lib/caller";
import { httpApi, login, SignedOut } from "@/lib/api/http";

let base = "";
let seen: { ip?: unknown; method?: string; url?: string; token?: string; body: string }[] = [];
let answer: { status: number; body?: unknown } = { status: 200, body: {} };

const read = async (req: IncomingMessage) => { let s = ""; for await (const c of req) s += c; return s; };
const server = createServer(async (req, res) => {
  seen.push({ ip: req.headers["x-interride-client-ip"], method: req.method, url: req.url, token: req.headers.authorization, body: await read(req) });
  res.writeHead(answer.status, { "content-type": "application/json" }).end(answer.body === undefined ? undefined : JSON.stringify(answer.body));
});
beforeAll(async () => { await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`; });
afterAll(() => { server.close(); });
beforeEach(() => { seen = []; answer = { status: 200, body: {} }; });

test("sends the token, and leaves empty filters out", async () => {
  await httpApi(base, "tok").trips({ q: "", status: undefined, page: 2 });
  expect(seen[0]).toMatchObject({ method: "GET", url: "/v1/admin/trips?page=2", token: "Bearer tok" });
});

test("an id from the address can't reach another endpoint", async () => {
  await httpApi(base, "tok").user("../settings?x=1");
  expect(seen[0]!.url).toBe("/v1/admin/users/..%2Fsettings%3Fx%3D1");
});

test("a change that answers 204 succeeds, and sends kobo", async () => {
  answer = { status: 204 };
  await httpApi(base, "tok").refundPayment("p1", { amountKobo: 50_000, reason: "Trip cancelled" });
  expect(JSON.parse(seen[0]!.body)).toEqual({ amountKobo: 50_000, reason: "Trip cancelled" });
});

test("refusals keep the API's own words; a missing record is null; 401 signs out", async () => {
  const api = httpApi(base, "tok");
  answer = { status: 409, body: { error: { code: "INVALID_STATE", message: "Already paid." } } };
  await expect(api.releaseSettlement("s1")).rejects.toMatchObject({ message: "Already paid.", status: 409 });
  answer = { status: 404, body: { error: { code: "NOT_FOUND", message: "No" } } };
  expect(await api.trip("t1")).toBeNull();
  answer = { status: 401, body: {} };
  await expect(api.overview()).rejects.toBeInstanceOf(SignedOut);
  answer = { status: 401, body: { error: { code: "INVALID_CREDENTIALS", message: "Wrong email or password." } } };
  await expect(login(base, { email: "a@example.com", password: "x" })).rejects.toMatchObject({ message: "Wrong email or password." });
});

test("a change whose answer is lost says it may have been saved", async () => {
  await expect(httpApi("http://127.0.0.1:1/v1", "t").releaseSettlement("s")).rejects.toThrow(/may or may not/);
});

test("a driver leaves a company by DELETE, and a paper is sent as a form", async () => {
  const api = httpApi(base, "tok");
  answer = { status: 204 };
  await api.removeCompanyDriver("c/1", "u1");
  expect(seen[0]).toMatchObject({ method: "DELETE", url: "/v1/admin/companies/c%2F1/drivers/u1" });
  answer = { status: 200, body: { id: "f1" } };
  await api.uploadFile(new File(["paper"], "cac.pdf", { type: "application/pdf" }));
  expect(seen[1]!.body).toMatch(/name="file"; filename="cac.pdf"[\s\S]*paper/);
});

test("the code of a refusal is kept, so a page can act on it", async () => {
  answer = { status: 403, body: { error: { code: "OWN_REQUEST", message: "Ask somebody else." } } };
  await expect(httpApi(base, "tok").approve("a1")).rejects.toMatchObject({ code: "OWN_REQUEST", message: "Ask somebody else." });
});

test("the API hears the address our own proxy saw, never one the visitor wrote", async () => {
  const visitor = (chain: string) => new Headers({ "x-forwarded-for": chain, "user-agent": "Phone" });
  const env = { WEB_SERVER_KEY: "k".repeat(32), TRUST_PROXY: "1" };
  expect(callerHeaders(visitor("1.1.1.1, 9.9.9.9"), env)["x-interride-client-ip"]).toBe("9.9.9.9");
  expect(callerHeaders(visitor("1.1.1.1, 9.9.9.9, 10.0.0.2"), { ...env, TRUST_PROXY: "2" })["x-interride-client-ip"]).toBe("9.9.9.9");
  for (const e of [{ ...env, TRUST_PROXY: undefined }, { ...env, TRUST_PROXY: "x" }, { ...env, TRUST_PROXY: "5" }, { TRUST_PROXY: "1" }]) expect(callerHeaders(visitor("1.1.1.1, 9.9.9.9"), e)).toEqual({ "user-agent": "Phone" });
  await httpApi(base, "tok", callerHeaders(visitor("9.9.9.9"), env)).overview();
  expect(seen[0]!.ip).toBe("9.9.9.9");
});
