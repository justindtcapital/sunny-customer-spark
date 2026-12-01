import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireTeamAuth } from "./team-auth";
import type { LandscapeCategoryDraft, LandscapeStatusEntry } from "@/lib/event-landscape";

const sourceSchema = z.enum(["event", "campaign"]);

const categorySchema = z.object({
  name: z.string().min(1).max(160),
  description: z.string().max(600),
  row: z.number().int().min(1).max(10),
  column: z.number().int().min(1).max(6),
  span: z.number().int().min(1).max(6),
  companies: z.array(z.string().min(1).max(200)).max(100),
});

export const fetchEventLandscapesFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { source: "event" | "campaign"; ids: string[] }) =>
    z
      .object({
        source: sourceSchema,
        ids: z.array(z.string().max(200)).max(2000),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ landscapes: Record<string, LandscapeStatusEntry>; error?: string }> => {
    const { fetchEventLandscapes } = await import("./event-landscape.server");
    return fetchEventLandscapes(data.source, data.ids);
  });

export const getLandscapeWizardContextFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((d: { source: "event" | "campaign"; id: string; portcos: string[] }) =>
    z
      .object({
        source: sourceSchema,
        id: z.string().min(1).max(200),
        portcos: z.array(z.string().max(200)).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { getLandscapeWizardContext } = await import("./event-landscape.server");
    return getLandscapeWizardContext(data);
  });

export const draftLandscapePurposeFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator(
    (d: {
      source: "event" | "campaign";
      name: string;
      sectors: string[];
      portcos: string[];
      notes?: string;
      location?: string;
      start?: string;
      end?: string;
      campaignPurpose?: string;
      format?: string;
    }) =>
      z
        .object({
          source: sourceSchema,
          name: z.string().min(1).max(300),
          sectors: z.array(z.string().max(120)).max(40),
          portcos: z.array(z.string().max(200)).max(200),
          notes: z.string().max(4000).optional(),
          location: z.string().max(300).optional(),
          start: z.string().max(80).optional(),
          end: z.string().max(80).optional(),
          campaignPurpose: z.string().max(160).optional(),
          format: z.string().max(160).optional(),
        })
        .parse(d),
  )
  .handler(async ({ data }) => {
    const { draftLandscapePurpose } = await import("./event-landscape.server");
    return draftLandscapePurpose(data);
  });

export const suggestLandscapeCategoriesFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator(
    (d: {
      name: string;
      purpose: string;
      approach: string;
      intention: string;
      sectors: string[];
      portcos: string[];
    }) =>
      z
        .object({
          name: z.string().min(1).max(300),
          purpose: z.string().max(2000),
          approach: z.string().max(2000),
          intention: z.string().max(2000),
          sectors: z.array(z.string().max(120)).max(40),
          portcos: z.array(z.string().max(200)).max(200),
        })
        .parse(d),
  )
  .handler(async ({ data }) => {
    const { suggestLandscapeCategories } = await import("./event-landscape.server");
    return suggestLandscapeCategories(data);
  });

export const suggestLandscapePortcosFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator(
    (d: {
      source: "event" | "campaign";
      name: string;
      purpose: string;
      approach: string;
      intention: string;
      sectors: string[];
      selectedPortcos: string[];
      categories?: Array<{ name: string; description?: string }>;
      focusHint?: string;
    }) =>
      z
        .object({
          source: sourceSchema,
          name: z.string().min(1).max(300),
          purpose: z.string().max(2000),
          approach: z.string().max(2000),
          intention: z.string().max(2000),
          sectors: z.array(z.string().max(120)).max(40),
          selectedPortcos: z.array(z.string().max(200)).max(200),
          categories: z
            .array(z.object({ name: z.string().min(1).max(160), description: z.string().max(600).optional() }))
            .max(25)
            .optional(),
          focusHint: z.string().max(400).optional(),
        })
        .parse(d),
  )
  .handler(async ({ data }) => {
    const { suggestAdditionalPortcos } = await import("./event-landscape.server");
    return suggestAdditionalPortcos(data);
  });

export const createLumaEventFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator(
    (d: {
      name: string;
      start_at: string;
      end_at: string;
      timezone: string;
      locationType: "venue" | "online";
      location: string;
      description: string;
      visibility: "public" | "private";
      cover_url?: string;
    }) =>
      z
        .object({
          name: z.string().min(1).max(300),
          start_at: z.string().min(1).max(80),
          end_at: z.string().max(80),
          timezone: z.string().min(1).max(100),
          locationType: z.enum(["venue", "online"]),
          location: z.string().max(500),
          description: z.string().max(10000),
          visibility: z.enum(["public", "private"]),
          cover_url: z.string().max(1000).optional(),
        })
        .parse(d),
  )
  .handler(async ({ data }) => {
    const { createLumaEvent } = await import("./event-landscape.server");
    return createLumaEvent(data);
  });

export const createEventLandscapeFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator(
    (d: {
      source: "event" | "campaign";
      id: string;
      name: string;
      purpose: string;
      approach: string;
      intention: string;
      start?: string;
      end?: string;
      location?: string;
      luma_url?: string;
      sectors: string[];
      portcos: string[];
      categories?: LandscapeCategoryDraft[];
    }) =>
      z
        .object({
          source: sourceSchema,
          id: z.string().min(1).max(200),
          name: z.string().min(1).max(300),
          purpose: z.string().max(4000),
          approach: z.string().max(4000),
          intention: z.string().max(4000),
          start: z.string().max(80).optional(),
          end: z.string().max(80).optional(),
          location: z.string().max(500).optional(),
          luma_url: z.string().max(1000).optional(),
          sectors: z.array(z.string().max(120)).max(40),
          portcos: z.array(z.string().max(200)).max(200),
          categories: z.array(categorySchema).max(25).optional(),
        })
        .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { createOrUpdateEventLandscape } = await import("./event-landscape.server");
    const { teamMemberFor } = await import("@/lib/user-ownership");
    const by = teamMemberFor(context.teamEmail)?.displayName || context.teamEmail;
    return createOrUpdateEventLandscape(data, by);
  });