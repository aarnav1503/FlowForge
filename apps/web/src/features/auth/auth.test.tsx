import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders } from "@/app/providers/app-providers";
import { AppRoutes } from "@/app/router";
import { ExecutionRealtimeClient, type SocketLike } from "@/features/executions/execution-socket";
import { clearOverviewCache } from "@/features/overview";
import { apiGet, markSessionChanged } from "@/lib/api-client";
import { onSessionEnd } from "@/lib/session-events";

const profile = {
  user: {
    id: "22222222-2222-4222-8222-222222222222",
    email: "ada@flowforge.test",
    displayName: "Ada Lovelace",
    createdAt: "2026-01-01T00:00:00.000Z",
    lastLoginAt: null,
  },
  workspaces: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Ada Lovelace's Workspace",
      slug: "ada",
      isPersonal: true,
      role: "OWNER",
    },
  ],
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const failure = (status: number, code: string) => json(status, { error: { code, message: code } });

/** Stands in for the API's cookie session: `access` and `refresh` say which cookies are valid. */
function fakeApi(initial: { access?: boolean; refresh?: boolean } = {}) {
  const cookies = { access: false, refresh: false, ...initial };
  const calls: { method: string; path: string; init: RequestInit }[] = [];
  const overrides = new Map<string, () => Response | Promise<Response>>();
  const session = () => {
    cookies.access = cookies.refresh = true;
    return json(200, { ...profile, accessToken: "secret-access-token", expiresIn: 900 });
  };

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    const method = init.method ?? "GET";
    calls.push({ method, path, init });
    const override = overrides.get(`${method} ${path}`);
    if (override) return override();
    if (path === "/auth/login" || path === "/auth/register") return session();
    if (path === "/auth/refresh") {
      return cookies.refresh ? session() : failure(401, "UNAUTHENTICATED");
    }
    if (path === "/auth/logout") {
      cookies.access = cookies.refresh = false;
      return new Response(null, { status: 204 });
    }
    if (!cookies.access) return failure(401, "TOKEN_EXPIRED");
    if (path === "/auth/me") return json(200, profile);
    return failure(403, "FORBIDDEN");
  });
  vi.stubGlobal("fetch", fetchMock);

  const count = (path: string) => calls.filter((call) => call.path === path).length;
  return { cookies, calls, overrides, count };
}

function renderApp(path = "/") {
  return render(
    <AppProviders>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  );
}

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** Minimal Web Locks: exclusive, first come first served, shared like between tabs. */
function installLocks() {
  let queue: Promise<unknown> = Promise.resolve();
  const request = vi.fn((_name: string, task: () => Promise<unknown>) => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  });
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  return request;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  clearOverviewCache();
  // Wide enough for the sidebar to start expanded.
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "locks");
});

describe("session restoration and route protection", () => {
  it("restores an authenticated session and sends cookies", async () => {
    const api = fakeApi({ access: true, refresh: true });
    renderApp("/");

    expect(await heading("Overview")).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace's Workspace")).toBeInTheDocument();
    expect(api.count("/auth/refresh")).toBe(0);
    expect(api.calls.every((call) => call.init.credentials === "include")).toBe(true);
  });

  it("refreshes an expired access token once and restores the session", async () => {
    const api = fakeApi({ access: false, refresh: true });
    renderApp("/");

    expect(await heading("Overview")).toBeInTheDocument();
    expect(api.count("/auth/refresh")).toBe(1);
    expect(api.count("/auth/me")).toBe(2);
  });

  it.each(["/", "/workflows", "/executions", "/settings"])(
    "sends a signed-out visitor from %s to the login page",
    async (path) => {
      const api = fakeApi();
      renderApp(path);

      expect(await heading("Sign in")).toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Main navigation" })).not.toBeInTheDocument();
      expect(api.count("/auth/refresh")).toBe(1);
    },
  );

  it("keeps the registration page accessible when signed out", async () => {
    fakeApi();
    renderApp("/register");
    expect(await heading("Create account")).toBeInTheDocument();
  });

  it("offers a retry, not the login page, when the session cannot be checked", async () => {
    const api = fakeApi({ access: false, refresh: true });
    api.overrides.set("POST /auth/refresh", () => failure(429, "RATE_LIMITED"));
    renderApp("/");

    expect(await screen.findByText("Could not check your session")).toBeInTheDocument();
    api.overrides.clear();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await heading("Overview")).toBeInTheDocument();
  });
});

describe("login and registration", () => {
  it("signs in with the login DTO, returns to the requested page and stores no token", async () => {
    const api = fakeApi();
    renderApp("/workflows");
    await heading("Sign in");

    fill("Email", "  ada@flowforge.test ");
    fill("Password", "correct-horse");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await heading("Workflows")).toBeInTheDocument();
    const login = api.calls.find((call) => call.path === "/auth/login")!;
    expect(JSON.parse(String(login.init.body))).toEqual({
      email: "ada@flowforge.test",
      password: "correct-horse",
    });
    const stored = JSON.stringify([{ ...window.localStorage }, { ...window.sessionStorage }]);
    expect(stored).not.toContain("secret-access-token");
  });

  it("registers with the register DTO and opens the app", async () => {
    const api = fakeApi();
    renderApp("/register");
    await heading("Create account");

    fill("Name", "Ada Lovelace");
    fill("Email", "ada@flowforge.test");
    fill("Password", "correct-horse");
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(await heading("Overview")).toBeInTheDocument();
    const call = api.calls.find((item) => item.path === "/auth/register")!;
    expect(JSON.parse(String(call.init.body))).toEqual({
      displayName: "Ada Lovelace",
      email: "ada@flowforge.test",
      password: "correct-horse",
    });
  });

  it("validates before sending anything", async () => {
    const api = fakeApi();
    renderApp("/register");
    await heading("Create account");

    fill("Email", "not-an-email");
    fill("Password", "short");
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(screen.getByText("Enter your name.")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Password must be at least 8 characters.")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(api.count("/auth/register")).toBe(0);
  });

  it.each([
    [401, "INVALID_CREDENTIALS", "Invalid email or password."],
    [429, "RATE_LIMITED", "Too many attempts. Wait a few minutes and try again."],
  ])("shows a safe message for %s without trying to refresh", async (status, code, message) => {
    const api = fakeApi();
    api.overrides.set("POST /auth/login", () => failure(status, code));
    renderApp("/login");
    await heading("Sign in");
    const refreshes = api.count("/auth/refresh");

    fill("Email", "ada@flowforge.test");
    fill("Password", "wrong-password");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(api.count("/auth/refresh")).toBe(refreshes);
  });
});

describe("refresh and retry", () => {
  it("shares one refresh between concurrent requests and retries each", async () => {
    const api = fakeApi({ access: false, refresh: true });
    api.overrides.set("GET /items", () =>
      api.cookies.access ? json(200, { ok: true }) : failure(401, "TOKEN_EXPIRED"),
    );

    const results = await Promise.all([apiGet("/items"), apiGet("/items"), apiGet("/items")]);

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(api.count("/auth/refresh")).toBe(1);
    expect(api.count("/items")).toBe(6);
  });

  it("does not refresh again when another tab renewed the session while it waited", async () => {
    const locks = installLocks();
    const api = fakeApi({ access: false, refresh: true });
    api.overrides.set("GET /items", () =>
      api.cookies.access ? json(200, { ok: true }) : failure(401, "TOKEN_EXPIRED"),
    );
    // The other tab holds the lock, renews the cookies, then releases it.
    let release!: () => void;
    void navigator.locks.request("flowforge-auth", () => new Promise<void>((r) => (release = r)));

    const pending = apiGet("/items");
    await waitFor(() => expect(locks).toHaveBeenCalledTimes(2));
    api.cookies.access = true;
    markSessionChanged();
    release();

    await expect(pending).resolves.toEqual({ ok: true });
    expect(api.count("/auth/refresh")).toBe(0);
  });

  it("refreshes only once across two tabs", async () => {
    installLocks();
    const api = fakeApi({ access: false, refresh: true });
    api.overrides.set("GET /items", () =>
      api.cookies.access ? json(200, { ok: true }) : failure(401, "TOKEN_EXPIRED"),
    );
    vi.resetModules();
    const secondTab = await import("@/lib/api-client");

    await Promise.all([apiGet("/items"), secondTab.apiGet("/items")]);

    expect(api.count("/auth/refresh")).toBe(1);
  });

  it("shows the login page when a later refresh fails", async () => {
    const api = fakeApi({ access: true, refresh: true });
    renderApp("/");
    await heading("Overview");

    api.cookies.access = api.cookies.refresh = false;
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("link", { name: "Workflows" }));

    expect(await heading("Sign in")).toBeInTheDocument();
  });
});

describe("logout", () => {
  async function signOut() {
    fireEvent.click(screen.getByRole("button", { name: /Account/i }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  }

  it("calls the API, releases cached data and connections, and returns to login", async () => {
    const api = fakeApi({ access: true, refresh: true });
    const released = vi.fn();
    const unsubscribe = onSessionEnd(released);
    renderApp("/");
    await heading("Overview");

    await signOut();

    expect(await heading("Sign in")).toBeInTheDocument();
    expect(api.count("/auth/logout")).toBe(1);
    expect(released).toHaveBeenCalled();
    unsubscribe();
  });

  it("stays signed in when the logout request fails", async () => {
    const api = fakeApi({ access: true, refresh: true });
    api.overrides.set("POST /auth/logout", () => failure(500, "INTERNAL_SERVER_ERROR"));
    renderApp("/");
    await heading("Overview");

    await signOut();

    // Scoped to the dialog: the page behind it can show alerts of its own.
    const dialog = screen.getByRole("dialog", { name: "Account" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("you are still signed in");
  });

  it("signs out when another tab signs out", async () => {
    fakeApi({ access: true, refresh: true });
    renderApp("/");
    await heading("Overview");

    window.dispatchEvent(
      new StorageEvent("storage", { key: "flowforge:auth:event", newValue: "signed-out:1" }),
    );

    expect(await heading("Sign in")).toBeInTheDocument();
  });
});

describe("realtime connection", () => {
  function fakeSocket() {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const socket = {
      connected: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      on: (event: string, listener: (...args: unknown[]) => void) => listeners.set(event, listener),
      off: vi.fn(),
      emit: vi.fn(),
      io: { on: vi.fn(), off: vi.fn() },
    } satisfies SocketLike;
    const reject = () => listeners.get("connect_error")?.(new Error("UNAUTHORIZED"));
    return { socket, reject };
  }

  it("renews the session and reconnects once when the handshake is rejected", async () => {
    const { socket, reject } = fakeSocket();
    const refresh = vi.fn(async () => true);
    const client = new ExecutionRealtimeClient(() => socket, refresh);
    client.subscribeExecution("execution-1", 0, { onEvent: vi.fn() });

    reject();
    await waitFor(() => expect(socket.connect).toHaveBeenCalledTimes(2));
    reject();

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(socket.connect).toHaveBeenCalledTimes(2);
    expect(client.getState()).toBe("unavailable");
  });

  it("stops when the session cannot be renewed", async () => {
    const { socket, reject } = fakeSocket();
    const client = new ExecutionRealtimeClient(
      () => socket,
      async () => false,
    );
    client.subscribeExecution("execution-1", 0, { onEvent: vi.fn() });

    reject();

    await waitFor(() => expect(client.getState()).toBe("unavailable"));
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });
});
