import { describe, expect, it } from "vitest";
import {
  addDaysIso,
  dateIsoFromOffset,
  dayOffsetFromDateIso,
  isValidDateIso,
  italianDateLabel,
  todayIsoRome
} from "./date";

describe("date Europe/Rome", () => {
  it("usa la data di Roma anche quando UTC è ancora il giorno prima", () => {
    expect(todayIsoRome(new Date("2026-12-30T23:30:00.000Z"))).toBe("2026-12-31");
  });

  it("calcola offset e date relative senza dipendere dal mese demo", () => {
    const now = new Date("2026-12-31T10:00:00.000Z");
    expect(dateIsoFromOffset(0, now)).toBe("2026-12-31");
    expect(dateIsoFromOffset(1, now)).toBe("2027-01-01");
    expect(dayOffsetFromDateIso("2027-01-02", now)).toBe(2);
    expect(addDaysIso("2026-12-31", -1)).toBe("2026-12-30");
  });

  it("valida e formatta la data scelta", () => {
    expect(isValidDateIso("2026-12-31")).toBe(true);
    expect(isValidDateIso("2026-02-31")).toBe(false);
    expect(italianDateLabel("2026-12-31")).toMatch(/31 dic 2026/);
  });
});
