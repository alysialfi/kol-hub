import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getApp } from "@/server/runtime";
import { AppHeader } from "./app-header";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = getApp().userForCookie((await cookies()).toString());
  if (!user) redirect("/login");

  return (
    <>
      <AppHeader user={user} current="/" />
      <main className="page" />
    </>
  );
}
