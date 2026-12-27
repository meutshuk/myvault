import { createContext, useContext } from "react";

import { joinNames } from "./format";
import type { SecurityCheck, SecurityProblem } from "./ipc";

export type ProblemKind = SecurityProblem["kind"];

/** An item's name by its id, or undefined when it is not in the list. */
export type NameOf = (id: string) => string | undefined;

/** What the password check found, and what can be done about it. */
export type Security = {
  /** Null until the first check is done. */
  check: SecurityCheck | null;
  /** Why the check itself did not work. */
  error: string | null;
  /** What the leak service is up to; it never is while the leak check is off. */
  leaks: "idle" | "checking" | "failed";
  nameOf: NameOf;
  turnOnLeaks: () => void;
  turnOffLeaks: () => void;
  checkLeaksAgain: () => void;
  ignore: (id: string, name: string, kind: ProblemKind) => void;
  showIgnored: () => void;
};

const nothing = () => {};

/** Provided by the shell. Without one, no login has a problem. */
export const SecurityContext = createContext<Security>({
  check: null,
  error: null,
  leaks: "idle",
  nameOf: () => undefined,
  turnOnLeaks: nothing,
  turnOffLeaks: nothing,
  checkLeaksAgain: nothing,
  ignore: nothing,
  showIgnored: nothing,
});

export function useSecurity(): Security {
  return useContext(SecurityContext);
}

/** The groups of the Security screen, most serious first. */
export const PROBLEM_GROUPS: readonly { kind: ProblemKind; title: string; help: string }[] = [
  { kind: "leaked", title: "Leaked", help: "Found in a public data leak. Change these first." },
  { kind: "reused", title: "Reused", help: "One leak would open every site that shares the password." },
  { kind: "weak", title: "Weak", help: "Short or easy to guess." },
  {
    kind: "http",
    title: "Unprotected websites",
    help: "Saved with http://, so what you type can be read on the way.",
  },
  { kind: "code", title: "Could use a one-time code", help: "These sites support codes, and none is saved here." },
];

/** The problems that a new password solves. */
export function isPasswordProblem(kind: ProblemKind): boolean {
  return kind === "leaked" || kind === "reused" || kind === "weak";
}

/** Names two logins at most: a password used everywhere would fill the screen. */
function sharedWith(ids: string[], nameOf: NameOf): string {
  const names = ids.map(nameOf).filter((name) => name !== undefined);
  const others = ids.length - 2;
  if (names.length === 0) return "Used for another login too";
  if (others <= 0) return `Same password as ${joinNames(names)}`;
  return `Same password as ${names.slice(0, 2).join(", ")} and ${others} more`;
}

/** What is wrong, in a few words, for a list. */
export function problemReason(problem: SecurityProblem, nameOf: NameOf): string {
  switch (problem.kind) {
    case "leaked":
      return "Found in a known leak";
    case "reused":
      return sharedWith(problem.same_as, nameOf);
    case "weak":
      if (problem.why === "short") {
        return `Only ${problem.length} ${problem.length === 1 ? "character" : "characters"}`;
      }
      return problem.why === "common" ? "A common password" : "Easy to guess";
    case "http":
      return problem.urls.join(", ");
    case "code":
      return "No one-time code saved";
  }
}

/** The sentence above an open login. */
export function problemAlert(problem: SecurityProblem, nameOf: NameOf, websites: number): string {
  const reason = problemReason(problem, nameOf);
  switch (problem.kind) {
    case "leaked":
      return "This password was found in a known leak.";
    case "weak":
      return `This password is weak. ${reason}.`;
    case "http":
      return `${websites > 1 ? "A" : "This"} website is saved with http://, which isn’t protected.`;
    default:
      return `${reason}.`;
  }
}

const SUMMARY: Partial<Record<ProblemKind, string>> = {
  leaked: "leaked",
  reused: "reused",
  weak: "weak",
  http: "on an unprotected website",
};

/** How many logins are at risk, and "2 reused, 2 weak". A missing one-time code is advice, not a risk. */
export function summarize(check: SecurityCheck): { atRisk: number; text: string } {
  const problems = Object.values(check.problems);
  const counts = PROBLEM_GROUPS.flatMap(({ kind }) => {
    const count = problems.filter((list) => list.some((problem) => problem.kind === kind)).length;
    return SUMMARY[kind] && count > 0 ? [`${count} ${SUMMARY[kind]}`] : [];
  });
  return {
    atRisk: problems.filter((list) => list.some((problem) => problem.kind !== "code")).length,
    text: counts.join(", "),
  };
}

/** "7 logins checked on this device" */
export function checkedLabel(count: number): string {
  if (count === 0) return "No logins to check yet";
  return `${count === 1 ? "1 login" : `${count} logins`} checked on this device`;
}
