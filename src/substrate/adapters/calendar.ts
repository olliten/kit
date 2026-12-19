export interface Calendar {
  now(): number;
}

export const calendar: Calendar = { now: () => Date.now() };
