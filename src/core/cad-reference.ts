// Reference lists shared by the Worker and the browser. Kept free of runtime
// dependencies so the client bundle does not pull in the validation library.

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

export function incidentLabel(code: string): string {
  return INCIDENT_TYPES.find((t) => t.code === code)?.label ?? code;
}

export function hazardLabel(code: string): string {
  return HAZARDS.find((h) => h.code === code)?.label ?? code;
}
