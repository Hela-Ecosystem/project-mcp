import sqlite3 from 'sqlite3';
import { existsSync, mkdtempSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { SQLiteManager } from '../src/sqlite-manager';
import { MemoryManager } from '../src/memory-manager';

function createLegacyDb(path: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const db = new sqlite3.Database(path, () => {
      db.exec(
        "CREATE TABLE entities (name TEXT PRIMARY KEY, entity_type TEXT, observations TEXT, created_at TEXT, updated_at TEXT);" +
        "INSERT INTO entities VALUES ('legacy:row', 'task', '[]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');",
        error => db.close(() => (error ? reject(error) : resolvePromise())),
      );
    });
  });
}

function countEntities(path: string): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const db = new sqlite3.Database(path, () => {
      db.get('SELECT COUNT(*) AS count FROM entities', (error, row: { count: number }) => {
        db.close(() => (error ? reject(error) : resolvePromise(Number(row?.count ?? -1))));
      });
    });
  });
}

test('an absolute GUARDIAN_CENTRAL_DB is the central store, never the default path', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'guardian-override-'));
  const home = join(dir, 'home');
  mkdirSync(home);
  const dbPath = join(dir, 'nested', 'central', 'memory.db');
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.GUARDIAN_CENTRAL_DB = dbPath;
  process.env.NODE_ENV = 'test';

  const sqlite = new SQLiteManager(join(dir, 'project'));
  const memory = new MemoryManager(sqlite, join(dir, 'project'), { home });
  try {
    expect(memory.getCentralDatabaseId()).toBe(resolve(dbPath));
    await memory.createEntity('task:override', 'task', ['written']);
    await memory.syncToCentral();
    expect(existsSync(dbPath)).toBe(true);
    expect(existsSync(join(home, 'memory', 'memory.db'))).toBe(false);
    expect(existsSync(join(home, 'memory.db'))).toBe(false);
  } finally {
    await sqlite.closeAllConnections();
  }
});

test('an explicit override is not seeded from legacy ~/memory.db, while the default path still migrates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'guardian-migrate-'));
  const home = join(dir, 'home');
  mkdirSync(home);
  await createLegacyDb(join(home, 'memory.db'));
  const savedError = console.error;
  console.error = () => {};
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    process.env.GUARDIAN_CENTRAL_DB = join(dir, 'override', 'memory.db');
    process.env.NODE_ENV = 'production';
    const project = join(dir, 'project-override');
    const sqlite = new SQLiteManager(project);
    const memory = new MemoryManager(sqlite, project, { home });
    try {
      await memory.initializeMemoryDatabase();
      expect(memory.getCentralDatabaseId()).toBe(resolve(join(dir, 'override', 'memory.db')));
      expect(existsSync(join(dir, 'override', 'memory.db'))).toBe(true);
      expect(existsSync(join(home, 'memory', 'memory.db'))).toBe(false);
      expect(await countEntities(join(dir, 'override', 'memory.db'))).toBe(0);
    } finally {
      await sqlite.closeAllConnections();
    }

    delete process.env.GUARDIAN_CENTRAL_DB;
    const projectDefault = join(dir, 'project-default');
    const sqliteDefault = new SQLiteManager(projectDefault);
    const memoryDefault = new MemoryManager(sqliteDefault, projectDefault, { home });
    try {
      await memoryDefault.initializeMemoryDatabase();
      expect(memoryDefault.getCentralDatabaseId()).toBe(join(home, 'memory', 'memory.db'));
      expect(existsSync(join(home, 'memory', 'memory.db'))).toBe(true);
      expect(await countEntities(join(home, 'memory', 'memory.db'))).toBe(1);
    } finally {
      await sqliteDefault.closeAllConnections();
    }
  } finally {
    process.env.NODE_ENV = 'test';
    console.error = savedError;
  }
});
