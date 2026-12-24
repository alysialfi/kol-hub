import type { User } from "@/server/auth";
import { Brand } from "./brand";
import { SignOutButton } from "./sign-out-button";

// Only pages that exist are listed; add the rest of the mockup's nav as their tickets land.
const NAV = [
  { href: "/", label: "Home", adminOnly: false },
  { href: "/users", label: "Users", adminOnly: true },
];

export function AppHeader({ user, current }: { user: User; current: string }) {
  return (
    <header className="app-header">
      <Brand />
      <nav className="nav" aria-label="Main">
        {NAV.filter((item) => !item.adminOnly || user.role === "admin").map((item) => (
          <a key={item.href} href={item.href} aria-current={item.href === current ? "page" : undefined}>
            {item.label}
          </a>
        ))}
      </nav>
      <div className="user">
        <a
          className="user-link"
          href="/account"
          aria-current={current === "/account" ? "page" : undefined}
          title="Your account"
        >
          <span className="avatar" aria-hidden="true">
            {user.email.slice(0, 2)}
          </span>
          <span className="user-text">
            <span className="user-email">{user.email}</span>
            <span className="user-role">{user.role === "admin" ? "Admin" : "Member"}</span>
          </span>
        </a>
        <SignOutButton />
      </div>
    </header>
  );
}
