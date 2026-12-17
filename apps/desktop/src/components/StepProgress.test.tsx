import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StepProgress } from "./StepProgress";

const STEPS = [
  { key: "email", label: "Email" },
  { key: "code", label: "Code" },
  { key: "password", label: "Password" },
] as const;

describe("StepProgress", () => {
  it("fills the bars up to and including the current step", () => {
    render(<StepProgress steps={[...STEPS]} current="code" label="Account setup" />);
    const bars = within(screen.getByRole("list", { name: "Account setup" })).getAllByRole("listitem");
    expect(bars.map((bar) => bar.classList.contains("is-on"))).toEqual([true, true, false]);
  });

  it("marks only the current step as the current one", () => {
    render(<StepProgress steps={[...STEPS]} current="code" label="Account setup" />);
    const bars = screen.getAllByRole("listitem");
    expect(bars.map((bar) => bar.getAttribute("aria-current"))).toEqual([null, "step", null]);
  });

  it("tells a screen reader which steps are done", () => {
    render(<StepProgress steps={[...STEPS]} current="password" label="Account setup" />);
    expect(screen.getByText("Email, done")).toBeInTheDocument();
    expect(screen.getByText("Code, done")).toBeInTheDocument();
    expect(screen.getByText("Password")).toBeInTheDocument();
  });

  it("counts the steps for the eye, and hides that count from a screen reader", () => {
    render(<StepProgress steps={[...STEPS]} current="code" label="Account setup" />);
    expect(screen.getByText("Step 2 of 3")).toHaveAttribute("aria-hidden", "true");
  });
});
