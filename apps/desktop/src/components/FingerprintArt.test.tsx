import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { FingerprintArt } from "./FingerprintArt";

const FINGERPRINT = "SHA256:eCX0JCAxMIWiWW5CTArqllfOkOEEeYtq5ZYD33uAr2g";

describe("FingerprintArt", () => {
  it("draws a labelled 17 by 9 picture", () => {
    render(<FingerprintArt fingerprint={FINGERPRINT} tone="trust" label="Trusted host key" />);
    const picture = screen.getByRole("img", { name: "Trusted host key" });
    expect(picture).toHaveClass("fp-trust");
    expect(picture.children).toHaveLength(153);
    expect(picture.querySelectorAll(".fp-end")).toHaveLength(1);
  });

  it("draws nothing for an unreadable fingerprint", () => {
    const { container } = render(<FingerprintArt fingerprint="nope" label="Key" />);
    expect(container).toBeEmptyDOMElement();
  });
});
