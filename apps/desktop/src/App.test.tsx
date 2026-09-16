import { render, screen } from "@testing-library/react";
import App from "./App";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue({ name: "MyVault", version: "0.1.0" }),
}));

describe("App", () => {
  it("renders the product name", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "MyVault" })).toBeInTheDocument();
  });

  it("reports a healthy IPC bridge to the Rust core", async () => {
    render(<App />);
    expect(await screen.findByText(/IPC connected/i)).toBeInTheDocument();
  });
});
