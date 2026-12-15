import { z } from "zod";
import { HAZARD_CODES, INCIDENT_CODES } from "./cad-reference";

export * from "./cad-reference";

export const CadEntrySchema = z.object({
  location: z.string().max(200).default(""),
  locationNotes: z.string().max(300).default(""),
  incidentType: z.union([z.enum(INCIDENT_CODES), z.literal("")]).default(""),
  priority: z.union([z.literal(1), z.literal(2), z.literal(3), z.null()]).default(null),
  callbackNumber: z.string().max(40).default(""),
  callerName: z.string().max(100).default(""),
  patientCount: z.number().int().min(0).max(99).nullable().default(null),
  hazards: z.array(z.enum(HAZARD_CODES)).max(HAZARD_CODES.length).default([]),
  narrative: z.string().max(4000).default(""),
});

export type CadEntry = z.infer<typeof CadEntrySchema>;

export function emptyCad(): CadEntry {
  return CadEntrySchema.parse({});
}

/** Digits only, with a leading US country code dropped. */
export function normalizePhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}
