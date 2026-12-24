import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getApp } from "@/server/runtime";
import { AppHeader } from "../app-header";
import { UsersManager } from "./users-manager";

export const dynamic = "force-dynamic";

export default async function UsersPage() {
  const user = getApp().userForCookie((await cookies()).toString());
  if (!user) redirect("/login");
  if (user.role !== "admin") notFound();

  return (
    <>
      <AppHeader user={user} current="/users" />
      <main className="page">
        <h1>Users</h1>
        <p className="subtitle">Create accounts, set roles and reset passwords.</p>
        <UsersManager currentUserId={user.id} />
      </main>
    </>
  );
}
