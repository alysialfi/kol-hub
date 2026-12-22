/** Adapters injected into the app so tests can fake them. */

export interface Clock {
  now(): Date;
}

export interface ApifyClient {
  /** Runs an actor and returns its raw items and the usage cost in USD. */
  runActor(actorId: string, input: unknown): Promise<{ items: unknown[]; costUsd: number }>;
}

export interface SlackSender {
  send(text: string): Promise<void>;
}

export const systemClock: Clock = { now: () => new Date() };
