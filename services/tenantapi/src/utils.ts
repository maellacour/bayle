// Matches the exact value, case-insensitively. The value must be escaped:
// used verbatim in a RegExp, an email like j.doe+a@x.com would otherwise
// match other addresses (`.` matches any character) or break the pattern.
export function caseInsensitiveExactMatch(value: string) {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}
