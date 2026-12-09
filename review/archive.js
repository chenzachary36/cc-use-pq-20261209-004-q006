import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { conflict, operationId, programs } from '../intake/contracts.js';
import { auditArchive } from './integrity.js';

export function emptyArchive() {
  return {
    schema: 1,
    seq: 0,
    nextCase: 1,
    nextHandover: 1,
    captions: Object.fromEntries(programs.map(item => [item.id, []])),
    cases: [],
    handovers: [],
    operations: {},
  };
}

export function store(path, state) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    const file = openSync(temporary, 'wx', 0o600);
    try {
      writeFileSync(file, JSON.stringify(state) + '\n');
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(temporary, path);
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch (cleanup) {
      if (cleanup.code !== 'ENOENT') error.cleanup = cleanup;
    }
    throw error;
  }
}

export class Archive {
  #data;

  constructor(path, persist = store) {
    this.path = path;
    this.persist = persist;
    try {
      this.#data = JSON.parse(readFileSync(path, 'utf8'));
      auditArchive(this.#data);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.#data = emptyArchive();
      persist(path, this.#data);
    }
  }

  query(project) {
    return structuredClone(project(this.#data));
  }

  write(actor, rawKey, operation, fields, apply) {
    const key = actor + '/' + operationId(rawKey);
    const version = JSON.stringify([operation, fields]);
    const known = this.#data.operations[key];
    if (known) {
      if (known.version !== version) throw conflict('request-reused', '操作编号已用于其他提交');
      return structuredClone({ seq: known.seq, replayed: true, ...known.result });
    }
    const next = structuredClone(this.#data);
    const result = structuredClone(apply(next, next.seq + 1));
    next.seq++;
    next.operations[key] = { version, result, seq: next.seq };
    this.persist(this.path, next);
    this.#data = next;
    return structuredClone({ seq: next.seq, replayed: false, ...result });
  }
}
