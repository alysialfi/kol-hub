import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getApp } from "@/server/runtime";
import { AppHeader } from "../app-header";
import { PasswordForm } from "./password-form";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = getApp().userForCookie((await cookies()).toString());
  if (!user) redirect("/login");

  return (
    <>
      <AppHeader user={user} current="/account" />
      <main className="page">
        <h1>Your account</h1>
        <p className="subtitle">Signed in as {user.email}.</p>
        <section className="panel">
          <h2>Change password</h2>
          <div className="card-narrow">
            <PasswordForm />
          </div>
        </section>
      </main>
    </>
  );
}
