import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getApp } from "@/server/runtime";
import { Brand } from "../brand";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = getApp().userForCookie((await cookies()).toString());
  if (user) redirect("/");
  return (
    <main className="auth">
      <div className="card">
        <Brand />
        <h1>Sign in</h1>
        <p className="subtitle">Use the account the Admin gave you.</p>
        <LoginForm />
      </div>
    </main>
  );
}
