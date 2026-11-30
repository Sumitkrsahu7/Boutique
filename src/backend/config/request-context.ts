import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestCorrelationContext {
  correlationId: string;
  route?: string;
  method?: string;
}

const correlationStorage = new AsyncLocalStorage<RequestCorrelationContext>();

export function runWithCorrelation<T>(
  ctx: Partial<RequestCorrelationContext> | undefined,
  fn: () => Promise<T> | T,
): Promise<T> | T {
  const correlationId = ctx?.correlationId?.trim() || crypto.randomUUID();
  return correlationStorage.run(
    {
      correlationId,
      route: ctx?.route,
      method: ctx?.method,
    },
    fn,
  );
}

export function getCorrelationId(): string | undefined {
  return correlationStorage.getStore()?.correlationId;
}

export function getCorrelationContext(): RequestCorrelationContext | undefined {
  return correlationStorage.getStore();
}
