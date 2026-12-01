import { describe, expect, it } from "vitest";
import { domainEditSchema, resolveDomainEdit, saveDomainEditsSchema, type DomainRecord } from "./vic-domain-edits";

const record: DomainRecord = { entity: "contact", urid: "person-1", name: "Test Person", company: "Example", current: "Other", evidence: "CISO", row: 2, column: 7 };
const request = { edit: { entity: "contact" as const, urid: "person-1", field: "primaryArea" as const, value: "Security" as const }, expected: "Other" };
describe("reviewed domain edits", () => {
  it("requires explicit approval before any bulk save", () => {
    const input = { operationId: "d0fac9c2-9d26-4ec8-a006-861ad5c050e5", edits: [request] };
    expect(saveDomainEditsSchema.safeParse(input).success).toBe(false);
    expect(saveDomainEditsSchema.safeParse({ ...input, approved: true }).success).toBe(true);
  });
  it("allows domain classifications only, never ratings or permissions", () => {
    expect(domainEditSchema.safeParse({ ...request.edit, field: "temperature", value: "Council" }).success).toBe(false);
    expect(domainEditSchema.safeParse({ ...request.edit, role: "admin" }).success).toBe(false);
  });
  it("preserves the distinct CRM domain taxonomies", () => {
    expect(domainEditSchema.safeParse({ ...request.edit, value: "AI & Data" }).success).toBe(true);
    expect(domainEditSchema.safeParse({ ...request.edit, value: "AI" }).success).toBe(false);
    expect(domainEditSchema.safeParse({ entity: "portco", urid: "pc-1", field: "focusArea", value: "AI" }).success).toBe(true);
  });
  it("blocks changed classifications rather than overwriting another person's edit", () => {
    expect(() => resolveDomainEdit([{ ...record, current: "Logistics" }], request)).toThrow("changed since review");
  });
  it("requires a unique stable identity", () => {
    expect(() => resolveDomainEdit([record, record], request)).toThrow("ambiguous");
    expect(() => resolveDomainEdit([], request)).toThrow("missing");
  });
  it("makes a previously applied edit a no-op", () => {
    expect(resolveDomainEdit([{ ...record, current: "Security" }], request).unchanged).toBe(true);
  });
  it("resolves only the reviewed cell", () => {
    expect(resolveDomainEdit([record], request)).toEqual({ record, unchanged: false });
  });
});