import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getApp } from "@/server/runtime";
import { SignOutButton } from "./sign-out-button";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const cookieHeader = (await cookies()).toString();
  const user = getApp().userForCookie(cookieHeader);
  if (!user) redirect("/login");

  return (
    <main style={{ padding: "2rem", maxWidth: 720, margin: "0 auto" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1>KOL Dashboard</h1>
        <div>
          <span>{user.email}</span> <SignOutButton />
        </div>
      </header>
    </main>
  );
}
