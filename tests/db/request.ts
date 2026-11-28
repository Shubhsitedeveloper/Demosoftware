/** A fake incoming request for the database tests: one cookie jar and a few headers. */
type Cookie = { name: string; value: string };

const jar = new Map<string, string>();

export function cookieJar() {
  return {
    get: (name: string): Cookie | undefined => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    getAll: (): Cookie[] => [...jar].map(([name, value]) => ({ name, value })),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  };
}

export function requestHeaders() {
  return new Headers({ "user-agent": "vitest" });
}

export function resetRequest() {
  jar.clear();
}

export const setCookie = (name: string, value: string) => void jar.set(name, value);
export const readCookie = (name: string) => jar.get(name);
