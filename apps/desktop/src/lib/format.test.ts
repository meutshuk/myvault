import { describe, expect, it } from "vitest";

import {
  formatAgo,
  formatBytes,
  formatCountdown,
  formatDate,
  formatDuration,
  formatElapsed,
  formatRelative,
} from "./format";

const now = new Date("2026-12-12T12:00:00Z");

describe("formatRelative", () => {
  it("describes recent moments in words", () => {
    expect(formatRelative(new Date("2026-12-12T11:59:30Z"), now)).toBe("just now");
    expect(formatRelative(new Date("2026-12-12T11:59:00Z"), now)).toBe("1 minute ago");
    expect(formatRelative(new Date("2026-12-12T11:48:00Z"), now)).toBe("12 minutes ago");
    expect(formatRelative(new Date("2026-12-12T09:00:00Z"), now)).toBe("3 hours ago");
    expect(formatRelative(new Date("2026-12-11T10:00:00Z"), now)).toBe("yesterday");
  });

  it("falls back to a date after a week", () => {
    expect(formatRelative("2026-11-02T10:00:00Z", now)).toBe("2 Nov 2026");
  });

  it("returns unparseable strings unchanged", () => {
    expect(formatRelative("someday", now)).toBe("someday");
  });
});

describe("formatAgo", () => {
  it("uses short units for list rows", () => {
    expect(formatAgo(new Date("2026-12-12T11:59:30Z"), now)).toBe("just now");
    expect(formatAgo(new Date("2026-12-12T11:48:00Z"), now)).toBe("12m ago");
    expect(formatAgo(new Date("2026-12-12T10:00:00Z"), now)).toBe("2h ago");
    expect(formatAgo(new Date("2026-12-11T10:00:00Z"), now)).toBe("1d ago");
    expect(formatAgo(new Date("2026-12-02T12:00:00Z"), now)).toBe("1w ago");
  });

  it("falls back to a date after a month, with the year only when it differs", () => {
    expect(formatAgo("2026-10-02T10:00:00Z", now)).toBe("2 Oct");
    expect(formatAgo("2025-10-02T10:00:00Z", now)).toBe("2 Oct 2025");
  });
});

describe("formatDate", () => {
  it("uses day, short month and year", () => {
    expect(formatDate("2026-12-03T08:00:00Z")).toBe("3 Dec 2026");
  });
});

describe("formatDuration", () => {
  it("names seconds, minutes and hours", () => {
    expect(formatDuration(45)).toBe("45 seconds");
    expect(formatDuration(60)).toBe("1 minute");
    expect(formatDuration(300)).toBe("5 minutes");
    expect(formatDuration(3600)).toBe("1 hour");
  });
});

describe("formatCountdown", () => {
  it("shows minutes and two-digit seconds", () => {
    expect(formatCountdown(600)).toBe("10:00");
    expect(formatCountdown(599)).toBe("9:59");
    expect(formatCountdown(61)).toBe("1:01");
    expect(formatCountdown(5)).toBe("0:05");
    expect(formatCountdown(0)).toBe("0:00");
  });

  it("never goes below zero and drops fractions of a second", () => {
    expect(formatCountdown(-3)).toBe("0:00");
    expect(formatCountdown(59.9)).toBe("0:59");
  });
});

describe("formatElapsed", () => {
  it("abbreviates for status lines", () => {
    expect(formatElapsed(0, 12_000)).toBe("<1 min");
    expect(formatElapsed(0, 14 * 60_000)).toBe("14 min");
    expect(formatElapsed(0, 125 * 60_000)).toBe("2 h 5 min");
  });
});

describe("formatBytes", () => {
  it("uses bytes, then KB, then MB", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(850)).toBe("850 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(12 * 1024)).toBe("12 KB");
    expect(formatBytes(1_468_006)).toBe("1.4 MB");
    expect(formatBytes(10 * 1024 * 1024)).toBe("10 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3 GB");
  });

  it("shows nothing for a size that makes no sense", () => {
    expect(formatBytes(-1)).toBe("");
    expect(formatBytes(Number.NaN)).toBe("");
  });
});
