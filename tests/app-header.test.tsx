import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AppHeader } from "@/app/app-header";

// The sign-out button uses the Next router, which only exists inside a running Next app.
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace() {}, refresh() {} }) }));

const render = (role: "admin" | "member") =>
  renderToStaticMarkup(<AppHeader user={{ id: 1, email: "someone@example.com", role }} current="/" />);

describe("main navigation", () => {
  it("shows the Users page link to Admins", () => {
    expect(render("admin")).toContain('href="/users"');
  });

  it("hides the Users page link from Members", () => {
    const html = render("member");
    expect(html).not.toContain('href="/users"');
    expect(html).toContain('href="/account"');
  });
});
