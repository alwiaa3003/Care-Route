import { formatDate, formatKm, formatMinutes, formatPeople, formatShare, lowerFirst, shortStateName } from "./format";

describe("formatMinutes", () => {
  it.each([
    [null, "unknown"],
    [0.4, "under 1 min"],
    [34.4, "34 min"],
    [59.6, "1 h"],
    [119.7, "2 h"],
    [101, "1 h 41 min"],
  ])("%s → %s", (input, expected) => {
    expect(formatMinutes(input)).toBe(expected);
  });
});

describe("formatKm", () => {
  it("uses metres under 1 km and whole kilometres from 10 km", () => {
    expect(formatKm(0.42)).toBe("420 m");
    expect(formatKm(4.25)).toBe("4.3 km");
    expect(formatKm(205.2)).toBe("205 km");
  });
});

describe("formatPeople", () => {
  it("rounds small counts and uses Indian units for large ones", () => {
    expect(formatPeople(3_996)).toBe("4,000");
    expect(formatPeople(null)).toBe("–");
    // Browsers' ICU data uses lakh and crore for en-IN; Node's may use million. Either is correct.
    expect(formatPeople(7_800_000)).toMatch(/^(78\s*lakh|7\.8 million)$/);
    expect(formatPeople(365_000_000)).toMatch(/^(36\.5\s*crore|365 million)$/);
  });
});

describe("other helpers", () => {
  it("formats shares as percentages and shows a dash for missing values", () => {
    expect(formatShare(0.4712)).toBe("47%");
    expect(formatShare(0.4712, 1)).toBe("47.1%");
    expect(formatShare(undefined)).toBe("–");
  });

  it("formats a plain date without shifting it across a timezone", () => {
    expect(formatDate("2027-01-29")).toBe("29 Jan 2027");
    expect(formatDate(null)).toBe("unknown");
  });

  it("shortens only the long state names used on chart axes", () => {
    expect(shortStateName("Dadra and Nagar Haveli and Daman and Diu")).toBe("DNH & Daman & Diu");
    expect(shortStateName("Kerala")).toBe("Kerala");
  });

  it("lower-cases the first letter of a label for use mid-sentence", () => {
    expect(lowerFirst("Maternity care")).toBe("maternity care");
  });
});
