// Runs a job again and again, waiting `ms` after each run. One failure is logged and does not stop it.
export function every(ms: number, name: string, job: () => Promise<unknown>): void {
  const run = async () => {
    try {
      await job();
    } catch (error) {
      console.error(`${name} failed:`, error instanceof Error ? error.message : error);
    }
    setTimeout(run, ms);
  };
  void run();
}
