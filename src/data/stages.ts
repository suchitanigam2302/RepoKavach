import type { StageKey } from './types';

export const stageLabels: Record<StageKey, string> = {
  validate: 'Repository',
  source: 'Source Analysis',
  secrets: 'Secrets',
  dependencies: 'Dependencies',
  container: 'Container & IaC',
  aggregate: 'Findings',
  risk: 'Risk Evaluation',
  result: 'Result',
};
