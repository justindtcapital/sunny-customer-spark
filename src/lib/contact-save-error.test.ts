import { describe, expect, it } from "vitest";
import { contactSaveError } from "./contact-save-error";

describe("contact-save error classification", () => {
  it("preserves actionable duplicate errors for both contact destinations", () => {
    for (const destination of ["Network", "Prospecting"]) {
      for (const reason of [" with this email", " with this LinkedIn", " at this company"]) {
        const message = `Julia Beech is already in ${destination}${reason} — open that person instead.`;
        expect(contactSaveError(new Error(message))).toBe(message);
        expect(contactSaveError({ message })).toBe(message);
      }
    }
  });
  it("classifies ambiguous transport failures without suggesting a blind retry", () => {
    expect(contactSaveError(new Error("fetch failed"))).toContain("whether your change saved");
    expect(contactSaveError(new Error("TimeoutError: operation aborted"))).toContain("whether your change saved");
  });
  it("classifies quota and access failures", () => {
    expect(contactSaveError(new Error("Sheets append error [429]"))).toContain("Google Sheets is busy");
    expect(contactSaveError(new Error("Google token refresh failed [403]"))).toContain("access problem");
  });
  it("never exposes provider payloads or arbitrary thrown values", () => {
    const fallback = "Unable to save.";
    for (const error of [new Error('Sheets append error: {"private":"payload"}'), null, {}, new Error("Internal Server Error"), "unexpected detail"]) {
      expect(contactSaveError(error, fallback)).toBe(fallback);
    }
  });
});