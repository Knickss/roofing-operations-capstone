import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppShell } from "./app-shell";
import { Button } from "@/components/ui/button";
import { authJson, authMutation } from "@/lib/auth/http";

const hooks = vi.hoisted(() => ({
  state: [] as unknown[], index: 0, sessionEnded: vi.fn(), replace: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState<T>(initial: T) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = initial;
    return [hooks.state[index] as T, (next: T) => { hooks.state[index] = next; }];
  },
  useRef: () => ({ current: null }),
  useEffect() {},
}));
vi.mock("@/lib/session-page-cache", () => ({ notifySessionEnded: hooks.sessionEnded }));

type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = find(child, predicate);
      if (match) return match;
    }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function text(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
}
function renderMenu() {
  hooks.index = 0;
  const shell = AppShell({ children: null, currentUser: {
    id: "employee", email: "employee@example.com", displayName: "Employee", role: "EMPLOYEE",
  } });
  const menu = find(shell, (element) => typeof element.type === "function" && element.type.name === "AccountMenu")!;
  return (menu.type as (props: typeof menu.props) => ReactNode)(menu.props);
}
function button(label: string) {
  return find(renderMenu(), (element) => element.type === Button && text(element.props.children as ReactNode) === label)!;
}
function openSignOut() {
  const trigger = find(renderMenu(), (element) => element.type === "button" && text(element.props.children as ReactNode) === "Sign out")!;
  (trigger.props.onClick as () => void)();
}
function click(label: string) { (button(label).props.onClick as () => void)(); }
function alertText() {
  return text(find(renderMenu(), (element) => element.props.role === "alert")?.props.children as ReactNode);
}

beforeEach(() => {
  hooks.state = []; hooks.index = 0;
  hooks.sessionEnded.mockReset(); hooks.replace.mockReset();
  vi.stubGlobal("window", { location: { replace: hooks.replace } });
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

it("passes the server guard when the hosted transport exposes a request stream without Content-Length", async () => {
  const revoke = vi.fn(async () => authJson({ success: true }));
  let submitted: unknown;
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Origin", "https://app.test");
    headers.set("Sec-Fetch-Site", "same-origin");
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      if (typeof init?.body === "string") controller.enqueue(new TextEncoder().encode(init.body));
      controller.close();
    } });
    const options: RequestInit & { duplex: "half" } = { method: init?.method, headers, body, duplex: "half" };
    const request = new Request(`https://app.test${url}`, options);
    expect(request.body).not.toBeNull();
    expect(request.headers.get("content-length")).toBeNull();
    return authMutation(request, async () => {
      submitted = await request.json();
      return revoke();
    });
  });
  openSignOut(); click("Sign out");
  await vi.waitFor(() => expect(hooks.replace).toHaveBeenCalledWith("/login"));
  expect(submitted).toEqual({});
  expect(revoke).toHaveBeenCalledOnce();
  expect(hooks.sessionEnded).toHaveBeenCalledOnce();
  expect(alertText()).toBe("");
});

it("cancels the confirmation without sending a logout request", () => {
  openSignOut(); click("Cancel");
  expect(fetch).not.toHaveBeenCalled();
  expect(hooks.sessionEnded).not.toHaveBeenCalled();
  expect(hooks.replace).not.toHaveBeenCalled();
});

it("retains the signed-in page and displays a server failure instead of pretending logout succeeded", async () => {
  vi.mocked(fetch).mockResolvedValue(authJson({ error: "Sign-out could not finish. Close this browser and try again." }, { status: 503 }));
  openSignOut(); click("Sign out");
  await vi.waitFor(() => expect(alertText()).toBe("Sign-out could not finish. Close this browser and try again."));
  expect(button("Sign out").props.disabled).toBe(false);
  expect(hooks.sessionEnded).not.toHaveBeenCalled();
  expect(hooks.replace).not.toHaveBeenCalled();
});

it("allows retry after a network failure without clearing authenticated page state", async () => {
  vi.mocked(fetch).mockRejectedValue(new TypeError("Failed to fetch"));
  openSignOut(); click("Sign out");
  await vi.waitFor(() => expect(alertText()).toBe("Unable to connect. Please try again."));
  expect(button("Sign out").props.disabled).toBe(false);
  expect(hooks.sessionEnded).not.toHaveBeenCalled();
  expect(hooks.replace).not.toHaveBeenCalled();
});

it("prevents duplicate requests and waits for successful revocation before clearing page state", async () => {
  let resolve!: (response: Response) => void;
  vi.mocked(fetch).mockReturnValue(new Promise<Response>((done) => { resolve = done; }));
  openSignOut(); click("Sign out");
  expect(button("Signing out…").props.disabled).toBe(true);
  click("Signing out…");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(hooks.sessionEnded).not.toHaveBeenCalled();
  expect(hooks.replace).not.toHaveBeenCalled();
  resolve(authJson({ success: true }));
  await vi.waitFor(() => expect(hooks.replace).toHaveBeenCalledWith("/login"));
  expect(hooks.sessionEnded).toHaveBeenCalledOnce();
});
