export function storageFixture(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: n => Array.from(map.keys())[n] ?? null,
    setItem: (key, value) => { map.set(key, value); },
    getItem: key => map.get(key) ?? null,
    removeItem: key => { map.delete(key); },
    clear: () => map.clear(),
  };
}
