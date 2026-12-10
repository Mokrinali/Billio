import { describe, expect, it } from 'vitest';
import { CHANGELOG, changesToShow, compareVersions, type ChangelogEntry } from './changelog.ts';

const log: ChangelogEntry[] = [
  { version: '1.4.0', date: '2026-12-20', items: ['c'] },
  { version: '1.3.10', date: '2026-12-15', items: ['b'] },
  { version: '1.3.9', date: '2026-12-12', items: ['a'] },
];
const versions = (entries: ChangelogEntry[]) => entries.map((entry) => entry.version);

describe('changelog', () => {
  it('compares versions by number, not text', () => {
    expect(compareVersions('1.3.10', '1.3.9')).toBe(1);
    expect(compareVersions('1.3.9', '1.4.0')).toBe(-1);
    expect(compareVersions('1.3', '1.3.0')).toBe(0);
  });

  it('shows everything after the last seen version, up to the running one', () => {
    expect(versions(changesToShow('1.3.9', '1.4.0', true, log))).toEqual(['1.4.0', '1.3.10']);
    expect(versions(changesToShow('1.3.9', '1.3.10', true, log))).toEqual(['1.3.10']);
    expect(changesToShow('1.4.0', '1.4.0', true, log)).toEqual([]);
  });

  it('a fresh install shows nothing; data from before the feature shows the running version', () => {
    expect(changesToShow('', '1.4.0', false, log)).toEqual([]);
    expect(versions(changesToShow('', '1.4.0', true, log))).toEqual(['1.4.0']);
  });

  it('lists the real versions newest first (release.mjs checks the released one is there)', () => {
    for (let i = 1; i < CHANGELOG.length; i++) expect(compareVersions(CHANGELOG[i - 1]!.version, CHANGELOG[i]!.version)).toBe(1);
  });
});
