import { sanitizeSelfPlayRules, type SelfPlayRules } from '@0uroboros/engine/ai/selfPlay';

/**
 * How a game is won under the rules the agents are actually rated on. Every player prompt leads with this, so the
 * win condition is never buried under card text, and it is rebuilt from the live ruleset so it never goes stale.
 */
export function winBrief(input: SelfPlayRules | null | undefined): string {
  const rules = sanitizeSelfPlayRules(input ?? {});
  const { serverVP, serverPower, lastCycle } = rules;
  const nodeVP = [
    rules.nodeWinVP > 0 ? `each Node you win at Collapse (strict Power lead) pays ${rules.nodeWinVP} VP` : '',
    ...rules.nodePowerVPTiers.map(tier => `+${tier.vp} VP when your winning Power exceeds ${tier.exceedsPower}`),
    rules.nodeWinMarginVP ? `+${rules.nodeWinMarginVP.vp} VP for winning a Node by ${rules.nodeWinMarginVP.minMargin}+ Power` : '',
  ].filter(Boolean);
  const off = [
    rules.noLocations ? 'Location text' : '',
    rules.noCircuitRewards ? 'Circuit rewards' : rules.noTrailingRewards ? 'trailing catch-up rewards' : '',
    'end-game awards',
  ].filter(Boolean);
  return [
    'HOW YOU WIN (these are the live rules; nothing else scores):',
    `- Most VP after the Cycle ${lastCycle} Draft wins.`,
    `- Server destruction: destroying the enemy Primary (${serverPower.primary} integrity) gives you +${serverVP.primary} VP, the Backup (${serverPower.backup}) +${serverVP.backup} VP. A player who loses both Servers ends the game at once; most VP still wins, so a kill must also leave you ahead.`,
    '- VP cards score while you own them; VP bought in the final Draft still counts.',
    nodeVP.length ? `- Nodes: ${nodeVP.join('; ')}.` : '',
    `- Off in this league: ${off.join(', ')}. Ignore any advice about them.`,
    `- Every card, combo and Crypto point matters only as a route to VP or a Server kill before Cycle ${lastCycle} ends.`,
  ].filter(Boolean).join('\n');
}
