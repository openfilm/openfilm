import { tierNames } from './i18n/awards.ts';
export { poolCredits } from './i18n/awards.ts';

/** Per winner. The gift card is either Apple (USD) or JD (CNY), plus permanent credits. */
export type Tier = Readonly<{ label: string; usd: number; cny: number; points: number; count: number }>;
type Pool = Omit<Tier, 'label'>;

const creative: readonly Tier[] = [
  { label: tierNames.zh[0], usd: 500, cny: 3500, points: 200_000, count: 1 },
  { label: tierNames.zh[1], usd: 100, cny: 750, points: 50_000, count: 2 },
  { label: tierNames.zh[2], usd: 50, cny: 300, points: 5_000, count: 4 },
  { label: tierNames.zh[3], usd: 20, cny: 150, points: 2_000, count: 15 },
];

const community: readonly Tier[] = [
  { label: tierNames.zh[0], usd: 500, cny: 3500, points: 100_000, count: 1 },
  { label: tierNames.zh[1], usd: 100, cny: 725, points: 20_000, count: 2 },
  { label: tierNames.zh[2], usd: 50, cny: 300, points: 5_000, count: 4 },
  { label: tierNames.zh[3], usd: 20, cny: 150, points: 2_000, count: 10 },
];

const referral: readonly Tier[] = [
  { label: tierNames.zh[0], usd: 500, cny: 3500, points: 60_000, count: 1 },
  { label: tierNames.zh[1], usd: 100, cny: 750, points: 10_000, count: 2 },
  { label: tierNames.zh[2], usd: 50, cny: 300, points: 2_500, count: 6 },
  { label: tierNames.zh[3], usd: 20, cny: 150, points: 1_000, count: 25 },
];

const contests = new Map<string, readonly Tier[]>([
  ['film', creative], ['whale', creative], ['contribute', community], ['invite', referral],
]);
export const contestIds: readonly string[] = [...contests.keys()];
export const tiersFor = (id: string): readonly Tier[] => contests.get(id) ?? [];

/** Fixed awards only. Participation bonuses and individual invitation credits are separate. */
function total(tiers: readonly Tier[]): Pool {
  return tiers.reduce<Pool>((sum, tier) => ({
    usd: sum.usd + tier.usd * tier.count,
    cny: sum.cny + tier.cny * tier.count,
    points: sum.points + tier.points * tier.count,
    count: sum.count + tier.count,
  }), { usd: 0, cny: 0, points: 0, count: 0 });
}

export function poolFor(id: string): Pool {
  return total(tiersFor(id));
}

export const totalPool = total(contestIds.flatMap(tiersFor));
