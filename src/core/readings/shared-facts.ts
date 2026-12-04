const FACT = /^(facts|project|reaches\/[0-9a-f]{64})\/([0-9a-f]{64})\.json$/;

// Whether a store entry of this kind is a fact a read computed: a file's facts, a project's own, or a test's reach.
export const factKind = (kind: string): boolean => FACT.test(`${kind}/${"0".repeat(64)}.json`);

// The kind and key in the store of a shared path, or null when the path isn't where a fact lies.
export function factPlace(path: string): { readonly kind: string; readonly key: string } | null {
  const match = FACT.exec(path);
  return match?.[1] === undefined || match[2] === undefined ? null : { kind: match[1], key: match[2] };
}

// A shared file's kind and key in the store, and whether that key is the one its states give, as a reach's is,
// rather than one of the inputs a read would compute it from; null when its path isn't a fact's or its text is not
// one JSON object, as a torn file's isn't.
export function sharedFact(path: string, text: string): { readonly kind: string; readonly key: string; readonly byStates: boolean } | null {
  const place = factPlace(path);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return place === null || typeof parsed !== "object" || parsed === null || Array.isArray(parsed)
    ? null
    : { ...place, byStates: place.kind.startsWith("reaches/") };
}
