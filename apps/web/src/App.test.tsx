import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

describe("App Phase 1 shell", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders FlowForge header and fetches health endpoints", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/health/live")) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: "ready",
              checks: { database: { status: "up" }, redis: { status: "up" } },
            }),
            { status: 200 },
          ),
        );
      }),
    );

    render(<App />);
    expect(screen.getByRole("heading", { name: "FlowForge" })).toBeInTheDocument();
    expect(await screen.findAllByText("up")).toHaveLength(2);
  });
});
