/**
 * Browser-safe security helpers for node configs and manifests.
 * Rejects prototype-pollution keys anywhere in untrusted JSON/config objects.
 */
export const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface PrototypeKeyViolation {
  path: string;
  key: string;
}

export function findPrototypePollutionKeys(
  value: unknown,
  currentPath = "",
  seen = new WeakSet<object>(),
): PrototypeKeyViolation[] {
  if (value === null || typeof value !== "object") {
    return [];
  }
  if (seen.has(value)) {
    return [];
  }
  seen.add(value);

  const violations: PrototypeKeyViolation[] = [];

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      violations.push(...findPrototypePollutionKeys(value[i], `${currentPath}[${i}]`, seen));
    }
    return violations;
  }

  for (const key of Object.getOwnPropertyNames(value)) {
    const nextPath = currentPath ? `${currentPath}.${key}` : key;
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      violations.push({ path: nextPath, key });
      continue;
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor && "value" in descriptor) {
      violations.push(...findPrototypePollutionKeys(descriptor.value, nextPath, seen));
    }
  }

  return violations;
}

export function hasForbiddenPathSegment(dotPath: string): boolean {
  return dotPath
    .split(".")
    .map((segment) => segment.trim())
    .some((segment) => FORBIDDEN_OBJECT_KEYS.has(segment));
}
