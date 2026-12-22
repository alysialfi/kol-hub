// Runs once when the server process starts: migrate and seed the Admin before the first request.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getApp } = await import("./server/runtime");
    getApp();
  }
}
