import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInProviders } from "@/test/signed-in-providers";
import { AppRoutes } from "./app/router";
import { clearOverviewCache } from "./features/overview";

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

function renderWithRouter(initialEntry = "/") {
  return render(
    <SignedInProviders>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AppRoutes />
      </MemoryRouter>
    </SignedInProviders>,
  );
}

describe("FlowForge Phase 12 application shell", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearOverviewCache();
    setViewportWidth(1440);
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ code: "UNAUTHENTICATED", message: "Authentication is required." }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setViewportWidth(1440);
  });

  it("renders branding, navigation sections, and Overview page without prototype sample data", async () => {
    const { container } = renderWithRouter("/");

    expect(screen.getByText("FlowForge")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();
    await screen.findByText("Authentication required");

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    for (const label of [
      "Overview",
      "Workflows",
      "Integrations",
      "AI Builder",
      "Executions",
      "Simulations",
      "Version History",
      "Settings",
    ]) {
      expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument();
    }

    const text = container.textContent ?? "";
    expect(text).not.toMatch(/Invoice approval/i);
    expect(text).not.toMatch(/Northwind/i);
    expect(text).not.toMatch(/Priya Sharma/i);
    expect(text).not.toMatch(/1042|1039|INV-20418/);
  });

  it("navigates across all sidebar routes and updates header and active state", async () => {
    renderWithRouter("/");
    await screen.findByText("Authentication required");

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const routes = [
      { label: "Workflows", heading: "Workflows" },
      { label: "Integrations", heading: "Integrations" },
      { label: "AI Builder", heading: "AI Workflow Builder" },
      { label: "Executions", heading: "Executions" },
      { label: "Simulations", heading: "Simulations" },
      { label: "Version History", heading: "Version History" },
      { label: "Settings", heading: "Settings" },
      { label: "Overview", heading: "Overview" },
    ];

    for (const route of routes) {
      const link = within(nav).getByRole("link", { name: route.label });
      fireEvent.click(link);
      expect(await screen.findByRole("heading", { level: 1, name: route.heading })).toBeInTheDocument();
      expect(link).toHaveAttribute("aria-current", "page");
      if (route.label === "Overview" || route.label === "Workflows") {
        await screen.findByText("Authentication required");
      }
    }
  });

  it("renders a clean not-found page for unknown routes", () => {
    renderWithRouter("/does-not-exist");
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Overview" })).toBeInTheDocument();
  });

  it("toggles sidebar collapsed and expanded state on desktop", async () => {
    renderWithRouter("/");
    await screen.findByText("Authentication required");

    const aside = screen.getByRole("complementary", { name: "Application sidebar" });
    expect(aside).toHaveAttribute("data-collapsed", "false");

    const collapseButton = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(collapseButton).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(collapseButton);

    expect(aside).toHaveAttribute("data-collapsed", "true");
    const expandButton = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expandButton).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(expandButton);
    expect(aside).toHaveAttribute("data-collapsed", "false");
  });

  it("defaults sidebar collapsed below 1180px and exposes mobile menu trigger below 768px", async () => {
    setViewportWidth(1024);
    const { unmount } = renderWithRouter("/");
    await screen.findByText("Authentication required");

    const aside = screen.getByRole("complementary", { name: "Application sidebar" });
    expect(aside).toHaveAttribute("data-collapsed", "true");
    unmount();

    setViewportWidth(390);
    renderWithRouter("/");
    await screen.findByText("Authentication required");

    expect(screen.queryByRole("complementary", { name: "Application sidebar" })).not.toBeInTheDocument();
    const menuTrigger = screen.getByRole("button", { name: "Open navigation menu" });
    fireEvent.click(menuTrigger);

    const dialog = screen.getByRole("dialog", { name: "Navigation menu" });
    expect(within(dialog).getByRole("link", { name: "Workflows" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("link", { name: "Workflows" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Workflows" })).toBeInTheDocument();
    await screen.findByText("Authentication required");
  });

  it("opens command search via Ctrl+K, filters routes, and navigates", async () => {
    renderWithRouter("/");
    await screen.findByText("Authentication required");

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const dialog = screen.getByRole("dialog", { name: "Search navigation" });
    const input = within(dialog).getByRole("textbox", { name: "Search sections" });

    fireEvent.change(input, { target: { value: "Simul" } });
    expect(within(dialog).queryByRole("button", { name: /Workflows/i })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /Simulations/i }));
    expect(screen.getByRole("heading", { level: 1, name: "Simulations" })).toBeInTheDocument();
  });

  it("shows the signed-in workspace and account in the sidebar dialogs", async () => {
    renderWithRouter("/");
    await screen.findByText("Authentication required");

    fireEvent.click(screen.getByRole("button", { name: /Workspace/i }));
    const wsDialog = screen.getByRole("dialog", { name: "Workspaces" });
    expect(within(wsDialog).getByText("Test User's Workspace")).toBeInTheDocument();
    expect(within(wsDialog).getByText("Owner")).toBeInTheDocument();
    fireEvent.click(within(wsDialog).getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByRole("button", { name: /Account/i }));
    const accountDialog = screen.getByRole("dialog", { name: "Account" });
    expect(within(accountDialog).getByText(/test\.user@flowforge\.test/)).toBeInTheDocument();
    expect(within(accountDialog).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });
});
