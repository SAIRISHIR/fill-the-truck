// Small key-value stores with the same three async methods: get, put, keys.
// Swap in a database or a hosted key-value store by writing another class like these.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Keeps records in memory. For tests. */
export class MemoryStore {
  records = new Map();

  async get(key) {
    const text = this.records.get(key);
    return text === undefined ? null : JSON.parse(text);
  }

  async put(key, value) {
    this.records.set(key, JSON.stringify(value));
  }

  async keys() {
    return [...this.records.keys()];
  }
}

/** Keeps one JSON file per record, so a restart loses nothing. */
export class FileStore {
  constructor(folder) {
    this.folder = folder;
    mkdirSync(folder, { recursive: true });
  }

  file(key) {
    if (!/^[a-z0-9]+$/.test(key)) {
      throw new Error("Bad record key.");
    }
    return path.join(this.folder, `${key}.json`);
  }

  async get(key) {
    try {
      return JSON.parse(readFileSync(this.file(key), "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  async put(key, value) {
    // Write beside the record, then swap, so a crash never leaves half a file.
    const file = this.file(key);
    writeFileSync(`${file}.tmp`, JSON.stringify(value), { flush: true });
    renameSync(`${file}.tmp`, file);
  }

  async keys() {
    return readdirSync(this.folder).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));
  }

  /** Delete records untouched for maxAge ms that `done` says are finished. */
  async prune(maxAge, done) {
    for (const key of await this.keys()) {
      if (Date.now() - statSync(this.file(key)).mtimeMs > maxAge && done(await this.get(key))) {
        rmSync(this.file(key));
      }
    }
  }
}
