import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  post: undefined as undefined | ((args: { request: Request }) => Promise<Response>),
  authenticate: vi.fn(), contacts: vi.fn(), companies: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { server: { handlers: { POST: NonNullable<typeof state.post> } } }) => {
    state.post = options.server.handlers.POST;
    return options;
  },
}));
vi.mock("@/utils/landscapes-sync.server", () => ({ authenticateLandscapesRequest: state.authenticate }));
vi.mock("@/utils/sheets.server", () => ({ buildContacts: state.contacts, buildPortfolioCompanies: state.companies }));
import "../routes/api/public/landscapes-event-contacts";

async function post(body: string) {
  if (!state.post) throw new Error("POST handler was not registered");
  return state.post({ request: new Request("https://crm.example/api/public/landscapes-event-contacts", { method: "POST", body }) });
}

describe("Landscapes contacts POST", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.authenticate.mockResolvedValue(null);
    state.contacts.mockResolvedValue([{ id: "person-1", name: "Ada", company: "VAST Data", title: "VP", email: "ada@example.com", phone: "" }]);
    state.companies.mockResolvedValue([{ name: "VAST Data", urid: "123e4567-e89b-42d3-a456-426614174000" }]);
  });
  it("rejects unauthenticated callers before reading any contacts or parsing JSON", async () => {
    state.authenticate.mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }));
    expect((await post("not JSON")).status).toBe(401);
    expect(state.contacts).not.toHaveBeenCalled();
    expect(state.companies).not.toHaveBeenCalled();
  });
  it.each(["not JSON", '{"company_urids":["invalid"]}'])("rejects invalid input without loading data: %s", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(state.contacts).not.toHaveBeenCalled();
  });
  it("returns filtered contacts with no-store after authentication", async () => {
    const response = await post('{"company_urids":["123e4567-e89b-42d3-a456-426614174000"],"query":"ada"}');
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ contacts: [{ crm_id: "person-1", company: "vast-data", email: "ada@example.com", is_active: true }] });
    expect(state.authenticate).toHaveBeenCalledOnce();
  });
  it("fails visibly without returning upstream errors or contacts", async () => {
    state.contacts.mockRejectedValue(new Error("sensitive upstream details"));
    const response = await post("{}");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Failed to load event contacts." });
  });
});