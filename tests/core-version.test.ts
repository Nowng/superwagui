import { describe, it, expect } from 'vitest';
import {
  SUPERWAGUI_VERSION,
  ALLOWED_MAJOR,
  ALLOWED_MINOR,
  parseVersion,
  isValidVersion,
  validateVersion,
  nextVersion,
  toSemver,
} from '@superwagui/core';

describe('core version — single source of truth', () => {
  it('exposes the current version as major.minor', () => {
    expect(SUPERWAGUI_VERSION).toBe('1.6');
    expect(parseVersion(SUPERWAGUI_VERSION)).toEqual({ major: 1, minor: 6 });
  });

  it('encodes the allowed version scheme (major skips 4)', () => {
    expect(ALLOWED_MAJOR).toEqual([1, 2, 3, 5, 6, 7, 8, 9, 10]);
    expect(ALLOWED_MAJOR).not.toContain(4);
    expect(ALLOWED_MINOR).toEqual([1, 2, 6, 8]);
  });
});

describe('parseVersion', () => {
  it('parses "major.minor"', () => {
    expect(parseVersion('1.6')).toEqual({ major: 1, minor: 6 });
    expect(parseVersion(' 10.8 ')).toEqual({ major: 10, minor: 8 });
  });
  it('returns null for malformed input', () => {
    expect(parseVersion('1')).toBeNull();
    expect(parseVersion('1.6.0')).toBeNull();
    expect(parseVersion('v1.6')).toBeNull();
    expect(parseVersion('')).toBeNull();
  });
});

describe('isValidVersion / validateVersion', () => {
  it('accepts versions inside the allowed sets', () => {
    expect(isValidVersion(1, 6)).toBe(true);
    expect(isValidVersion(2, 1)).toBe(true);
    expect(isValidVersion(10, 8)).toBe(true);
    expect(validateVersion('1.6')).toEqual({ major: 1, minor: 6 });
  });
  it('rejects a major outside the set (4 is skipped)', () => {
    expect(isValidVersion(4, 1)).toBe(false);
    expect(() => validateVersion('4.1')).toThrow(/major/);
  });
  it('rejects a minor outside the set', () => {
    expect(isValidVersion(1, 3)).toBe(false);
    expect(isValidVersion(1, 5)).toBe(false);
    expect(() => validateVersion('1.3')).toThrow(/minor/);
  });
  it('rejects malformed version strings', () => {
    expect(() => validateVersion('1.6.0')).toThrow(/major\.minor/);
  });
});

describe('nextVersion', () => {
  it('advances the minor within the allowed set (1.2 -> 1.6, skipping 3/4/5)', () => {
    expect(nextVersion('1.2')).toBe('1.6');
    expect(nextVersion('1.1')).toBe('1.2');
    expect(nextVersion('1.6')).toBe('1.8');
  });
  it('carries to the next major and resets minor when the minor set is exhausted (1.8 -> 2.1)', () => {
    expect(nextVersion('1.8')).toBe('2.1');
    expect(nextVersion('2.8')).toBe('3.1');
  });
  it('skips major 4 when carrying', () => {
    expect(nextVersion('3.8')).toBe('5.1');
  });
  it('throws when the current version is not in the scheme', () => {
    expect(() => nextVersion('1.3')).toThrow();
  });
});

describe('toSemver', () => {
  it('renders the package.json semver form', () => {
    expect(toSemver('1.6')).toBe('1.6.0');
    expect(toSemver(SUPERWAGUI_VERSION)).toBe('1.6.0');
  });
});