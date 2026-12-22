import { getApp } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = (request: Request) => getApp().handle(request);

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
