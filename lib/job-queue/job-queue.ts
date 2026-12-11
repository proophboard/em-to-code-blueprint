export interface JobQueue {
  scheduleJobRuns: (todoLists: string[]) => Promise<void>;
}
