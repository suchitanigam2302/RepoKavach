import { runJob } from '../src/jobs/runJob.js';
import { Job } from '../src/models/index.js';

/** Runs every waiting job as a worker would, only without Redis. */
export async function runJobs(toolDir = '') {
  for (const j of await Job.find({ status: 'queued' }).sort({ createdAt: 1 }).lean()) await runJob(j._id, { toolDir });
}
