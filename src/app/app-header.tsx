import type { User } from "@/server/auth";
import { Brand } from "./brand";
import { SignOutButton } from "./sign-out-button";

// Only pages that exist are listed; add the rest of the mockup's nav as their tickets land.
const NAV = [{ href: "/", label: "Home" }];

export function AppHeader({ user, current }: { user: User; current: string }) {
  return (
    <header className="app-header">
      <Brand />
      <nav className="nav" aria-label="Main">
        {NAV.map((item) => (
          <a key={item.href} href={item.href} aria-current={item.href === current ? "page" : undefined}>
            {item.label}
          </a>
        ))}
      </nav>
      <div className="user">
        <span className="avatar" aria-hidden="true">
          {user.email.slice(0, 2)}
        </span>
        <div className="user-text">
          <div className="user-email">{user.email}</div>
          <div className="user-role">{user.role === "admin" ? "Admin" : "Member"}</div>
        </div>
        <SignOutButton />
      </div>
    </header>
  );
}
