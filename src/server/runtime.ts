import { createApp, type App } from "./app";
import { loadConfig } from "./config";
import { systemClock, type ApifyClient, type SlackSender } from "./ports";

// Real Apify and Slack adapters arrive with the tickets that use them.
const notYet = (what: string) => () => Promise.reject(new Error(`${what} is not implemented yet`));
const apify: ApifyClient = { runActor: notYet("Apify client") };
const slack: SlackSender = { send: notYet("Slack sender") };

const globalForApp = globalThis as unknown as { __kolApp?: App };

/** One app per process: opens the database, runs migrations and seeds the Admin on first use. */
export function getApp(): App {
  globalForApp.__kolApp ??= createApp({ config: loadConfig(), clock: systemClock, apify, slack });
  return globalForApp.__kolApp;
}
