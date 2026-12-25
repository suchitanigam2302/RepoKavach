/** What an organization may use. null = no limit. The people who run the server choose the plan, see routes/platform.ts. */
export const plans = {
  free: { label: 'Free', members: 3, repositories: 5, scansPerMonth: 100 },
  team: { label: 'Team', members: 15, repositories: 50, scansPerMonth: 1500 },
  business: { label: 'Business', members: 100, repositories: 500, scansPerMonth: 20_000 },
  unlimited: { label: 'Unlimited', members: null, repositories: null, scansPerMonth: null },
} as const;
export type PlanId = keyof typeof plans;
export const planIds = Object.keys(plans) as [PlanId, ...PlanId[]];
