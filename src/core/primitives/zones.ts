export const ZONES = ["core", "shell", "substrate"] as const;

export type Zone = (typeof ZONES)[number];
