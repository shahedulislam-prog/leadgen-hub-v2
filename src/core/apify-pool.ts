export interface TokenStatus {
  index: number;
  masked: string;
  limitUsd: number | null;
  usedUsd: number | null;
  remainingUsd: number | null;
  healthy: boolean;
}

export function getApifyTokens(): string[] {
  const multi = process.env.APIFY_API_TOKENS || "";
  const single = process.env.APIFY_API_TOKEN || "";
  const raw = multi || single;
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

export function getTokenByIndex(index: number): string | undefined {
  const tokens = getApifyTokens();
  return tokens[index] || tokens[0];
}

function maskToken(token: string): string {
  if (token.length <= 10) return "****";
  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}

/**
 * Checks live remaining USD balance on each configured Apify token.
 */
export async function inspectTokenPool(): Promise<TokenStatus[]> {
  const tokens = getApifyTokens();
  return Promise.all(
    tokens.map(async (token, index) => {
      try {
        const res = await fetch(
          `https://api.apify.com/v2/users/me/limits?token=${encodeURIComponent(token)}`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          return {
            index,
            masked: maskToken(token),
            limitUsd: null,
            usedUsd: null,
            remainingUsd: null,
            healthy: false,
          };
        }
        const json = await res.json();
        const limitUsd = Number(json?.data?.limits?.maxMonthlyUsageUsd ?? 5);
        const usedUsd = Number(json?.data?.current?.monthlyUsageUsd ?? 0);
        const remainingUsd = Math.max(0, Number((limitUsd - usedUsd).toFixed(4)));
        return {
          index,
          masked: maskToken(token),
          limitUsd,
          usedUsd: Number(usedUsd.toFixed(4)),
          remainingUsd,
          healthy: remainingUsd >= 0.04,
        };
      } catch {
        return {
          index,
          masked: maskToken(token),
          limitUsd: null,
          usedUsd: null,
          remainingUsd: null,
          healthy: false,
        };
      }
    })
  );
}

/**
 * Returns ordered candidate tokens (highest remaining balance first) so callers
 * can automatically fail over if a token returns HTTP 402/403.
 */
export async function getOrderedTokenCandidates(
  minRequiredUsd = 0.04
): Promise<Array<{ token: string; index: number }>> {
  const tokens = getApifyTokens();
  if (tokens.length === 0) {
    throw new Error("No Apify API token configured. Set APIFY_API_TOKENS in Vercel Environment Variables.");
  }
  if (tokens.length === 1) {
    return [{ token: tokens[0], index: 0 }];
  }

  const statuses = await inspectTokenPool();
  const sorted = [...statuses].sort((a, b) => (b.remainingUsd ?? -1) - (a.remainingUsd ?? -1));
  const viable = sorted.filter((s) => (s.remainingUsd ?? 0) >= minRequiredUsd);
  const chosen = viable.length > 0 ? viable : sorted;
  return chosen.map((s) => ({ token: tokens[s.index], index: s.index }));
}
