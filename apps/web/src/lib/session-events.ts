/**
 * Lets modules that hold per-user data (caches, live connections) drop it when the
 * session ends, without the auth layer importing lazily loaded feature code.
 */
const handlers = new Set<() => void>();

export function onSessionEnd(handler: () => void): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

export function releaseSessionResources(): void {
  for (const handler of handlers) handler();
}
