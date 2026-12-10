// "What's new" after an update: shown once, never on a fresh install, never backwards.
import { CHANGELOG, type WhatsNewDto } from '@billio/shared';
import { describe, expect, it } from 'vitest';
import { prisma } from './db.ts';
import { useTestApi } from './test/helpers.ts';

const { call } = useTestApi();
const [newest, previous] = [CHANGELOG[0]!.version, CHANGELOG[1]!.version];
const whatsNew = async (version: string) => (await call<WhatsNewDto>('GET', `/whats-new?version=${version}`)).body;

describe("what's new", () => {
  it('a fresh install (no companies) shows nothing and remembers the version', async () => {
    expect((await whatsNew(previous)).entries).toEqual([]);
    expect((await prisma.appSettings.findUnique({ where: { id: 1 } }))?.seenVersion).toBe(previous);
  });

  it('after an update shows what is new once, until it is marked seen', async () => {
    await call('POST', '/companies', { name: 'შპს ტესტი' });
    expect((await whatsNew(newest)).entries.map((entry) => entry.version)).toEqual([newest]);
    // Still shown at the next start if the window was not closed.
    expect((await whatsNew(newest)).entries).toHaveLength(1);
    expect((await call('PUT', '/whats-new/seen', { version: newest })).status).toBe(204);
    expect((await whatsNew(newest)).entries).toEqual([]);
  });

  it('never goes back to an older version', async () => {
    expect((await call('PUT', '/whats-new/seen', { version: previous })).status).toBe(204);
    expect((await prisma.appSettings.findUnique({ where: { id: 1 } }))?.seenVersion).toBe(newest);
    expect((await whatsNew(previous)).entries).toEqual([]);
  });

  it('data from before this feature (nothing recorded) shows the running version', async () => {
    await prisma.appSettings.update({ where: { id: 1 }, data: { seenVersion: '' } });
    expect((await whatsNew(newest)).entries.map((entry) => entry.version)).toEqual([newest]);
  });

  it('checks the version', async () => {
    expect((await call('GET', '/whats-new?version=abc')).status).toBe(400);
    expect((await call('GET', '/whats-new')).status).toBe(400);
    expect((await call('PUT', '/whats-new/seen', { version: '1.3' })).status).toBe(400);
  });
});
