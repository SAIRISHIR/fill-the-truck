/** Runs the work for one key at a time, so two requests cannot interleave on a record. */
export class KeyedLock {
  tails = new Map();

  async run(key, work) {
    const before = this.tails.get(key) ?? Promise.resolve();
    const result = before.then(work);
    const tail = result.catch(() => {});
    this.tails.set(key, tail);
    try {
      return await result;
    } finally {
      if (this.tails.get(key) === tail) {
        this.tails.delete(key);
      }
    }
  }
}
