const tails = new Map<string, Promise<unknown>>();

// Runs jobs with the same key one after the other. Jobs with different keys run side by side.
export async function withLock<T>(key: string, job: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  const mine = previous.then(job, job); // run even if the previous job failed
  tails.set(key, mine);
  try {
    return await mine;
  } finally {
    if (tails.get(key) === mine) tails.delete(key); // nobody is waiting behind us
  }
}
