// What changed in each version, for the user. Shown once in the app after an update.
// Add an entry for every release (newest first); scripts/release.mjs refuses a version without one.

export interface ChangelogEntry {
  version: string;
  /** YYYY-MM-DD */
  date: string;
  /** Short, plain sentences in Georgian, as the user would read them. */
  items: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.3.4',
    date: '2026-12-10',
    items: ['განახლების შემდეგ Billio ერთხელ გაჩვენებს, რა შეიცვალა ახალ ვერსიაში.'],
  },
  {
    version: '1.3.3',
    date: '2026-12-10',
    items: ['პროგრამის ზედა ზოლზე წერია, რომელი ვერსია გაქვს, მაგ. „Billio 1.3.3“.'],
  },
  {
    version: '1.3.2',
    date: '2026-12-10',
    items: ['პარამეტრებში, RS ბარათში, არის ბმული RS-ის პორტალზე, სადაც ზედნადების სერვისის მომხმარებელი იქმნება.'],
  },
  {
    version: '1.3.1',
    date: '2026-12-10',
    items: ['პარამეტრებში RS ბარათი ახლა პირდაპირ კომპანიის რეკვიზიტების შემდეგაა.'],
  },
  {
    version: '1.3.0',
    date: '2026-12-10',
    items: [
      'RS.ge: გაგზავნილი ინვოისიდან შეგიძლია გამოწერო ზედნადები და საგადასახადო დოკუმენტი. ჩასართავად შეავსე RS ბარათი პარამეტრებში.',
      'მენიუში გვერდი „RS“: გაცემული და მიღებული ზედნადებები და საგადასახადო დოკუმენტები, მიღებული ზედნადების დადასტურება.',
      'პროდუქტს შეგიძლია მიუთითო RS-ის ერთეული.',
    ],
  },
];

/** -1, 0 or 1 for two versions like "1.3.10" and "1.3.9". */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * The entries to show after starting `current`, given the last version the user saw ('' = never recorded).
 * Never recorded: a fresh install (no data) shows nothing; data from before this feature means an update,
 * so the current version's entry is shown.
 */
export function changesToShow(seen: string, current: string, hasData: boolean, log: ChangelogEntry[] = CHANGELOG): ChangelogEntry[] {
  if (seen === '') return hasData ? log.filter((entry) => entry.version === current) : [];
  return log.filter((entry) => compareVersions(entry.version, seen) > 0 && compareVersions(entry.version, current) <= 0);
}
