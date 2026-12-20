import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ErrorText } from "./ErrorText";

describe("ErrorText", () => {
  it("is announced to screen readers as soon as it appears", () => {
    render(<ErrorText>That password is wrong.</ErrorText>);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("That password is wrong.");
    expect(alert).toHaveClass("error-text");
    expect(alert.tagName).toBe("P");
  });

  it("can sit inside a row as a span, with an id to point an input at it", () => {
    render(
      <p>
        <ErrorText as="span" id="totp-error" className="extra">
          Not a valid secret.
        </ErrorText>
      </p>,
    );
    const alert = screen.getByRole("alert");
    expect(alert.tagName).toBe("SPAN");
    expect(alert).toHaveAttribute("id", "totp-error");
    expect(alert).toHaveAttribute("class", "error-text extra");
  });
});
