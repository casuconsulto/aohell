// artifact store: sqlite canon. bun port of store.py (slice 5):
// same schema, same db file — canon minted by python serves from
// bun and vice versa. artifacts keyed fork + era + normalized
// path/query; bytes as served and cleaned-as-context both stored.
// bun:sqlite is synchronous, so no lock: one worker, one loop.
import { Database } from 'bun:sqlite';
import { createHash, randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
create table if not exists forks (
  id text primary key,
  seed_url text,
  seed_host text,
  seed_title text,
  seed_excerpt text,
  keyword text,
  baud integer not null default 56000,
  created real not null
);
create table if not exists artifacts (
  key text primary key,
  fork text not null,
  era text not null,
  path text not null,
  query text not null default '',
  content_type text not null,
  status integer not null default 200,
  body blob not null,
  cleaned text not null default '',
  title text not null default '',
  parent_key text,
  anchor text not null default '',
  depth integer not null default 0,
  leak_from text,
  model text not null default '',
  prompt_hash text not null default '',
  repairs integer not null default 0,
  era_spec_version integer not null default 1,
  views integer not null default 0,
  created real not null
);
create index if not exists artifacts_fork on artifacts(fork, era);
create table if not exists submissions (
  id integer primary key autoincrement,
  fork text not null, era text not null, path text not null,
  fields text not null, created real not null
);
create table if not exists wallet (
  fork text primary key, balance integer not null default 0
);
create table if not exists unlocks (
  fork text not null, era text not null, created real not null,
  primary key (fork, era)
);
`;

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export class Store {
  constructor(dbPath) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.exec('pragma journal_mode=wal');
    this.db.exec('pragma synchronous=normal');
    this.db.exec(SCHEMA);
  }

  createFork(seedUrl, seedHost, seedTitle, seedExcerpt, keyword = null) {
    let fork = '';
    for (let i = 0; i < 10; i++) fork += ALPHABET[randomInt(ALPHABET.length)];
    this.db.query('insert into forks values (?,?,?,?,?,?,56000,?)')
      .run(fork, seedUrl, seedHost, seedTitle, seedExcerpt, keyword,
        Date.now() / 1000);
    return fork;
  }

  getFork(fork) {
    return this.db.query('select * from forks where id=?').get(fork) || null;
  }

  setBaud(fork, baud) {
    this.db.query('update forks set baud=? where id=?').run(baud, fork);
  }

  getArtifact(key, countView = false) {
    const row = this.db.query('select * from artifacts where key=?').get(key);
    if (!row) return null;
    if (countView)
      this.db.query('update artifacts set views=views+1 where key=?').run(key);
    return {
      key: row.key, fork: row.fork, era: row.era, path: row.path,
      query: row.query, content_type: row.content_type,
      status: row.status,
      body: Buffer.isBuffer(row.body) ? row.body : Buffer.from(row.body),
      cleaned: row.cleaned, title: row.title,
      parent_key: row.parent_key, anchor: row.anchor,
      depth: row.depth, leak_from: row.leak_from, model: row.model,
      views: row.views,
    };
  }

  // canonize. first writer wins; canon is never overwritten.
  putArtifact(art, promptHash = '', repairs = 0, eraSpecVersion = 1) {
    this.db.query(
      'insert or ignore into artifacts (key,fork,era,path,query,'
      + 'content_type,status,body,cleaned,title,parent_key,anchor,'
      + 'depth,leak_from,model,prompt_hash,repairs,'
      + 'era_spec_version,views,created) values '
      + '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(art.key, art.fork, art.era, art.path, art.query,
        art.content_type, art.status, art.body, art.cleaned,
        art.title, art.parent_key, art.anchor, art.depth,
        art.leak_from, art.model, promptHash, repairs,
        eraSpecVersion, 0, Date.now() / 1000);
  }

  ancestors(key, limit = 8) {
    const chain = [];
    const seen = new Set();
    while (key && !seen.has(key) && chain.length < limit) {
      seen.add(key);
      const art = this.getArtifact(key);
      if (!art) break;
      chain.push(art);
      key = art.parent_key;
    }
    return chain;
  }

  forkArtifactCount(fork) {
    const row = this.db.query(
      'select count(*) c from artifacts where fork=?').get(fork);
    return Number(row.c);
  }

  addSubmission(fork, era, path_, fieldsJson) {
    this.db.query(
      'insert into submissions (fork,era,path,fields,created) '
      + 'values (?,?,?,?,?)')
      .run(fork, era, path_, fieldsJson, Date.now() / 1000);
  }

  recentSubmissions(fork, path_, limit = 10) {
    return this.db.query(
      'select fields from submissions where fork=? and path=? '
      + 'order by id desc limit ?').all(fork, path_, limit)
      .map((r) => r.fields);
  }
}

export function promptHash(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}
