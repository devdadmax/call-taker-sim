import { z } from "zod";

/**
 * Generic incident types. Deliberately plain-language and not drawn from any
 * proprietary dispatch protocol or agency code list.
 */
export const INCIDENT_TYPES = [
  { code: "STRUCTURE_FIRE", label: "Structure fire" },
  { code: "VEHICLE_FIRE", label: "Vehicle fire" },
  { code: "OUTDOOR_FIRE", label: "Outdoor / brush fire" },
  { code: "CARDIAC_ARREST", label: "Cardiac or respiratory arrest" },
  { code: "MEDICAL", label: "Medical - other" },
  { code: "FALL", label: "Fall" },
  { code: "TRAFFIC_INJURY", label: "Traffic collision - injuries" },
  { code: "TRAFFIC_NO_INJURY", label: "Traffic collision - no injuries" },
  { code: "DOMESTIC", label: "Domestic disturbance" },
  { code: "ASSAULT", label: "Assault" },
  { code: "BURGLARY", label: "Burglary" },
  { code: "SUSPICIOUS", label: "Suspicious person / vehicle" },
  { code: "NOISE", label: "Noise complaint" },
  { code: "WELFARE_CHECK", label: "Welfare check" },
  { code: "OTHER", label: "Other" },
] as const;

export type IncidentCode = (typeof INCIDENT_TYPES)[number]["code"];
export const INCIDENT_CODES = INCIDENT_TYPES.map((t) => t.code) as [
  IncidentCode,
  ...IncidentCode[],
];

export const HAZARDS = [
  { code: "WEAPONS", label: "Weapons involved" },
  { code: "FIRE_SMOKE", label: "Fire / smoke" },
  { code: "GAS", label: "Gas or propane" },
  { code: "TRAFFIC", label: "Traffic hazard" },
  { code: "FLUID_LEAK", label: "Fuel / fluid leak" },
  { code: "VIOLENT_PERSON", label: "Violent or agitated person" },
  { code: "CHILDREN", label: "Children on scene" },
  { code: "ANIMALS", label: "Animals on scene" },
] as const;

export type HazardCode = (typeof HAZARDS)[number]["code"];
export const HAZARD_CODES = HAZARDS.map((h) => h.code) as [HazardCode, ...HazardCode[]];

/** 1 = emergency, 2 = urgent, 3 = routine. */
export const PRIORITIES = [
  { value: 1, label: "1 - Emergency" },
  { value: 2, label: "2 - Urgent" },
  { value: 3, label: "3 - Routine" },
] as const;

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

export function incidentLabel(code: string): string {
  return INCIDENT_TYPES.find((t) => t.code === code)?.label ?? code;
}

export function hazardLabel(code: string): string {
  return HAZARDS.find((h) => h.code === code)?.label ?? code;
}

/** Digits only, with a leading US country code dropped. */
export function normalizePhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/** Lowercase words with punctuation removed, for token matching against addresses. */
export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
