import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getApp } from "@/server/runtime";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = getApp().userForCookie((await cookies()).toString());
  if (user) redirect("/");
  return (
    <main style={{ padding: "2rem", maxWidth: 360, margin: "10vh auto" }}>
      <h1>Sign in</h1>
      <LoginForm />
    </main>
  );
}
