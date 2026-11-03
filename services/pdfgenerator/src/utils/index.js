// eslint-disable-next-line import/no-unresolved -- pure-ESM exports map, not understood by the import resolver
import { fileTypeFromFile } from 'file-type';
import path from 'path';
import sfn from 'sanitize-filename';

const MIME_ALIASES = {
  'image/jpg': 'image/jpeg',
  'image/jpe': 'image/jpeg'
};

// The upload middleware only checks the client-declared mimetype: verify
// the actual file content matches it, or an HTML/script file declared as
// image/png would be stored and served.
export async function matchesDeclaredMimetype(filePath, declaredMimetype) {
  const detected = await fileTypeFromFile(filePath);
  if (!detected) {
    return false;
  }
  return detected.mime === (MIME_ALIASES[declaredMimetype] || declaredMimetype);
}

export function sanitize(name = '') {
  return sfn(name, { replacement: '_' });
}

export function sanitizePath(filePath = '') {
  return filePath
    ?.split(path.sep)
    .map((element) => sfn(element, { replacement: '_' }))
    .join(path.sep);
}

// A file key belongs to the realm when its first path segment is that
// realm's upload folder (`<sanitized name>-<realm id>`). The id suffix is
// what anchors ownership: the name part can change when the organization
// is renamed.
export function isOwnedRealmKey(realm, key = '') {
  if (!key || key.includes('..') || path.isAbsolute(key)) {
    return false;
  }
  const [firstSegment] = key.split(/[\\/]/);
  return firstSegment.endsWith(`-${String(realm._id)}`);
}

// Matches the exact value, case-insensitively. The value must be escaped:
// used verbatim in a RegExp, an email like j.doe+a@x.com would otherwise
// match other addresses (`.` matches any character) or break the pattern.
export function caseInsensitiveExactMatch(value = '') {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}

const TEMPLATE_MARKER_REGEX =
  /^\{\{\s*((?:[A-Za-z0-9_]+|\[\d+\])(?:\.(?:[A-Za-z0-9_]+|\[\d+\]))*)\s*\}\}$/;
const FORBIDDEN_SEGMENTS = ['__proto__', 'constructor', 'prototype'];

// Resolves a `{{path.to.value}}` field marker against the template values.
// Markers are plain property paths (see templates/fields.json); anything
// else resolves to '' — a marker must never be executed as a template.
export function resolveTemplateMarker(marker, templateValues) {
  const match = (marker || '').match(TEMPLATE_MARKER_REGEX);
  if (!match) {
    return '';
  }
  const value = match[1].split('.').reduce((acc, segment) => {
    if (acc === null || acc === undefined) {
      return acc;
    }
    if (segment.startsWith('[')) {
      return acc[Number(segment.slice(1, -1))];
    }
    if (FORBIDDEN_SEGMENTS.includes(segment)) {
      return undefined;
    }
    return acc[segment];
  }, templateValues);
  return value === null || value === undefined ? '' : String(value);
}
