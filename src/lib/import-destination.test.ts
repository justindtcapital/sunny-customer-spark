import { describe, expect, it } from "vitest";
import {
  IMPORT_DESTINATIONS,
  destinationLabel,
  formatImportCompleteMessage,
  isImportDestinationSelected,
} from "./import-destination";

describe("contact import destination rules", () => {
  it("offers exactly Network and Prospecting options", () => {
    expect(IMPORT_DESTINATIONS.map((d) => d.label)).toEqual(["Network", "Prospecting"]);
    expect(IMPORT_DESTINATIONS.map((d) => d.value)).toEqual(["network", "prospecting"]);
  });

  it("requires an explicit destination selection before confirming", () => {
    expect(isImportDestinationSelected("")).toBe(false);
    expect(isImportDestinationSelected("network")).toBe(true);
    expect(isImportDestinationSelected("prospecting")).toBe(true);
    expect(destinationLabel("")).toBe("");
    expect(destinationLabel("network")).toBe("Network");
    expect(destinationLabel("prospecting")).toBe("Prospecting");
  });

  it("includes the chosen destination in completion messages", () => {
    expect(formatImportCompleteMessage("network", { added: 3, duplicates: 1, review: 0 })).toBe(
      "Imported 3 contacts to Network · 1 already in contacts",
    );
    expect(formatImportCompleteMessage("prospecting", { added: 1, duplicates: 0, review: 2 })).toBe(
      "Imported 1 contact to Prospecting · 2 need review in Admin",
    );
  });
});