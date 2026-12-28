/**
 * Single source of truth for the superwagui version and its versioning scheme.
 *
 * Every tool and module reads the version from here so the CLI, the MCP
 * server, and the package manifests can never drift apart (the WS7 lesson:
 * a hardcoded "0.1.0" in the MCP server survived a version unification).
 *
 * Versioning policy (project decision):
 *   - major ∈ {1, 2, 3, 5, 6, 7, 8, 9, 10}   (4 is reserved / skipped)
 *   - minor ∈ {1, 2, 6, 8}
 * The "next" version advances the minor within the allowed set; when the
 * minor set is exhausted it carries to the next allowed major and resets the
 * minor to the first allowed value (e.g. 1.8 → 2.1, 3.8 → 5.1).
 */

/** Current superwagui version, as "major.minor". */
export const SUPERWAGUI_VERSION = '1.6';

/** Allowed major versions. 4 is intentionally skipped. */
export const ALLOWED_MAJOR: readonly number[] = [1, 2, 3, 5, 6, 7, 8, 9, 10];

/** Allowed minor versions. */
export const ALLOWED_MINOR: readonly number[] = [1, 2, 6, 8];

/** A parsed "major.minor" version. */
export interface Version {
  major: number;
  minor: number;
}

/** Parse a "major.minor" string into a {@link Version}, or `null` if malformed. */
export function parseVersion(input: string): Version | null {
  const match = /^(\d+)\.(\d+)$/.exec(input.trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]) };
}

/** True when both the major and the minor are inside the allowed sets. */
export function isValidVersion(major: number, minor: number): boolean {
  return ALLOWED_MAJOR.includes(major) && ALLOWED_MINOR.includes(minor);
}

/**
 * Validate a "major.minor" version string against the scheme.
 * Returns the parsed version, or throws with a message naming the violated set.
 */
export function validateVersion(version: string): Version {
  const parsed = parseVersion(version);
  if (!parsed) {
    throw new Error(`invalid version "${version}" — expected "major.minor"`);
  }
  if (!isValidVersion(parsed.major, parsed.minor)) {
    throw new Error(
      `version "${version}" violates the scheme: ` +
        `major must be one of [${ALLOWED_MAJOR.join(', ')}], ` +
        `minor must be one of [${ALLOWED_MINOR.join(', ')}]`,
    );
  }
  return parsed;
}

/**
 * The next version after `current` under the allowed scheme.
 *
 * Advances the minor to the next allowed value within the same major. When the
 * minor set is exhausted, carries to the next allowed major (skipping 4) and
 * resets the minor to the first allowed value.
 *
 * @example nextVersion('1.2') === '1.6'; nextVersion('1.8') === '2.1'
 */
export function nextVersion(current: string): string {
  const v = validateVersion(current);
  const minorIndex = ALLOWED_MINOR.indexOf(v.minor);
  const majorIndex = ALLOWED_MAJOR.indexOf(v.major);

  // Advance the minor within the same major, while a next minor exists.
  if (minorIndex >= 0 && minorIndex + 1 < ALLOWED_MINOR.length) {
    return `${v.major}.${ALLOWED_MINOR[minorIndex + 1]}`;
  }
  // Minor exhausted: carry to the next allowed major, reset minor to the first.
  if (majorIndex >= 0 && majorIndex + 1 < ALLOWED_MAJOR.length) {
    return `${ALLOWED_MAJOR[majorIndex + 1]}.${ALLOWED_MINOR[0]}`;
  }
  throw new Error(`version "${current}" is already the highest allowed version`);
}

/** Render a "major.minor" version as the semver string used in package.json. */
export function toSemver(version: string): string {
  validateVersion(version);
  return `${version}.0`;
}