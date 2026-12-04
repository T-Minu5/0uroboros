import { isSolarMonk, type Card, type DraftRole, type RandomSource } from './game';
export { isSolarMonk };
import { migrateCard, migrateEffects } from './effects/migrate';
import type { AnyEffect } from './effects/types';
import { HISTORIC_CARDS, HISTORIC_SOURCE_METADATA, historicCategory } from './historicCatalog';
import { CARD_ART_PLACEHOLDER } from './cardArtwork';
export { HISTORIC_CARDS, HISTORIC_SOURCE_METADATA, HISTORIC_EXCLUSIONS } from './historicCatalog';
export type MarketCategory='Base'|'VP'|'Crypto'|'Chaos';
export type MarketPile={id:string;card:Card;category:MarketCategory;supply:number;remaining?:[number,number];rotating?:boolean};
export type MarketContent={baseCards:readonly Card[];chaosCards:readonly Card[];vpCards:readonly Card[];cryptoCards:readonly Card[]};

// Retained evaluation rules have distinct identities and never borrow historic artwork.
const retainedBase:Card[]=([
 {id:'dash',definitionId:'dash',name:'Dash Relay',type:'Character',power:2,cost:3,effect:'+1 Card.',art:CARD_ART_PLACEHOLDER,onReveal:[{kind:'draw',amount:1}]},
 {id:'dot',definitionId:'dot',name:'Cache Crawler',type:'Character',power:1,cost:3,effect:'+1 Card. +1 Crypto.',art:CARD_ART_PLACEHOLDER,onReveal:[{kind:'draw',amount:1},{kind:'crypto',amount:1}]},
 {id:'eval-cycle-cache',definitionId:'eval-cycle-cache',name:'Cycle Cache',type:'Character',power:1,cost:3,effect:'Duration 2 Cycles. On collapse, +1 Crypto.',art:CARD_ART_PLACEHOLDER,onReveal:[],duration:2,durationPeriod:'cycle',onCollapse:[{kind:'crypto',amount:1}]},
 {id:'eval-phase-runner',definitionId:'eval-phase-runner',name:'Phase Runner',type:'Character',power:4,cost:3,effect:'On reveal, move this card to another open Node.',art:CARD_ART_PLACEHOLDER,onReveal:[{kind:'moveSelf'}]},
 {id:'eval-signal-surveyor',definitionId:'eval-signal-surveyor',name:'Signal Surveyor',type:'Character',power:2,cost:3,effect:'On reveal, transfer 1 of your Power between this Node and a neighboring Node. +1 Card.',art:CARD_ART_PLACEHOLDER,onReveal:[{kind:'transferPower',amount:1},{kind:'draw',amount:1}]},
 {id:'eval-burn-ledger',definitionId:'eval-burn-ledger',name:'Burn Ledger',type:'Character',power:1,cost:2,effect:'+3 Crypto. Trash this card.',art:CARD_ART_PLACEHOLDER,onReveal:[{kind:'crypto',amount:3},{kind:'trashSelf'}]},
 {id:'eval-salvage-relay',definitionId:'eval-salvage-relay',name:'Salvage Relay',type:'Character',power:2,cost:3,effect:'On reveal, recover one card from shared Trash to your Discard.',art:CARD_ART_PLACEHOLDER,onReveal:[{kind:'recover'}]},
 {id:'eval-forked-signal',definitionId:'eval-forked-signal',name:'Forked Signal',type:'Character',power:2,cost:2,effect:'On reveal, choose +2 Crypto or +1 Card.',art:CARD_ART_PLACEHOLDER,onReveal:[{action:'choice',prompt:'Choose +2 Crypto or +1 Card.',options:[{id:'crypto',label:'+2 Crypto',effects:[{action:'gainCrypto',amount:2,target:{type:'player',who:'self'}}]},{id:'draw',label:'+1 Card',effects:[{action:'draw',amount:1,target:{type:'player',who:'self'}}]}]}]},
] as Card[]).map(card=>migrateCard(card));
const retainedChaos:Card[]=([{id:'eval-persistent-leech',definitionId:'eval-persistent-leech',name:'Persistent Leech',type:'Character',power:2,cost:5,effect:'Duration 3 Cycles. On collapse, Drain 50.',art:CARD_ART_PLACEHOLDER,onReveal:[],duration:3,durationPeriod:'cycle',onCollapse:[{kind:'drain',amount:50}]}] as Card[]).map(card=>migrateCard(card));
export const EVALUATION_BASE_CARDS:readonly Card[]=[...retainedBase,...HISTORIC_CARDS.filter(card=>historicCategory(card)==='Base')];
export const EVALUATION_CHAOS_CARDS:readonly Card[]=[...retainedChaos,...HISTORIC_CARDS.filter(card=>historicCategory(card)==='Chaos')];
export const EVALUATION_VP_CARDS:readonly Card[]=HISTORIC_CARDS.filter(card=>card.type==='VP');
export const EVALUATION_CRYPTO_CARDS:readonly Card[]=HISTORIC_CARDS.filter(card=>card.type==='Crypto');
export const EVALUATION_ALL_CARDS:readonly Card[]=[...EVALUATION_BASE_CARDS,...EVALUATION_CHAOS_CARDS,...EVALUATION_VP_CARDS,...EVALUATION_CRYPTO_CARDS];

/** @deprecated Fixed game piles are gone; kept for authoring/AI copy that still mentions legacy mix. */
export const GAME_BASE_COUNT=0;
export const GAME_CHAOS_GROUPS:readonly {label:string;classes:readonly NonNullable<Card['cardClass']>[]}[]=[{label:'Attack or Hacker',classes:['Attack','Hacker']},{label:'Horror',classes:['Horror']}];
export const GAME_CHAOS_COUNT=0;
export const GAME_CHAOS_MIX='none (fixed Chaos piles removed)';
export const GAME_CHARACTER_COUNT=0;
export const GAME_VP_COUNT=0;
export const GAME_PILE_SUPPLY=8;
export const GAME_VP_SUPPLY=4;

/** Default rotating offers each Draft (top 4 + bottom 4). */
export const DRAFT_OFFER_COUNT=8;
/** Optional ten-card Draft when Configure `tenCardDraft` is on (top 5 + bottom 5). */
export const DRAFT_OFFER_COUNT_TEN=10;
/** @deprecated Alias of DRAFT_OFFER_COUNT; 8-card Draft is now the default for every table. */
export const DRAFT_OFFER_COUNT_MIDDLE=DRAFT_OFFER_COUNT;
export const DRAFT_SOLAR_MONK_COUNT=1;
export const DRAFT_COPIES_PER_PLAYER=2;
/** Prefer identities not seen in this many prior Draft rounds, when the pool allows. */
export const DRAFT_AVOID_ROUNDS=3;
/**
 * Draft cost guidance by Cycle, shared by classic and Astra policies.
 * Top row = every slot before the last four; bottom row = the last four slots
 * (Attack / Horror / Solar Monk / VP in classic). A slot only breaks its band when
 * no matching card fits.
 */
export type DraftCostBand={
 from:number;
 to:number;
 topMin?:number;
 topMax?:number;
 bottomMin?:number;
 bottomMax?:number;
 attackHorrorMin?:number;
 vpMin?:number;
};
/** Last N slots are the bottom-row throttle zone for every Draft policy. */
export const DRAFT_BOTTOM_SLOT_COUNT=4;
export type DraftCostContext={slotIndex?:number;slotCount?:number};
export const DRAFT_COST_BANDS:readonly DraftCostBand[]=[
 {from:1,to:1,topMax:6,bottomMax:5},
 {from:2,to:2,topMax:8,bottomMax:5},
 {from:3,to:3,topMax:9,bottomMax:6},
 {from:4,to:4,topMax:10,bottomMax:6},
 {from:5,to:5,topMax:11,bottomMax:7},
 {from:6,to:6,topMax:12,bottomMin:4,bottomMax:8},
 {from:7,to:7,bottomMin:5,bottomMax:9},
 {from:8,to:8,bottomMin:6,bottomMax:10},
 {from:9,to:9,attackHorrorMin:6,vpMin:5},
 {from:10,to:10,attackHorrorMin:6,vpMin:6},
 {from:11,to:11,attackHorrorMin:6,vpMin:4},
 // Cycles 12–14 authored; later Cycles keep the same floors for 16-Cycle schedules.
 {from:12,to:Number.POSITIVE_INFINITY,attackHorrorMin:7},
];
export function draftCostBand(cycle:number):DraftCostBand{
 return DRAFT_COST_BANDS.find(band=>cycle>=band.from&&cycle<=band.to)??DRAFT_COST_BANDS[DRAFT_COST_BANDS.length-1];
}
/** Bottom row is always the trailing DRAFT_BOTTOM_SLOT_COUNT slots. */
export function isDraftBottomSlot(slotIndex:number,slotCount:number):boolean{
 return slotIndex>=Math.max(0,slotCount-DRAFT_BOTTOM_SLOT_COUNT);
}
/** True when the card fits the Cycle's cost band for an optional slot; always true without a Cycle. */
export function fitsDraftCost(card:Card,cycle?:number,category?:MarketCategory,context:DraftCostContext={}):boolean{
 if(cycle===undefined)return true;
 const band=draftCostBand(cycle), cost=Math.max(0,card.cost);
 const {slotIndex,slotCount}=context;
 const hasSlot=slotIndex!==undefined&&slotCount!==undefined&&slotCount>0;
 const bottom=hasSlot?isDraftBottomSlot(slotIndex!,slotCount!):false;
 // Without a slot, treat the card as top-row so unit checks keep a single ceiling.
 const min=hasSlot?(bottom?band.bottomMin:band.topMin):band.topMin;
 const max=hasSlot?(bottom?band.bottomMax:band.topMax):band.topMax;
 if(min!==undefined&&cost<min)return false;
 if(max!==undefined&&cost>max)return false;
 const chaosClass=category==='Chaos'?chaosClassOf(card):card.cardClass;
 if(band.attackHorrorMin!==undefined&&(chaosClass==='Attack'||chaosClass==='Horror')&&cost<band.attackHorrorMin)return false;
 if(band.vpMin!==undefined&&card.type==='VP'&&cost<band.vpMin)return false;
 return true;
}
const describeBand=(band:DraftCostBand)=>{
 const rules=[
  band.topMin!==undefined&&band.topMax!==undefined?`top ${band.topMin}–${band.topMax}`
   :band.topMax!==undefined?`top max ${band.topMax}`
   :band.topMin!==undefined?`top min ${band.topMin}`:'',
  band.bottomMin!==undefined&&band.bottomMax!==undefined?`bottom ${band.bottomMin}–${band.bottomMax}`
   :band.bottomMax!==undefined?`bottom max ${band.bottomMax}`
   :band.bottomMin!==undefined?`bottom min ${band.bottomMin}`:'',
  band.attackHorrorMin!==undefined?`Attack/Horror ${band.attackHorrorMin}+`:'',
  band.vpMin!==undefined?`Solar Monk/Volume ${band.vpMin}+`:'',
 ].filter(Boolean);
 const cycles=Number.isFinite(band.to)?`Cycles ${band.from}–${band.to}`:`Cycles ${band.from}+`;
 return `${cycles}: ${rules.length?rules.join(', '):'any cost'}`;
};
export const DRAFT_COST_SUMMARY=`${DRAFT_COST_BANDS.map(describeBand).join('; ')}. Shared by classic and Astra policies`;
/**
 * Late-cycle offer bias shared by classic and Astra policies. Matching cards get weight `1 + boost`
 * (e.g. boost 0.35 → 35% more likely). Cycles after the last band are unweighted.
 */
export type DraftOfferWeightBand={
 from:number;
 to:number;
 attackHorrorCostMin?:number;
 /** Extra likelihood for Attack/Horror at or above `attackHorrorCostMin` (0.35 = +35%). */
 attackHorrorBoost?:number;
 vpCostMin?:number;
 /** Extra likelihood for Solar Monk / Volume at or above `vpCostMin`. */
 vpBoost?:number;
};
export const DRAFT_OFFER_WEIGHT_BANDS:readonly DraftOfferWeightBand[]=[
 {from:9,to:9,attackHorrorCostMin:10,attackHorrorBoost:0.35,vpCostMin:8,vpBoost:0.35},
 {from:10,to:10,attackHorrorCostMin:10,attackHorrorBoost:0.60,vpCostMin:8,vpBoost:0.60},
 {from:11,to:11,attackHorrorCostMin:10,attackHorrorBoost:0.85,vpCostMin:8,vpBoost:0.85},
 {from:12,to:12,attackHorrorCostMin:10,attackHorrorBoost:0.90,vpCostMin:8,vpBoost:0.90},
 {from:13,to:13,attackHorrorCostMin:10,attackHorrorBoost:0.20,vpCostMin:8,vpBoost:0.50},
];
export function draftOfferWeightBand(cycle:number):DraftOfferWeightBand|undefined{
 return DRAFT_OFFER_WEIGHT_BANDS.find(band=>cycle>=band.from&&cycle<=band.to);
}
/** Relative pick weight for a card this Cycle. Baseline is 1; boosted closers are `1 + boost`. */
export function draftOfferWeight(card:Card,cycle?:number,category?:MarketCategory):number{
 if(cycle===undefined)return 1;
 const band=draftOfferWeightBand(cycle);
 if(!band)return 1;
 const cost=Math.max(0,card.cost);
 const chaosClass=category==='Chaos'?chaosClassOf(card):card.cardClass;
 if(
  band.attackHorrorBoost!==undefined
  &&band.attackHorrorCostMin!==undefined
  &&(chaosClass==='Attack'||chaosClass==='Horror')
  &&cost>=band.attackHorrorCostMin
 )return 1+band.attackHorrorBoost;
 if(
  band.vpBoost!==undefined
  &&band.vpCostMin!==undefined
  &&card.type==='VP'
  &&cost>=band.vpCostMin
 )return 1+band.vpBoost;
 return 1;
}
const describeWeightBand=(band:DraftOfferWeightBand)=>{
 const rules=[
  band.attackHorrorBoost!==undefined&&band.attackHorrorCostMin!==undefined
   ?`Attack/Horror ${band.attackHorrorCostMin}+ +${Math.round(band.attackHorrorBoost*100)}%`
   :'',
  band.vpBoost!==undefined&&band.vpCostMin!==undefined
   ?`Solar Monk/Volume ${band.vpCostMin}+ +${Math.round(band.vpBoost*100)}%`
   :'',
 ].filter(Boolean);
 const cycles=band.from===band.to?`Cycle ${band.from}`:`Cycles ${band.from}–${band.to}`;
 return `${cycles}: ${rules.join(', ')}`;
};
export const DRAFT_OFFER_WEIGHT_SUMMARY=`${DRAFT_OFFER_WEIGHT_BANDS.map(describeWeightBand).join('; ') || 'none'}. Shared by classic and Astra policies`;
/** @deprecated Soft crypto floor removed; kept for older imports that still check Crypto income. */
export const DRAFT_CRYPTO_GAIN_MIN=2;

/** Classic Crypto definition ids that often fill Hacker/Crypto Draft slots (not a persistent shelf). */
export const CURRENCY_CARD_IDS:readonly string[]=['shyte-coin','byte-coin','kilo-coin','mega-cache'];
/** @deprecated Shelf removed; alias kept for older imports. */
export const CURRENCY_PILES:readonly {cardId:string;supply:number}[]=CURRENCY_CARD_IDS.map(cardId=>({cardId,supply:0}));

function cardId(card:Card){return card.definitionId??card.id;}

/** @deprecated Crypto shelf removed; always empty. Crypto enters Draft via Hacker/Crypto rotating slots. */
export function createCryptoPiles(_content?:MarketContent):MarketPile[]{
 return [];
}

function pick<T>(items:readonly T[],count:number,random:RandomSource):T[]{
 const shuffled=[...items];for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}return shuffled.slice(0,Math.max(0,count));
}

/** Weighted single draw; non-positive total weight falls back to a uniform pick. */
function pickWeighted<T>(items:readonly T[],weightOf:(item:T)=>number,random:RandomSource):T|undefined{
 if(!items.length)return undefined;
 const weights=items.map(item=>Math.max(0,weightOf(item)));
 const total=weights.reduce((sum,weight)=>sum+weight,0);
 if(!(total>0))return pick(items,1,random)[0];
 let roll=random()*total;
 for(let index=0;index<items.length;index++){
  roll-=weights[index]!;
  if(roll<0)return items[index];
 }
 return items[items.length-1];
}

function characterPool(content?:MarketContent){
 return [
  ...(content?.baseCards??EVALUATION_BASE_CARDS).map(card=>({card,category:'Base' as const})),
  ...(content?.chaosCards??EVALUATION_CHAOS_CARDS).map(card=>({card,category:'Chaos' as const})),
 ];
}

/** Base cards that may be game cards; Runtime cards only ever come through Draft offers. */
export const isGameBaseCard=(card:Card)=>card.cardClass!=='Runtime';
/** A Chaos card's class; unclassed built-in cards follow their historic type (power cards are Horrors). */
export const chaosClassOf=(card:Card)=>card.cardClass??(HISTORIC_SOURCE_METADATA[cardId(card)]?.types.includes('power')?'Horror':'Attack');

type PoolEntry={card:Card;category:MarketCategory};

/** Collect gainCrypto / legacy crypto amounts from nested steps (choices, then, schedules). */
function collectCryptoAmounts(effects:readonly AnyEffect[]|undefined,into:number[]=[]):number[]{
 if(!effects?.length)return into;
 for(const step of migrateEffects(effects,'card')){
  if(step.action==='gainCrypto')into.push(step.amount??0);
  if(step.options)for(const option of step.options){
   collectCryptoAmounts(option.effects,into);
   if(option.cost)collectCryptoAmounts(option.cost,into);
  }
  if(step.then)collectCryptoAmounts(step.then,into);
 }
 return into;
}

/** Crypto-gain amounts on the card (onReveal / onCollapse / recurring / schedule), including nested choices. */
export function cryptoGainAmounts(card:Card):number[]{
 return [
  ...collectCryptoAmounts(card.onReveal),
  ...collectCryptoAmounts(card.onCollapse),
  ...collectCryptoAmounts(card.recurring),
  ...(card.schedule??[]).flatMap(entry=>collectCryptoAmounts(entry.effects)),
 ];
}

/** True when the card has at least one Crypto-gain amount in [min, max] inclusive. */
export function cardGainsCryptoInRange(card:Card,min:number,max:number):boolean{
 return cryptoGainAmounts(card).some(amount=>amount>=min&&amount<=max);
}

/** True when the card gains any positive Crypto. */
export function cardGainsCrypto(card:Card):boolean{
 return cryptoGainAmounts(card).some(amount=>amount>0);
}

/** Persistent market piles at session start. Always empty — Crypto is offered only in rotating Hacker/Crypto slots. */
export function createStrategicMarket(_random:RandomSource,_content?:MarketContent,_opts?:{draftCrypto?:boolean}):MarketPile[]{
 return [];
}

/** Slot rules for rotating Draft offers, in UI order (top row then bottom row). */
export type DraftSlot={
 id:string;
 label:string;
 category:(entry:PoolEntry)=>MarketCategory;
 matches:(entry:PoolEntry)=>boolean;
 /** Ordered, explicit relaxations used only when the primary matcher cannot fill this slot. */
 fallbacks?:readonly {label:string;matches:(entry:PoolEntry)=>boolean}[];
 /** Semantic role guaranteed by the primary matcher, when this is a role slot. */
 role?:DraftRole;
};

const roleMatch=(role:DraftRole)=>(entry:PoolEntry)=>entry.card.draftRoles?.includes(role)===true;
const roleSlot=(
 id:string,
 label:string,
 role:DraftRole,
 fallbacks:readonly {label:string;matches:(entry:PoolEntry)=>boolean}[],
 matches:(entry:PoolEntry)=>boolean=roleMatch(role),
):DraftSlot=>({id,label,role,category:entry=>entry.category,matches,fallbacks});

/** Default 8-card Draft: Action/Utility ×2, Hacker/Crypto ×2, Attack, Horror, Solar Monk, VP. */
export const DRAFT_SLOTS:readonly DraftSlot[]=[
 {id:'action-utility-1',label:'Action or Utility',category:()=>'Base',matches:({card})=>card.cardClass==='Action'||card.cardClass==='Utility'},
 {id:'action-utility-2',label:'Action or Utility',category:()=>'Base',matches:({card})=>card.cardClass==='Action'||card.cardClass==='Utility'},
 {id:'hacker-crypto-1',label:'Hacker or Crypto',category:entry=>entry.category,matches:({card})=>card.cardClass==='Hacker'||card.type==='Crypto'},
 {id:'hacker-crypto-2',label:'Hacker or Crypto',category:entry=>entry.category,matches:({card})=>card.cardClass==='Hacker'||card.type==='Crypto'},
 {id:'attack',label:'Attack',category:()=>'Chaos',matches:({card,category})=>category==='Chaos'&&chaosClassOf(card)==='Attack'},
 {id:'horror',label:'Horror',category:()=>'Chaos',matches:({card,category})=>category==='Chaos'&&chaosClassOf(card)==='Horror'},
 {id:'solar-monk',label:'Solar Monk',category:()=>'VP',matches:({card})=>isSolarMonk(card)},
 {id:'vp',label:'VP',category:()=>'VP',matches:({card})=>card.type==='VP'&&!isSolarMonk(card)},
];

/** Optional 10-card Draft: default eight plus two general Chaos fills. */
export const DRAFT_SLOTS_TEN:readonly DraftSlot[]=[
 ...DRAFT_SLOTS.slice(0,4),
 {id:'chaos-1',label:'Chaos',category:()=>'Chaos',matches:({category})=>category==='Chaos'},
 {id:'chaos-2',label:'Chaos',category:()=>'Chaos',matches:({category})=>category==='Chaos'},
 ...DRAFT_SLOTS.slice(4),
];

/** @deprecated Alias of DRAFT_SLOTS; 8-card Draft is the default for every table. */
export const DRAFT_SLOTS_MIDDLE:readonly DraftSlot[]=DRAFT_SLOTS;

const CLASSIC_CHAOS_FALLBACK={label:'any Chaos',matches:({category}:PoolEntry)=>category==='Chaos'};
const CLASSIC_BASE_FALLBACK={label:'Action or Utility',matches:({card}:PoolEntry)=>card.cardClass==='Action'||card.cardClass==='Utility'};
const CLASSIC_AGGRESSIVE_FALLBACK={label:'Attack or Horror',matches:({card,category}:PoolEntry)=>category==='Chaos'&&(chaosClassOf(card)==='Attack'||chaosClassOf(card)==='Horror')};
const CLASSIC_BALANCED_FALLBACK={label:'VP or Solar Monk',matches:({card}:PoolEntry)=>card.type==='VP'};
const CLASSIC_IMMEDIATE_FALLBACK={label:'Attack, Horror, or VP',matches:({card,category}:PoolEntry)=>card.type==='VP'||category==='Chaos'&&(chaosClassOf(card)==='Attack'||chaosClassOf(card)==='Horror')};

/** Astra act 1: develop economy, draw, and thinning while retaining the classic conversion lanes. */
export const ASTRA_EARLY_DRAFT_SLOTS:readonly DraftSlot[]=[
 roleSlot('development-1','Development','development',[CLASSIC_BASE_FALLBACK]),
 roleSlot('development-2','Development','development',[CLASSIC_BASE_FALLBACK]),
 ...DRAFT_SLOTS.slice(2),
];
/** Astra act 2: keep development available while exposing both commitment routes. */
export const ASTRA_MIDDLE_DRAFT_SLOTS:readonly DraftSlot[]=[
 roleSlot('development-1','Development','development',[CLASSIC_BASE_FALLBACK]),
 DRAFT_SLOTS[2],
 DRAFT_SLOTS[3],
 roleSlot('aggressive-conversion','Aggressive conversion','aggressive-conversion',[CLASSIC_AGGRESSIVE_FALLBACK,CLASSIC_CHAOS_FALLBACK]),
 roleSlot('balanced-conversion','VP/Power conversion','balanced-conversion',[CLASSIC_BALANCED_FALLBACK]),
 DRAFT_SLOTS[4],
 DRAFT_SLOTS[6],
 DRAFT_SLOTS[7],
];
/** Astra v2 act 2: trade one Hacker/Crypto lane for a second guaranteed Attack lane. */
export const ASTRA_MIDDLE_DRAFT_SLOTS_V2:readonly DraftSlot[]=[
 roleSlot('development-1','Development','development',[CLASSIC_BASE_FALLBACK]),
 DRAFT_SLOTS[2],
 DRAFT_SLOTS[4],
 roleSlot('aggressive-conversion','Aggressive conversion','aggressive-conversion',[CLASSIC_AGGRESSIVE_FALLBACK,CLASSIC_CHAOS_FALLBACK]),
 roleSlot('balanced-conversion','VP/Power conversion','balanced-conversion',[CLASSIC_BALANCED_FALLBACK]),
 DRAFT_SLOTS[4],
 DRAFT_SLOTS[6],
 DRAFT_SLOTS[7],
];
/** Astra act 3: guaranteed randomized access to both closing routes. */
export const ASTRA_CLOSING_DRAFT_SLOTS:readonly DraftSlot[]=[
 roleSlot('immediate','Immediate impact','immediate',[CLASSIC_IMMEDIATE_FALLBACK,CLASSIC_CHAOS_FALLBACK]),
 DRAFT_SLOTS[2],
 DRAFT_SLOTS[3],
 roleSlot('aggressive-conversion','Aggressive closer','aggressive-conversion',[CLASSIC_AGGRESSIVE_FALLBACK,CLASSIC_CHAOS_FALLBACK]),
 roleSlot('balanced-conversion','VP/Power closer','balanced-conversion',[CLASSIC_BALANCED_FALLBACK]),
 DRAFT_SLOTS[5],
 DRAFT_SLOTS[6],
 DRAFT_SLOTS[7],
];
/** Astra epilogue: bias immediate impact but retain one bounded development lane. */
export const ASTRA_LATE_DRAFT_SLOTS:readonly DraftSlot[]=[
 roleSlot('immediate-1','Immediate impact','immediate',[CLASSIC_IMMEDIATE_FALLBACK,CLASSIC_CHAOS_FALLBACK]),
 roleSlot('immediate-2','Immediate impact','immediate',[CLASSIC_IMMEDIATE_FALLBACK,CLASSIC_CHAOS_FALLBACK]),
 roleSlot('development','Development (bounded)','development',[CLASSIC_BASE_FALLBACK],entry=>roleMatch('development')(entry)&&!entry.card.draftRoles?.includes('long-horizon')),
 roleSlot('aggressive-conversion','Aggressive closer','aggressive-conversion',[CLASSIC_AGGRESSIVE_FALLBACK,CLASSIC_CHAOS_FALLBACK]),
 roleSlot('balanced-conversion','VP/Power closer','balanced-conversion',[CLASSIC_BALANCED_FALLBACK]),
 DRAFT_SLOTS[5],
 DRAFT_SLOTS[6],
 DRAFT_SLOTS[7],
];

export const DRAFT_POLICY_IDS=['classic-v1','astra-three-act-v1','astra-three-act-v2'] as const;
export type DraftPolicyId=typeof DRAFT_POLICY_IDS[number];
export const DEFAULT_DRAFT_POLICY_ID:DraftPolicyId='classic-v1';
export type DraftPolicyPhase={id:string;from:number;to:number;summary:string;slots:readonly DraftSlot[]};
export type DraftPolicy={id:DraftPolicyId;label:string;phases:readonly DraftPolicyPhase[]};
/** Code-owned presets are append-only: existing IDs must never change meaning. */
export const DRAFT_POLICIES:Readonly<Record<DraftPolicyId,DraftPolicy>>={
 'classic-v1':{
  id:'classic-v1',label:'Classic v1',
  phases:[{id:'classic',from:1,to:Number.POSITIVE_INFINITY,summary:'Eight fixed subtype slots.',slots:DRAFT_SLOTS}],
 },
 'astra-three-act-v1':{
  id:'astra-three-act-v1',label:'Astra three-act v1',
  phases:[
   {id:'development',from:1,to:4,summary:'Broad economy, draw, and thinning development.',slots:ASTRA_EARLY_DRAFT_SLOTS},
   {id:'commitment',from:5,to:7,summary:'Mixed construction and strategy commitment.',slots:ASTRA_MIDDLE_DRAFT_SLOTS},
   {id:'closing',from:8,to:10,summary:'Guaranteed aggressive and VP/Power closing access.',slots:ASTRA_CLOSING_DRAFT_SLOTS},
   {id:'immediate',from:11,to:Number.POSITIVE_INFINITY,summary:'Immediate impact with bounded late development.',slots:ASTRA_LATE_DRAFT_SLOTS},
  ],
 },
 'astra-three-act-v2':{
  id:'astra-three-act-v2',label:'Astra three-act v2',
  phases:[
   {id:'development',from:1,to:4,summary:'Broad economy, draw, and thinning development.',slots:ASTRA_EARLY_DRAFT_SLOTS},
   {id:'commitment',from:5,to:7,summary:'Strategy commitment with an additional guaranteed Attack.',slots:ASTRA_MIDDLE_DRAFT_SLOTS_V2},
   {id:'closing',from:8,to:10,summary:'Guaranteed aggressive and VP/Power closing access.',slots:ASTRA_CLOSING_DRAFT_SLOTS},
   {id:'immediate',from:11,to:Number.POSITIVE_INFINITY,summary:'Immediate impact with bounded late development.',slots:ASTRA_LATE_DRAFT_SLOTS},
  ],
 },
};
export const isDraftPolicyId=(value:unknown):value is DraftPolicyId=>typeof value==='string'&&(DRAFT_POLICY_IDS as readonly string[]).includes(value);
export const draftPolicyPhase=(policy:DraftPolicyId,cycle:number):DraftPolicyPhase=>{
 const phases=DRAFT_POLICIES[policy].phases;
 return phases.find(phase=>cycle>=phase.from&&cycle<=phase.to)??phases[phases.length-1];
};
export function draftSlots(policy:DraftPolicyId=DEFAULT_DRAFT_POLICY_ID,cycle=1,tenCardDraft=false):readonly DraftSlot[]{
 const slots=draftPolicyPhase(policy,cycle).slots;
 return tenCardDraft?[...slots.slice(0,4),DRAFT_SLOTS_TEN[4],DRAFT_SLOTS_TEN[5],...slots.slice(4)]:slots;
}
/** True when an entry satisfies a slot's primary role or one of its documented fallbacks. */
export const acceptsDraftSlot=(slot:DraftSlot,entry:PoolEntry)=>slot.matches(entry)||(slot.fallbacks?.some(fallback=>fallback.matches(entry))??false);

export const DRAFT_SLOT_SUMMARY=DRAFT_SLOTS.map(slot=>slot.label).join(' → ');
export const DRAFT_SLOT_SUMMARY_TEN=DRAFT_SLOTS_TEN.map(slot=>slot.label).join(' → ');
/** @deprecated Prefer DRAFT_COST_BANDS; kept for leftover imports. */
export type DraftPhase={from:number;to:number;favours:string;share:number;matches:(entry:PoolEntry)=>boolean};
export const DRAFT_PHASES:readonly DraftPhase[]=[];
export const draftPhase=(_cycle:number):DraftPhase=>({from:1,to:16,favours:'slot rules',share:1,matches:()=>true});
export const DRAFT_PHASE_SUMMARY=`Default ${DRAFT_OFFER_COUNT} slots: ${DRAFT_SLOT_SUMMARY}. Optional ${DRAFT_OFFER_COUNT_TEN}: ${DRAFT_SLOT_SUMMARY_TEN}. Prefer identities not offered in the last ${DRAFT_AVOID_ROUNDS} Drafts. Cost guidance — ${DRAFT_COST_SUMMARY}. Late closer weighting — ${DRAFT_OFFER_WEIGHT_SUMMARY}.`;
/** Stable, serializable digest input for Epoch/content provenance. */
export const DRAFT_POLICY_SUMMARY=Object.values(DRAFT_POLICIES).map(policy=>
 `${policy.id}:${policy.phases.map(phase=>`${phase.id}[${phase.from}-${phase.to}]=${phase.slots.map(slot=>`${slot.id}:${slot.role??slot.label}:${(slot.fallbacks??[]).map(item=>item.label).join('|')}`).join(',')}`).join(';')}`
).join(' / ');

/** True when the card prints at least one Crypto-gain amount ≥ DRAFT_CRYPTO_GAIN_MIN (Crypto cards also count via cryptoValue). */
export function cardGainsCryptoAtLeast(card:Card,min=DRAFT_CRYPTO_GAIN_MIN):boolean{
 if(card.type==='Crypto'&&(card.cryptoValue??0)>=min)return true;
 return cryptoGainAmounts(card).some(amount=>amount>=min);
}

function allPool(content?:MarketContent):PoolEntry[]{
 const characters=characterPool(content);
 const vp=(content?.vpCards??EVALUATION_VP_CARDS).map(card=>({card,category:'VP' as const}));
 // Non-generated Crypto only (compileContent already omits generated from cryptoCards).
 const crypto=(content?.cryptoCards??EVALUATION_CRYPTO_CARDS).map(card=>({card,category:'Crypto' as const}));
 return [...characters,...vp,...crypto];
}

function pickForSlot(
 slot:DraftSlot,
 pool:readonly PoolEntry[],
 taken:ReadonlySet<string>,
 previousIds:ReadonlySet<string>,
 random:RandomSource,
 cycle?:number,
 context:DraftCostContext={},
):PoolEntry|undefined{
 const matchers=[slot.matches,...(slot.fallbacks??[]).map(fallback=>fallback.matches)];
 for(const matches of matchers){
  const unused=pool.filter(entry=>matches(entry)&&!taken.has(cardId(entry.card)));
  if(!unused.length)continue;
  const withCost=unused.filter(({card,category})=>fitsDraftCost(card,cycle,category,context));
  const prefer=withCost.length?withCost:unused;
  const fresh=prefer.filter(({card})=>!previousIds.has(cardId(card)));
  const candidates=fresh.length?fresh:prefer;
  return pickWeighted(candidates,({card,category})=>draftOfferWeight(card,cycle,category),random);
 }
 return undefined;
}

/**
 * One Draft round: ordered rotating offers (2 copies per player). Slot order is top row then
 * bottom row. Identities from the last DRAFT_AVOID_ROUNDS rounds are avoided while the pool allows.
 * `gameIds` is ignored (fixed piles removed). Pass `DRAFT_SLOTS_TEN` for the optional 10-card Draft.
 * Cost bands are shared across classic and Astra policies; the trailing four slots use bottom-row limits.
 */
export function draftOffer(
 random:RandomSource,
 content?:MarketContent,
 _gameIds:ReadonlySet<string>=new Set(),
 previousIds:ReadonlySet<string>=new Set(),
 cycle?:number,
 slots?:readonly DraftSlot[],
 policy:DraftPolicyId=DEFAULT_DRAFT_POLICY_ID,
):MarketPile[]{
 const selectedSlots=slots??draftSlots(policy,cycle??1);
 const pool=allPool(content);
 const taken=new Set<string>();
 const offered:{card:Card;category:MarketCategory}[]=[];
 for(const [slotIndex,slot] of selectedSlots.entries()){
  const entry=pickForSlot(slot,pool,taken,previousIds,random,cycle,{slotIndex,slotCount:selectedSlots.length});
  if(!entry)continue;
  taken.add(cardId(entry.card));
  offered.push({card:entry.card,category:slot.category(entry)});
 }
 return offered.map(({card,category})=>({
  id:`Draft:${cardId(card)}`,
  card:structuredClone(card),
  category,
  supply:DRAFT_COPIES_PER_PLAYER*2,
  remaining:[DRAFT_COPIES_PER_PLAYER,DRAFT_COPIES_PER_PLAYER] as [number,number],
  rotating:true,
 }));
}
