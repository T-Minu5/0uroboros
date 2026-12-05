import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { SERVER_X, serverZ } from './boardLayout';
import { BOARD_DROP, BoardScene, BOARD_SCAN_MS, boardScanTotalMs, FAR_BANK_LIFT, Icon, NEAR_BANK_DROP, NEAR_BANK_FORMER_DROP, type BoardCard, type BoardNode } from './BoardScene';

import { LocationText } from './LocationText';
import type { BoardScanTone } from './NeonHorizonScan';
import { SINGULARITY_MS } from './Singularity';
import { boardBackgroundLabel, loadBackgroundChoice, saveBackgroundChoice, stepBackground, type BackgroundChoice } from './boardBackgrounds';
import { floorLighting, loadRealLightingStore } from './realLighting';
import { QUALITY_LABELS, loadAutoQuality, loadQualityPreference, saveAutoQuality, saveQualityPreference, type QualityLevel, type QualityPreference } from './graphicsQuality';
import { LANE_PATTERNS, loadLanePatterns, saveLanePatterns, type LanePattern } from './lanePatterns';
import { BoardStylePicker, loadBoardStyle, saveBoardStyle, type BoardStyle } from './boardStyles';
import { SERVER_STYLES, loadServerStyles, saveServerStyles, type ServerStyle } from './serverStyles';
import { NEON_SURFACES, loadNeonSurface, saveNeonSurface, type NeonSurface } from './neonSurfaces';
import { PLAYER_COLOR_IDS, colorChoiceLabel, colorTaken, loadColorTheme, playerColor, playerColorVars, resolveColorTheme, saveColorTheme, withPlayerColor, type ColorTheme, type PlayerColor } from './playerTheme';
import { withPlayer, type PerPlayer } from './playerSettings';
import { CARD_BACKS, cardBackSrc, loadCardBacks, saveCardBacks, type CardBackId } from './cardBacks';
import { canDeploy, type Card, type CardModifier } from '@0uroboros/engine/game';
import { describeMod } from '@0uroboros/engine/effects/catalog';
import { builtinMod } from '@0uroboros/engine/builtinMods';
import { BLOCKAID_REASON, createSession, seededRandom, type RuntimeEvent, type SessionView } from '@0uroboros/engine/runtime';
import { LocalClient, attempt, type GameClient } from './net/GameClient';
import { OnlineClient, savedSeat, type LobbyState, type SavedSeat } from './net/OnlineClient';
import { OnlineLobby, savedPlayerName } from './net/OnlineLobby';
import { platform } from './platform';
import { resolvePack } from './contentPack/packByHash';
import { awardAchievements, presenceText } from './platform/achievements';
import type { RoomMode } from '@0uroboros/protocol/messages';
import { EffectPath, CardEffectMotion } from './Effects';
import { EffectChoice, EventMessage, TransferBadge, choiceNodes } from './EffectChoice';
import { useTransferDrag } from './transferDrag';
import { LogButton, ZoneButtons, ZoneDrawer, type Zone } from './ZoneDrawer';
import { DraftPanel } from './DraftPanel';
import { GameSummary } from './GameSummary';
import { MusicPlayer } from './MusicPlayer';
import { LandingSignIn } from './LandingSignIn';
import { LoginScreen } from './LoginScreen';
import { LogDrawer } from './LogDrawer';
import { CardCatalog } from './CardCatalog';
import { CardFace } from './CardFace';
import { CardInspectModal } from './CardInspectModal';
import { cardsInPlay, warmCardMedia } from './cardPreload';
import './card-surfaces.css';
import { EndTurnControl } from './EndTurnControl';
import { eventTime, isNoTargetEvent, unmetEffectNotice } from './presentation';
import { RuntimeHackOverlay } from './RuntimeHackOverlay';
import { useCardPointerDrag, type CardOrigin } from './useCardPointerDrag';
import { springRelease } from './cardSpring';
import { bundledContent } from './contentPack/contentStore';
import { compileForDeck, loadGameContent, loadGameSource, type GameContentSource } from './contentPack/loadGameContent';
import { GameConfigure } from './GameConfigure';
import { destroyPreviewIds } from './destroyPreview';
import { OpponentFacePicker, faceNameFor } from './OpponentFacePicker';
import { circuitModeFlags, circuitModeOf, loadGameSetup, playEndGameRules, saveGameSetup, type GameSetup } from './gameSetup';
import { CircuitModePicker } from './CircuitModePicker';
import { EngagementCard } from './EngagementCard';
import { STUDIO_TOOLS } from './studioTools';
import { localSeatAvatar, opponentSeatAvatar, pickOtherFace, type SeatAvatar } from './seatAvatars';
// Studio-only: the agents window and dev game log drop out of `build:client` with the flag.
const devGameLog = STUDIO_TOOLS ? import('./devGameLog') : null;
import './setup-screen.css';
import { BoardLightSliders } from './boardTuning';
import { handOverlap, useHandSpan } from './handFan';
import { isTier, type Tier } from '@0uroboros/engine/ai/brain/skill';
import { loadStrategist, reportCycle, reportGame, reserveHumanStudy, resolveOpponent, type HumanStudySession, type OpponentId } from './ai/strategistClient';
const blankNodes:BoardNode[]=Array.from({length:5},(_,i)=>({cards:[[],[]],powers:[0,0],weight:[30,25,20,15,10][i],title:'Location pending',text:'Approved content required'}));
/** Centre of the authored `*_duration_*` bay row on the table outrigger; the effect bank docks onto it. */
const BANK_BAY_X=-8.07, BANK_BAY_Z=5.90;
/** Middle of the frame's left wing, between the table's outer edge and the deck, level with its side notch. */
const ZONE_BUTTONS_POSITION:[number,number,number]=[-8.6,.04,0];
/** The right wing's mirror of the Trash and Destroyed stack. */
const LOG_BUTTON_POSITION:[number,number,number]=[8.6,.04,0];

export function App(){
 /** The table the UI drives: a local session or the online seat. */
 const client=useRef<GameClient|null>(null);
 const online=useRef<OnlineClient|null>(null);
 /** Hash of the server pack already resolved, so each welcome fetches at most once. */
 const serverPack=useRef<string|null>(null);
 const [lobby,setLobby]=useState<LobbyState|null>(null);
 const [savedOnlineSeat]=useState<SavedSeat|null>(savedSeat);
 // A magic link lands here with `#session=`; the platform exchanges it for the account before any table is joined.
 const host=platform();
 const [authSession,setAuthSession]=useState(()=>host.auth.session());
 useEffect(()=>host.auth.onChange(setAuthSession),[host]);
 useEffect(()=>{void host.auth.completeSignIn().catch(()=>undefined);},[host]);
 const [opponentAway,setOpponentAway]=useState(false);
 /** The opponent agent's notes for this session are filed under this id; null once the debrief is sent. */
 const strategistGame=useRef<string|null>(null);
 /** Which agent plays this session's opponent; it receives the session's notes and debrief. */
 const strategistAgent=useRef<OpponentId>('');
 const logGame=useRef<string|null>(null);
 /** False when the opponent agent is switched off: the finished game is still reported for observers, per-Cycle notes are not. */
 const strategistActive=useRef(false);
 const humanStudy=useRef<HumanStudySession|null>(null);
 const [studySession,setStudySession]=useState<HumanStudySession|null>(null);
 const [content,setContent]=useState(bundledContent);
 const [contentLoading,setContentLoading]=useState(false);
 const [contentError,setContentError]=useState('');
 const [deckSource,setDeckSource]=useState<GameContentSource|null>(null);
 /** The pack's opponents (the saved document's once loaded, the bundled pack's before); a saved choice the pack no longer offers resolves to the first. */
 const opponents=deckSource?.opponents??content.opponents;
 const [opponent,setOpponent]=useState<OpponentId>(()=>localStorage.getItem(OPPONENT_KEY)??'');
 const chooseOpponent=(id:OpponentId)=>{setOpponent(id);localStorage.setItem(OPPONENT_KEY,id);};
 const [tier,setTier]=useState<Tier>(()=>{const saved=localStorage.getItem(TIER_KEY);return isTier(saved)?saved:'intermediate';});
 const chooseTier=(next:Tier)=>{setTier(next);localStorage.setItem(TIER_KEY,next);};
 /** Portraits on the center stats boards: local guest/account face + AI character face. */
 const [seatAvatars,setSeatAvatars]=useState<[SeatAvatar|null,SeatAvatar|null]>([null,null]);
 const [view,setView]=useState<SessionView|null>(null);
 /** Published web: e-mail magic link before the landing. Native-only hosts skip this gate. */
 const showLogin=!view&&!authSession&&host.auth.methods.includes('email');
 const [setup,setSetup]=useState<GameSetup>(loadGameSetup);
 const changeSetup=(next:GameSetup)=>{setSetup(next);saveGameSetup(next);};
 const runtimeSeconds=setup.turnSeconds;
 const [boardReady,setBoardReady]=useState(false);
 const [priority]=useState<'higher'|'lower'>('higher');
 const [active,setActive]=useState<RuntimeEvent|null>(null);
 const [runtimeHack,setRuntimeHack]=useState<RuntimeEvent|null>(null);
 const [busy,setBusy]=useState(false);
 const resolvingRef=useRef(false);
 const [flight,setFlight]=useState<{card:Card;x:number;y:number;w:number;h:number;dx:number;dy:number;scale:number;crypto?:boolean;angle?:number;release?:CardOrigin['release']}|null>(null);
 const flightRef=useRef<HTMLDivElement>(null);
 // A dropped card springs into its slot carrying its drop momentum and lean; without a release the CSS flight runs.
 useLayoutEffect(()=>{
  const element=flightRef.current,release=flight?.release;
  if(!element||!flight||!release)return;
  const {dx,dy,scale,angle=0}=flight;
  return springRelease(release,{x:0,y:0},{x:dx,y:dy},({x,y,progress,tilt})=>{
   element.style.transform=`translate(${x}px,${y}px) perspective(${release.perspective}px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) rotate(${(angle*(1-progress)+tilt.rz).toFixed(2)}deg) scale(${1+(scale-1)*progress})`;
  },()=>undefined,FLIGHT_MS);
 },[flight]);
 const [fast,setFast]=useState(true); const fastRef=useRef(false);fastRef.current=fast;
 const [selected,setSelected]=useState<Card|null>(null);
 const [catalogOpen,setCatalogOpen]=useState(false);
 const [settingsOpen,setSettingsOpen]=useState(false);
 const [settingsTab,setSettingsTab]=useState<SettingsTab>('players');
 const [playerTab,setPlayerTab]=useState<0|1>(0);
 const [lanePatterns,setLanePatterns]=useState<PerPlayer<LanePattern>>(loadLanePatterns);
 const [serverStyles,setServerStyles]=useState<PerPlayer<ServerStyle>>(loadServerStyles);
 const [cardBacks,setCardBacks]=useState<PerPlayer<CardBackId>>(loadCardBacks);
 const [boardStyle,setBoardStyle]=useState<BoardStyle>(loadBoardStyle);
 const [neonSurface,setNeonSurface]=useState<NeonSurface>(loadNeonSurface);
 const [locationInspect,setLocationInspect]=useState<number|null>(null);
 const [arrivals,setArrivals]=useState<string[]>([]);
 const [bankArrivals,setBankArrivals]=useState<string[]>([]);
 const [opponentDraw,setOpponentDraw]=useState(0);
 const [cashFlight,setCashFlight]=useState<{card:Card;x:number;y:number;w:number;h:number;dx:number;dy:number;duration:number}|null>(null);
 /** Crypto cards mid-flight to the spendable Crypto total; hidden in the hand so they don't sit still then vanish. */
 const [cashed,setCashed]=useState<string[]>([]);
 const [boardScan,setBoardScan]=useState(false);
 const [boardScanTone,setBoardScanTone]=useState<BoardScanTone>('open');
 /** Session-end beat: cyan sweep, then the singularity, then the result card. */
 const [collapsing,setCollapsing]=useState(false);
 const [ended,setEnded]=useState(false);
 const [tallied,setTallied]=useState(false);
 /** Centered “Both servers destroyed” hold between end scan and blackhole. */
 const [serverKillBanner,setServerKillBanner]=useState(false);
 const markTallied=useCallback(()=>setTallied(true),[]);
 const [backgroundChoice,setBackgroundChoice]=useState<BackgroundChoice>(loadBackgroundChoice);
 const [lightingStore]=useState(loadRealLightingStore);
 const lightingMode=backgroundChoice.mode, floorBackground=backgroundChoice.background[lightingMode];
 const realLighting=useMemo(()=>floorLighting(lightingStore,floorBackground),[lightingStore,floorBackground]);
 const [qualityPreference,setQualityPreference]=useState<QualityPreference>(loadQualityPreference);
 const [autoQuality,setAutoQuality]=useState<QualityLevel>(loadAutoQuality);
 const qualityLevel=qualityPreference==='auto'?autoQuality:qualityPreference;
 const [colorTheme,setColorTheme]=useState<ColorTheme>(loadColorTheme);
 const [videoSound,setVideoSound]=useState(true);
 const [musicOn,setMusicOn]=useState(()=>localStorage.getItem(MUSIC_KEY)!=='off');
 useEffect(()=>localStorage.setItem(MUSIC_KEY,musicOn?'on':'off'),[musicOn]);
 const [closedNodes,setClosedNodes]=useState<number[]>([]);
 const [collapseNode,setCollapseNode]=useState<number|null>(null);
 const [awardNode,setAwardNode]=useState<number|null>(null);
 const [selectionNode,setSelectionNode]=useState<number|null>(null);
 const [openingNodeCount,setOpeningNodeCount]=useState(0);
 const [dealing,setDealing]=useState(false);
 const [dragged,setDragged]=useState<Card|null>(null);
 const [hoveredNode,setHoveredNode]=useState<number|null>(null);
 const [notice,setNotice]=useState('Enter the evaluation Circuit to begin.');
 const [history,setHistory]=useState<RuntimeEvent[]>([]);
 const [panel,setPanel]=useState<'log'|'practice'|null>(null);
 const [drawer,setDrawer]=useState<Zone|null>(null);
 const [browseDiscardOwner,setBrowseDiscardOwner]=useState<0|1>(0);
 const [cycleStart,setCycleStart]=useState<{vp:number;integrity:number}|null>(null);
 const [acquired,setAcquired]=useState<Record<string,{at:number;count:number}>>({});
 const [now,setNow]=useState(Date.now());
 const timers=useRef<number[]>([]);
 const handZone=useRef<HTMLDivElement>(null);
 const handSpan=useHandSpan(handZone);
 const isDragging=useRef(false);
 /** Set once a pump presents a beat; the idle status line is only rewritten after something was shown. */
 const presentedRef=useRef(false);
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),500);return()=>{clearInterval(timer);timers.current.forEach(clearTimeout);};},[]);
 useEffect(()=>{const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){setSelected(null);setCatalogOpen(false);setLocationInspect(null);setPanel(null);setDrawer(null);setSettingsOpen(false);}};window.addEventListener('keydown',esc);return()=>window.removeEventListener('keydown',esc);},[]);
 useEffect(()=>{let cancelled=false;loadGameSource().then(source=>{if(cancelled)return;setDeckSource(source);setContent(compileForDeck(source.document));}).catch(error=>{if(!cancelled)setContentError(error instanceof Error?error.message:'Content unavailable.');});return()=>{cancelled=true;};},[]);
 useEffect(()=>{if(view)warmCardMedia(cardsInPlay([view,client.current?.deckList()],content.cards));},[view,content]);
 function later(callback:()=>void,time:number){const id=window.setTimeout(()=>{timers.current=timers.current.filter(timer=>timer!==id);callback();},time);timers.current.push(id);}
 function record(event:RuntimeEvent){if(devGameLog){const id=logGame.current,session=client.current instanceof LocalClient?client.current.session:null;void devGameLog.then(m=>m.logGameEvent(id,session,event));}setHistory(h=>[...h,event].slice(-6000));}
 /** Online, the other seat's planning placements and commits show in the Log and on the board without a presentation beat. */
 /** Draft buys/ends update the table and Log without a presentation beat so the Draft panel stays mounted. Online, the other seat's planning placements/commits are quiet the same way. */
 const quiet=(event:RuntimeEvent)=>
  (event.phase==='draft'&&(event.kind==='purchase'||event.kind==='draft'))
  ||(event.phase==='draft'&&event.owner===1)
  ||(client.current?.mode==='online'&&event.owner===1&&event.phase==='runtime'&&(event.kind==='deploy'||event.kind==='turn'));
 /** Starts presenting events the client holds, unless a presentation or a drag is already under way. */
 function kick(){if(client.current?.pendingCount&&!resolvingRef.current&&!isDragging.current){resolvingRef.current=true;setBusy(true);pump();}}
 function pump(){
  let before=client.current?.view()??undefined;
  let next=client.current?.step();
  while(next&&next.event.kind!=='cycle'&&next.event.kind!=='runtimeHack'&&(quiet(next.event)||eventTime(next.event,fastRef.current)===0)){record(next.event);setView(next.view);before=client.current?.view()??undefined;next=client.current?.step();}
  if(next?.event.kind==='cycle'){record(next.event);setNotice(next.event.text);setView(next.view);showOpening(next.view);return;}
  if(!next){resolvingRef.current=false;isDragging.current=false;setBusy(false);setActive(null);const presented=presentedRef.current;presentedRef.current=false;if(client.current?.view()){const snapshot=client.current.view()!;setView(snapshot);if(!presented)return;if(snapshot.phase==='draft')setNotice(`Draft ready · ${snapshot.players[0].wallet} Crypto to spend${snapshot.circuitEligible.includes(0)?' · Your free Circuit privilege is available.':'.'}`);if(snapshot.phase==='runtime')setNotice(`Turn ${snapshot.turn} · ${snapshot.priority===0?'You reveal first':'Opponent reveals first'}.`);}return;}
  presentResolved(before,next);
 }
 function claimRuntimeHack(){
  setRuntimeHack(null);setActive(null);
  if(client.current?.pendingCount)pump();
  else{resolvingRef.current=false;isDragging.current=false;setBusy(false);}
 }
 function presentResolved(before:SessionView|undefined,resolved:{event:RuntimeEvent;view:SessionView}){
  presentedRef.current=true;
  setActive(resolved.event);record(resolved.event);
  if(isNoTargetEvent(resolved.event))setNotice(unmetEffectNotice(resolved.event));
  const duration=eventTime(resolved.event,fastRef.current);
  const event=resolved.event;
  if(event.kind==='runtimeHack'){
   // Award modal only — no board-scan / title cut; checks that do not award stay silent.
   setView(resolved.view);
   setRuntimeHack(event);
   setNotice(event.text);
   return;
  }
  if(event.kind==='collapse'&&event.text.startsWith('Wave Collapse')){
   setBoardScanTone('close');setBoardScan(true);
   later(()=>setBoardScan(false),duration);
  }
  if(event.stage==='node-start'){setCollapseNode(event.node!);setAwardNode(null);}
  if(event.stage==='node-award')setAwardNode(event.node!);
  if(event.stage==='node-close'){setClosedNodes(nodes=>[...nodes,event.node!]);setAwardNode(null);}
  if(event.kind==='circuit'){setCollapseNode(null);setAwardNode(null);setSelectionNode(event.node??resolved.view.selectedNode??null);}
  if(event.kind==='draw'&&event.target==='hand'&&(event.amount??0)>0&&before){
   if(event.targetOwner===0){
    const previous=new Set(before.players[0].hand.map(card=>card.id));
    const drawn=resolved.view.players[0].hand.filter(card=>!previous.has(card.id));
    setArrivals(drawn.map(card=>card.id));setView(resolved.view);
    const settle=650+Math.max(0,drawn.length-1)*110;
    later(()=>setArrivals([]),settle);
    later(pump,settle+450);
   }else{setView(resolved.view);setOpponentDraw(event.amount!);later(()=>{setOpponentDraw(0);pump();},Math.max(duration,850));}
   return;
  }
  const redeemed=before?.players[0].hand.find(card=>card.id===event.cardId&&card.type==='Crypto');
  if(event.kind==='crypto'&&event.owner===0&&redeemed){
   // Hide the hand copy for the whole redeem beat. Auto-resolve credits the wallet while the
   // card is still in hand — clearing cashed early would flash it back before enterDraft.
   setCashed(ids=>ids.includes(redeemed.id)?ids:[...ids,redeemed.id]);
   const source=document.querySelector(`.hand-card[data-card-id="${CSS.escape(redeemed.id)}"]`);
   const target=document.querySelector('[data-resource="0-wallet"], [data-draft-resource="0-wallet"]');
   if(source&&target){
    const a=source.getBoundingClientRect(),b=target.getBoundingClientRect();
    setCashFlight({card:redeemed,x:a.x,y:a.y,w:a.width,h:a.height,dx:b.x+b.width/2-a.x-a.width/2,dy:b.y+b.height/2-a.y-a.height/2,duration});
   }
   later(()=>{
    setCashFlight(null);
    setView(resolved.view);
    if(!resolved.view.players[0].hand.some(card=>card.id===redeemed.id))setCashed(ids=>ids.filter(id=>id!==redeemed.id));
   },duration*.72);
   later(pump,duration);return;
  }

  // Cards entering an Effect Bank slide into their slots; the queue waits for the entry and its slot light.
  const banked=before?newlyBanked(before,resolved.view):[[],[]];
  const bankHold=bankEntryMs(Math.max(...banked.map(ids=>ids.length)));
  if(bankHold){setBankArrivals(banked.flat());later(()=>setBankArrivals([]),bankHold);}
  // The authoritative result is held offscreen until the visual contact beat.
  const contact=resolved.event.target||resolved.event.targetNode!==undefined||resolved.event.targetCardId!==undefined||['move','probability','trash'].includes(resolved.event.kind) ? .60 :resolved.event.kind==='reveal'?.44:resolved.event.kind==='circuit'?.86:0;
  if(contact)later(()=>setView(resolved.view),duration*contact);else setView(resolved.view);
  later(pump,Math.max(duration,bankHold));
 }
 function showOpening(snapshot:SessionView){
  setLocationInspect(null);setOpeningNodeCount(0);
  const scanMs=fastRef.current?BOARD_SCAN_MS.fast:BOARD_SCAN_MS.normal;
  const scanTotal=boardScanTotalMs(fastRef.current);
  setBoardScanTone('open');setBoardScan(true);
  later(()=>setBoardScan(false),scanTotal);
  // Open nodes only after the board scan finishes (scan + staggered reveals).
  [scanTotal+100,scanTotal+900,scanTotal+1700].forEach((delay,index)=>later(()=>setOpeningNodeCount(index+1),delay));
  setCycleStart({vp:snapshot.players[0].totalVP,integrity:snapshot.players[0].servers.primary+snapshot.players[0].servers.backup});setAcquired({});
  setDealing(true);setBusy(true);resolvingRef.current=true;
  setNotice(`${snapshot.players[0].hand.length} cards drawn.`);
  setArrivals(snapshot.players[0].hand.map(card=>card.id));later(()=>setArrivals([]),1100);
  setCashed([]);setClosedNodes([]);setCollapseNode(null);setAwardNode(null);setSelectionNode(null);
  later(()=>{setDealing(false);if(client.current?.pendingCount){pump();return;}setBusy(false);resolvingRef.current=false;setNotice(`${snapshot.players[0].hand.length} cards dealt.`);},scanTotal+2100);
 }
 async function start(){if(!priority||!boardReady||contentLoading)return;setContentLoading(true);setContentError('');try{const gameId=`game-${Date.now().toString(36)}`;const assigned=await reserveHumanStudy(gameId);const picked=resolveOpponent(opponents,assigned?.opponent??opponent,tier);const agent=picked?.personality??assigned?.opponent??opponent;const [snapshot,brief]=await Promise.all([loadGameContent(),loadStrategist(agent)]);setContent(snapshot);const published=resolveOpponent(snapshot.opponents,agent,tier);const character=faceNameFor(agent);const session=createSession({carryover:true,priorityPreference:priority,random:assigned?seededRandom(assigned.seed):Math.random,draftRandom:assigned?seededRandom(assigned.seed^0x27d4eb2d):undefined,skillRandom:assigned?seededRandom(assigned.seed^0x5bd1e995):undefined,serverVP:setup.serverVP,serverPower:setup.serverPower,lastCycle:setup.lastCycle,noLocations:setup.noLocations,noCircuitRewards:!setup.circuitRewards,noTrailingRewards:!setup.trailingRewards,noRuntimeHacks:!setup.runtimeHacks,midCycleDraw:true,tenCardDraft:false,draftSeconds:setup.draftSeconds,choiceSeconds:50,...playEndGameRules(setup),nodeWinVP:setup.nodeWinVP,nodePowerVPTiers:setup.nodePowerVPTiers,draftToDrawTop:setup.draftToDrawTop,strategicMarket:true,evaluationContent:true,content:snapshot,strategy:assigned?.profile??(brief&&!brief.disabled?brief.profile:published?.profile),...(assigned||!published?{}:{seatTiers:{1:published.tier}}),strategyExperiment:assigned?null:brief?.experiment?.id??null,recordDecisions:true,seatNames:[savedPlayerName().trim()||'You',character]});client.current=new LocalClient(session,[savedPlayerName().trim()||'You',character]);logGame.current=`game-${new Date().toISOString().replace(/[:.]/g,'-')}`;strategistGame.current=brief?gameId:null;strategistAgent.current=agent;strategistActive.current=!!brief&&!brief.disabled;humanStudy.current=assigned;setStudySession(assigned);setSeatAvatars([localSeatAvatar(snapshot.cards),opponentSeatAvatar(agent)]);setView(session.view());showOpening(session.view());}catch(error){setContentError(error instanceof Error?error.message:'Content unavailable.');}finally{setContentLoading(false);}}
 /** Runs one command on either client; the continuation is immediate for a local table and follows the ack online. */
 function act(action:()=>RuntimeEvent|void|null|Promise<RuntimeEvent|void|null>,after?:()=>void,failed?:()=>void){
  attempt(action,event=>{if(event){record(event);setNotice(isNoTargetEvent(event)?unmetEffectNotice(event):event.text);}const snapshot=client.current?.view();if(snapshot){setView(snapshot);if(event?.kind==='cycle')showOpening(snapshot);}after?.();kick();},error=>{setNotice(error instanceof Error?error.message:'Action unavailable.');failed?.();kick();});
 }
 function acquire(pileId:string){
  if(!client.current||busy)return;
  attempt(()=>client.current!.buy(pileId),event=>{record(event);setNotice(event.text);setView(client.current!.view()!);setAcquired(previous=>({...previous,[pileId]:{at:Date.now(),count:(previous[pileId]?.count??0)+1}}));kick();},error=>{setNotice(error instanceof Error?error.message:'Acquisition unavailable.');kick();});
 }
 function claimPrivilege(){
  if(!client.current||resolvingRef.current)return;
  resolvingRef.current=true;
  attempt(()=>client.current!.claimCircuitReward(),event=>{const next=client.current!.view()!;setBusy(true);setActive(event);record(event);setNotice(isNoTargetEvent(event)?unmetEffectNotice(event):event.text);const duration=eventTime(event,fastRef.current);later(()=>setView(next),duration*.6);later(()=>{if(client.current?.pendingCount)pump();else{setActive(null);setBusy(false);resolvingRef.current=false;}},duration);},error=>{resolvingRef.current=false;setNotice(error instanceof Error?error.message:'Privilege unavailable.');});
 }
 function choose(selection:string|readonly string[]){
  if(!client.current||resolvingRef.current)return;
  const before=client.current.view()!;resolvingRef.current=true;
  attempt(()=>client.current!.choose(selection),event=>{setNotice(isNoTargetEvent(event)?unmetEffectNotice(event):event.text);setBusy(true);presentResolved(before,{event,view:client.current!.view()!});},error=>{resolvingRef.current=false;setNotice(error instanceof Error?error.message:'Choice unavailable.');});
 }
 function endTurn(){
  if(!client.current||resolvingRef.current)return;
  resolvingRef.current=true;setSelected(null);
  act(()=>client.current!.endTurn(),()=>{if(client.current?.pendingCount){setBusy(true);later(pump,400);}else resolvingRef.current=false;},()=>{resolvingRef.current=false;});
 }
 function undoPlanning(all:boolean){
  if(!client.current||busy||resolvingRef.current)return;
  setSelected(null);setDragged(null);setHoveredNode(null);isDragging.current=false;
  act(()=>all?client.current!.undoAllPlanning():client.current!.undoLastPlanning());
 }
 function addTestCard(id:string,owner:0|1){
  if(!client.current?.addEvaluationCard||busy||resolvingRef.current)return false;
  try{
   const before=client.current.view()!;
   const event=client.current.addEvaluationCard(id,owner);
   resolvingRef.current=true;setBusy(true);
   presentResolved(before,{event,view:client.current.view()!});
   return true;
  }catch(error){setNotice(error instanceof Error?error.message:'Test card unavailable.');return false;}
 }
 /** The online seat: one client for the lobby and the game, subscribed for pushed events, snapshots and presence. */
 function onlineClient(){
  if(online.current)return online.current;
  const next=new OnlineClient();
  online.current=next;
  next.onLobby(state=>{setLobby(state);void platform().store.setPresence(presenceText(state,next.view()?.cycle));if(state.pack&&state.pack.hash!==serverPack.current){serverPack.current=state.pack.hash;resolvePack(state.pack,next.url).then(pack=>{if(pack&&online.current===next){setContent(pack.compiled);record({id:-Date.now(),kind:'cycle',text:`Content pack ${pack.hash.slice(0,8)} (${pack.source}) loaded to match the server.`});}}).catch(error=>setNotice(error instanceof Error?error.message:'The server\'s content pack could not be loaded.'));}});
  next.subscribe(change=>{
   if(change.kind==='pending'){kick();return;}
   if(change.kind==='timers'){
    const urgent=next.takeUrgentChoice(event=>quiet(event)?0:eventTime(event,fastRef.current));
    if(urgent){
     timers.current.forEach(clearTimeout);timers.current=[];
     resolvingRef.current=false;isDragging.current=false;setBusy(false);setActive(null);setView(urgent);
     setDealing(false);setArrivals([]);setCashFlight(null);setBankArrivals([]);setBoardScan(false);setRuntimeHack(null);
    }else if(next.view()&&!resolvingRef.current)setView(next.view());
    return;
   }
   if(change.kind==='gameOver'){const {result,seat,mode}=next.lobby;if(result&&seat!==null)awardAchievements(platform(),result,seat,mode);return;}
   if(change.kind==='snapshot'){
    const snapshot=next.view()!;const opening=!client.current&&snapshot.cycle===1&&snapshot.turn===1&&snapshot.phase==='runtime';
    client.current=next;logGame.current=null;strategistGame.current=null;setHistory(change.log);setView(snapshot);setOpponentAway(false);
    const mine=localSeatAvatar(content.cards);
    setSeatAvatars([mine,pickOtherFace(content.cards,mine)]);
    if(opening)showOpening(snapshot);else{setCycleStart({vp:snapshot.players[0].totalVP,integrity:snapshot.players[0].servers.primary+snapshot.players[0].servers.backup});setNotice('Back at the table.');kick();}
    return;
   }
   if(change.kind==='presence'&&change.seat===1){setOpponentAway(!change.connected);setNotice(change.connected?`${next.seatNames?.[1]??'Opponent'} is back.`:`${next.seatNames?.[1]??'Opponent'} disconnected · waiting up to 20 s.`);return;}
   if(change.kind==='connection'){if(change.state==='reconnecting')setNotice('Connection lost · reconnecting…');return;}
   if(change.kind==='error'){setNotice(change.message);return;}
  });
  return next;
 }
 const roomRules=()=>({turnSeconds:setup.turnSeconds??0,draftSeconds:setup.draftSeconds??0,choiceSeconds:50,noLocations:setup.noLocations,noCircuitRewards:!setup.circuitRewards,noTrailingRewards:!setup.trailingRewards,noRuntimeHacks:!setup.runtimeHacks,midCycleDraw:true,tenCardDraft:false,...playEndGameRules(setup),nodeWinVP:setup.nodeWinVP,nodePowerVPTiers:setup.nodePowerVPTiers,draftToDrawTop:setup.draftToDrawTop,serverVP:{...setup.serverVP},serverPower:{...setup.serverPower},lastCycle:setup.lastCycle});
 const createOnline=(mode:RoomMode,name:string)=>{if(mode!=='pvp')return;void onlineClient().createRoom('pvp',name,roomRules()).catch(()=>undefined);};
 const quickMatch=(name:string)=>{void onlineClient().quickMatch(name,roomRules()).catch(()=>undefined);};
 const cancelQuickMatch=()=>{online.current?.cancelQuickMatch();};
 const joinOnline=(code:string,name:string)=>{void onlineClient().joinRoom(code,name).catch(()=>undefined);};
 const resumeOnline=(saved:SavedSeat)=>{void onlineClient().resume(saved).catch(()=>undefined);};
 function leaveTable(){
  if(client.current?.mode==='online'||lobby?.status==='waiting'||lobby?.status==='queued')online.current?.leave();
  client.current?.close();client.current=null;setOpponentAway(false);
 }
 function legal(node:number,card=dragged){if(!view||!card)return 'Select a card.';if(busy||view.phase!=='runtime')return 'Wait for Runtime.';return canDeploy(card,view.turn,node,view.nodes[node].cards[0].length,view.playableNodes)??(view.playBlockedNodes?.includes(node)?BLOCKAID_REASON:null);}
 function relocateLegal(node:number,card=dragged){
  if(!view||!card)return 'Select a card.';
  if(busy||view.phase!=='runtime')return 'Wait for Runtime.';
  if(!view.movableCardIds.includes(card.id))return 'This card cannot move now.';
  const current=view.nodes.findIndex(entry=>entry.cards[0].some(placement=>!('hidden'in placement.card)&&placement.card.id===card.id));
  if(current<0)return 'Card is not on the board.';
  if(current===node)return 'Choose a different Node.';
  if(view.playableNodes&&!view.playableNodes.includes(node))return 'That Node is out of play.';
  if(!view.openNodes.includes(node))return 'That Node is sealed.';
  if(!(view.moveDestinations?.[card.id]??[]).includes(node))return 'That Node is full.';
  return null;
 }
 function deploy(node:number,card=dragged,origin?:CardOrigin){
  if(!card||!client.current||resolvingRef.current)return;
  const reason=legal(node,card);if(reason){setNotice(reason);setDragged(null);return;}
  const source=document.querySelector(`[data-card-id="${CSS.escape(card.id)}"]`),target=document.querySelector(`[data-node-drop="${node}"]`);
  setDragged(null);setSelected(null);
  if((!source&&!origin)||!target){act(()=>client.current!.deploy(card.id,node));return;}
  const a=origin??source!.getBoundingClientRect(),b=target.getBoundingClientRect(),slot=view!.nodes[node].cards[0].length,scale=b.width/124;
  const x=b.x+b.width/2+(slot%2?27:-27)*scale,y=b.y+b.height/2+(slot<2?-27.5:27.5)*scale;
  resolvingRef.current=true;isDragging.current=true;setBusy(true);
  setFlight({card,x:a.x,y:a.y,w:a.width,h:a.height,dx:x-a.x-a.width/2,dy:y-a.y-a.height/2,scale:46*scale/a.width,angle:origin?.angle??0,release:origin?.release});
  const land=()=>{setFlight(null);setBusy(false);resolvingRef.current=false;isDragging.current=false;};
  later(()=>act(()=>client.current!.deploy(card.id,node),land,land),FLIGHT_MS);
 }
 function relocate(node:number,card=dragged,origin?:CardOrigin){
  if(!card||!client.current||resolvingRef.current)return;
  const reason=relocateLegal(node,card);if(reason){setNotice(reason);setDragged(null);return;}
  setDragged(null);setSelected(null);
  attempt(()=>client.current!.relocateCard(card.id,node),event=>{record(event);setView(client.current!.view()!);setNotice(event.text);if(origin)glideRelocated(node,card,origin);kick();},error=>setNotice(error instanceof Error?error.message:'That card cannot move.'));
 }
 /** The board commits through its own renderer, so wait for the card to mount in its new Node, then glide it in from the drop point. */
 function glideRelocated(node:number,card:Card,origin:CardOrigin){
  // It is already face up, so skip the reveal flip.
  const glide=(frames:number)=>requestAnimationFrame(()=>{
   const landed=document.querySelector<HTMLElement>(`[data-node-drop="${node}"] .field-card[data-card-id="${CSS.escape(card.id)}"]`);
   landed?.getAnimations().forEach(animation=>{if((animation as CSSAnimation).animationName==='card-reveal')animation.finish();});
   const rect=landed?.getBoundingClientRect();
   if(!landed||!rect?.width||!landed.offsetWidth){if(frames>0)glide(frames-1);return;}
   const k=rect.width/landed.offsetWidth;
   const dx=(origin.x+origin.width/2-rect.x-rect.width/2)/k,dy=(origin.y+origin.height/2-rect.y-rect.height/2)/k;
   const release=origin.release;
   if(!release){landed.animate([{translate:`${dx}px ${dy}px`,zIndex:20},{translate:'0 0',zIndex:20}],{duration:1});return;}
   // Spring from the drop point in the board's own (scaled) units, swinging in the plane as it settles.
   landed.style.zIndex='20';
   springRelease({...release,velocity:{x:release.velocity.x/k,y:release.velocity.y/k}},{x:dx,y:dy},{x:0,y:0},({x,y,tilt})=>{
    landed.style.translate=`${x}px ${y}px`;landed.style.rotate=`${tilt.rz.toFixed(2)}deg`;
   },()=>{landed.style.removeProperty('translate');landed.style.removeProperty('rotate');landed.style.removeProperty('z-index');});
  });
  glide(20);
 }
 const beginCardDrag=useCardPointerDrag({
  enabled:!!view&&view.phase==='runtime'&&!busy,
  onStart:card=>{isDragging.current=true;setSelected(null);setDragged(card);},
  onHover:setHoveredNode,
  onEnd:()=>{setDragged(null);setHoveredNode(null);later(()=>{if(!resolvingRef.current){isDragging.current=false;kick();}},80);},
  onDrop:(node,card,origin)=>deploy(node,card,origin),
  canDrop:(node,card)=>!legal(node,card),
 });
 const beginFieldDrag=useCardPointerDrag({
  enabled:!!view&&view.phase==='runtime'&&!busy,
  onStart:card=>{isDragging.current=true;setSelected(null);setDragged(card);},
  onHover:setHoveredNode,
  onEnd:()=>{setDragged(null);setHoveredNode(null);later(()=>{if(!resolvingRef.current){isDragging.current=false;kick();}},80);},
  onDrop:(node,card,origin)=>relocate(node,card,origin),
  canDrop:(node,card)=>!relocateLegal(node,card),
 });
 const movable=new Set(view?.movableCardIds??[]);
 const silenced=new Set(view?.silencedCardIds??[]);
 const activatable=new Set(view?.activatableCardIds??[]);
 const activated=new Set(view?.activatedCardIds??[]);
 const destroyPreview=dragged&&view?.players[0].hand.some(card=>card.id===dragged.id)?destroyPreviewIds(view,dragged,hoveredNode):undefined;
 const nodes:BoardNode[]=view?view.nodes.map((n,i)=>({
  cards:n.cards.map((cards,side)=>cards.map(p=>({id:p.card.id,card:'hidden'in p.card?undefined:p.card,revealed:p.revealed,planned:view.planningCardIds.includes(p.card.id),movable:side===0&&!('hidden'in p.card)&&movable.has(p.card.id),silenced:silenced.has(p.card.id),activatable:side===0&&activatable.has(p.card.id),activated:activated.has(p.card.id)}))) as BoardNode['cards'],
  powers:n.powers,
  holograms:[
   n.holograms.filter(h=>h.owner===0).map(h=>({id:h.id,card:h.card,revealed:true,hologram:true})),
   n.holograms.filter(h=>h.owner===1).map(h=>({id:h.id,card:h.card,revealed:true,hologram:true})),
  ] as [BoardCard[],BoardCard[]],
  weight:view.weights[i],title:n.location?.name??'Location pending',text:n.location?.rule??'No approved Location content',reward:n.location?.reward,
 })):blankNodes;
 // Middle-three mode: Nodes 1 and 5 stay visually closed (shutters, lanes, plates) for the whole game.
 const boardClosedNodes=view?[...new Set([...closedNodes,...[0,1,2,3,4].filter(node=>!view.playableNodes.includes(node))])]:closedNodes;
 // v3: Crypto wallet HUD is hidden; Crypto cards stay in the hand fan until Draft resolves them into spendable Crypto.
 const local=view?.players[0]; const fieldHand=local?.hand.filter(card=>!cashed.includes(card.id))??[];
 const phase=view?.phase??'setup';
 // Session end: cyan sweep, then (on Server kills) a 3s center banner, then singularity, then results.
 const runEndSequence=useCallback((serverKill:boolean)=>{
  const scanTotal=boardScanTotalMs(fastRef.current);
  const reduced=typeof window!=='undefined'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const bannerMs=serverKill?(reduced?400:3000):0;
  setBoardScanTone('end');setBoardScan(true);setServerKillBanner(false);
  // Non-kill endings keep a short gap after the sweep; Server kills hold the banner first.
  const collapseAt=scanTotal+(serverKill?bannerMs:450);
  const ids=[
   window.setTimeout(()=>{setBoardScan(false);if(serverKill)setServerKillBanner(true);},scanTotal),
   window.setTimeout(()=>{setServerKillBanner(false);setCollapsing(true);},collapseAt),
   window.setTimeout(()=>setEnded(true),collapseAt+SINGULARITY_MS.open+SINGULARITY_MS.hold),
  ];
  return()=>ids.forEach(clearTimeout);
 },[]);
 useEffect(()=>{
  if(phase!=='gameover'){setCollapsing(false);setEnded(false);setTallied(false);setServerKillBanner(false);return;}
  const serverKill=/Both Servers destroyed/i.test(view?.endedReason??'');
  return runEndSequence(serverKill);
 },[phase,view?.endedReason,runEndSequence]);
 // The opponent agent takes notes after every Draft and debriefs once the session ends.
 useEffect(()=>{
  const id=strategistGame.current;
  const report=client.current?.matchReport();
  if(!id||!report||!view)return;
  if(view.phase==='gameover'){strategistGame.current=null;void reportGame(id,report,strategistAgent.current,humanStudy.current);return;}
  if(view.cycle>1&&strategistActive.current)reportCycle(id,report,strategistAgent.current,humanStudy.current);
 },[view?.cycle,view?.phase==='gameover']);
 // Lookdev handle: `__endSession()` plays the closing beat without finishing a session.
 useEffect(()=>{
  if(!(import.meta as ImportMeta&{env?:{DEV?:boolean}}).env?.DEV)return;
  const w=window as unknown as {__endSession?:()=>void};
  w.__endSession=()=>{runEndSequence(true);};
  return()=>{delete w.__endSession;};
 },[runEndSequence]);
 const destroyedCount=view?view.players[0].destroyed.length+view.players[1].destroyed.length:0;
 const pendingChoice=view?.choice&&view.choice.owner===0&&!busy?view.choice:null;
 const pileChoice=pendingChoice?.zone==='trash'||pendingChoice?.zone==='discard'?pendingChoice:null;
 const drawerZone=pileChoice?.zone??drawer;
 const discardOwner=(pileChoice?.zone==='discard'?(pileChoice.zoneOwner??pileChoice.owner):browseDiscardOwner) as 0|1;
 const selectableNodes=pendingChoice?choiceNodes(pendingChoice):[];
 const [transferHover,setTransferHover]=useState<string|null>(null);
 useEffect(()=>setTransferHover(null),[pendingChoice?.id]);
 const {view:transferView,drag:transferDrag}=useTransferDrag(pileChoice?undefined:pendingChoice?.transfer,pendingChoice?.id,id=>choose(id),transferHover);
 const chooseNode=(node:number)=>{const option=pendingChoice?.options.find(entry=>entry.node===node);if(option)choose(option.id);};
 const circuitLanded=active?.kind==='circuit';
 const globalEvent=active&&(active.kind==='gameover'||circuitLanded||(active.kind==='collapse'&&active.text.startsWith('Wave Collapse')));
 const seconds=view?.draftEndsAt?Math.max(0,Math.ceil((view.draftEndsAt-now)/1000)):0;
 // Stay mounted for the whole Draft phase — toggling on `busy` remounted the overlay on every buy.
 const draftOpen=phase==='draft';
 useEffect(()=>{
  if(view?.phase!=='draft'||busy||resolvingRef.current||!client.current)return;
  const event=client.current.tickDraft(now);
  if(!event)return;
  record(event);const snapshot=client.current.view()!;setView(snapshot);
  if(event.kind==='cycle'){setNotice(event.text);showOpening(snapshot);}
 },[now,view?.phase,view?.draftEnded,busy]);
 // Local choice deadline: auto-pick when endsAt elapses (online uses the room timer).
 useEffect(()=>{
  const open=view?.choice;
  if(!open?.endsAt||open.mode==='peek'||busy||resolvingRef.current||!client.current)return;
  if(client.current.mode==='online')return;
  if(now<open.endsAt)return;
  if(resolvingRef.current)return;
  resolvingRef.current=true;
  attempt(()=>(client.current as LocalClient).resolveChoiceTimeout(),event=>{setNotice(isNoTargetEvent(event)?unmetEffectNotice(event):event.text);setBusy(true);presentResolved(client.current!.view()??undefined,{event,view:client.current!.view()!});},()=>{resolvingRef.current=false;});
 },[now,view?.choice?.id,view?.choice?.endsAt,busy]);
 // Waiting seat toast while the enemy owns a pending choice.
 useEffect(()=>{
  if(!view?.choice||view.choice.owner===0||busy)return;
  setNotice('Your enemy is making a decision.');
 },[view?.choice?.id,view?.choice?.owner,busy]);
 const playerColors=useMemo(()=>resolveColorTheme(colorTheme),[colorTheme]);
 const cardBackUrls=useMemo<PerPlayer<string>>(()=>[cardBackSrc(cardBacks[0],playerColors[0]),cardBackSrc(cardBacks[1],playerColors[1])],[cardBacks,playerColors]);
 useEffect(()=>saveColorTheme(colorTheme),[colorTheme]);
 useEffect(()=>saveLanePatterns(lanePatterns),[lanePatterns]);
 useEffect(()=>saveServerStyles(serverStyles),[serverStyles]);
 useEffect(()=>saveCardBacks(cardBacks),[cardBacks]);
 useEffect(()=>saveBoardStyle(boardStyle),[boardStyle]);
 useEffect(()=>saveNeonSurface(neonSurface),[neonSurface]);
 useEffect(()=>saveBackgroundChoice(backgroundChoice),[backgroundChoice]);
 useEffect(()=>saveQualityPreference(qualityPreference),[qualityPreference]);
 useEffect(()=>saveAutoQuality(autoQuality),[autoQuality]);
 const pileCounts=(owner:0|1)=>({deck:view?.players[owner].draw.length??5,hand:view?.players[owner].hand.length??5,discard:view?.players[owner].discard.length??0});
 const hudAnchors:NonNullable<React.ComponentProps<typeof BoardScene>['hudAnchors']>=[
 {id:'opponent-console',position:[0,.52,-4.6],content:<div className='opponent-console' style={{'--console-accent':playerColors[1].accent} as CSSProperties}><small className={`reveal-priority ${view?.priority===1?'active':''}`}><i aria-hidden='true'/>REVEAL PRIORITY</small><Resources owner={1} crypto={view?.players[1].wallet??0} vp={view?.players[1].totalVP??0} avatar={seatAvatars[1]}/>{opponentDraw>0&&<div className='opponent-arrivals' aria-label={`Opponent draws ${opponentDraw} cards`}>{Array.from({length:opponentDraw},(_,i)=><img key={i} style={{'--arrival-delay':`${i*100}ms`} as CSSProperties} src={cardBackUrls[1]} alt='Face-down drawn card'/>)}</div>}</div>},
 {id:'local-console',position:[0,.52,4.6],content:<div className='local-console' style={{'--console-accent':playerColors[0].accent} as CSSProperties}><small className={`reveal-priority ${view?.priority===0?'active':''}`}><i aria-hidden='true'/>REVEAL PRIORITY</small><Resources owner={0} crypto={local?.wallet??0} vp={local?.totalVP??0} avatar={seatAvatars[0]}/></div>},
 ...([1,0] as const).flatMap(owner=>(['backup','primary'] as const).map(target=>({id:`server-${owner}-${target}`,position:[target==='backup'?-SERVER_X:SERVER_X,.35,serverZ(owner,boardStyle==='neon')] as [number,number,number],content:<Server owner={owner} target={target} color={playerColors[owner]} value={view?.players[owner].servers[target]??setup.serverPower[target]} max={view?.serverPower?.[target]??setup.serverPower[target]} vp={view?.serverVP?.[target]??setup.serverVP[target]} active={active?.target===target&&active.targetOwner===owner?active:null} duration={active?eventTime(active,fast):1500}/>}))),
 ...([1,0] as const).map(owner=>({id:`duration-${owner}`,position:[BANK_BAY_X,-.02,owner?-BANK_BAY_Z-FAR_BANK_LIFT:BANK_BAY_Z+NEAR_BANK_DROP] as [number,number,number],content:<div className={`bank-dock ${owner?'far':'near'}`}><Duration owner={owner} color={playerColors[owner]} cycle={view?.cycle??1} entries={view?.players[owner].bank??[]} activeCard={active?.cardId} activeEvent={active?.id} arriving={bankArrivals} inspect={setSelected}/><Piles owner={owner} counts={pileCounts(owner)} discardOpen={drawerZone==='discard'&&discardOwner===owner} onDiscard={()=>{if(pileChoice)return;setBrowseDiscardOwner(owner);setDrawer(current=>current==='discard'&&browseDiscardOwner===owner?null:'discard');}}/></div>})),
 {id:'undo-planning',position:[BANK_BAY_X,-.02,BANK_BAY_Z+NEAR_BANK_FORMER_DROP-BOARD_DROP],content:<div className='undo-dock'><div className='undo-split' role='group' aria-label='Undo planning'><button className='undo-planning undo-last' title='Undo the last action' disabled={!view?.canUndoPlanning||busy} onClick={()=>undoPlanning(false)}><Icon name='undo'/>Undo</button><button className='undo-planning undo-all' title='Undo all actions this turn' aria-label='Undo all actions' disabled={!view?.canUndoPlanning||busy} onClick={()=>undoPlanning(true)}>All</button></div></div>},
 ...(view?[{id:'zone-buttons',position:ZONE_BUTTONS_POSITION,content:<ZoneButtons trash={view.trash.length} destroyed={destroyedCount} open={drawerZone==='trash'||drawerZone==='destroyed'?drawerZone:null} toggle={zone=>setDrawer(current=>current===zone?null:zone)}/>},
  {id:'log-button',position:LOG_BUTTON_POSITION,content:<LogButton open={panel==='log'} toggle={()=>setPanel(current=>current==='log'?null:'log')}/>}]:[]),
 ];
 return <main className='app' data-input={platform().input} data-event-id={active?.id} data-event-kind={active?.kind} data-event-stage={active?.stage} data-event-node={active?.node}>
  <header className='topline'><div className='brand'><span>0</span>UROBOROS<small>THE CIRCUIT & THE SERPENT</small></div><div className='phase-stack'><div className='phase-label'>{view?`CYCLE ${String(view.cycle).padStart(2,'0')} / ${phase==='runtime'?`RUNTIME ${view.turn} OF 3`:phase.toUpperCase()}`:<span className='phase-landing'>War Of The Dark Arts<br/>On The Dark Web</span>}</div>{view&&<div className='cycle-track' aria-label='Cycle progress'>{['Turn 1','Turn 2','Turn 3','Collapse','Draft'].map((label,index)=>{const step=phase==='draft'?4:phase==='collapse'?3:view.turn-1;return <span key={label} className={index===step?'current':index<step?'complete':''} aria-current={index===step?'step':undefined}><i/>{label}{label==='Collapse'&&phase==='collapse'&&active?.node!==undefined&&<b className='cycle-step-detail'>{active.kind==='circuit'&&!circuitLanded?'CIRCUIT SELECTION':`N${active.node+1} / N5`}</b>}</span>;})}</div>}</div><nav>{!view&&<LandingSignIn/>}{view&&musicOn&&<MusicPlayer playing/>}{view&&<div className='settings-cluster'><button className='settings-toggle' aria-haspopup='true' aria-expanded={settingsOpen} onClick={()=>setSettingsOpen(open=>!open)}>Settings</button>{settingsOpen&&<><span className='settings-scrim' onClick={()=>setSettingsOpen(false)}/><div className='settings-popover' aria-label='Session settings'><div className='settings-tabs' role='tablist'>{SETTINGS_TABS.map(tab=><button key={tab.id} type='button' role='tab' aria-selected={settingsTab===tab.id} onClick={()=>setSettingsTab(tab.id)}>{tab.label}</button>)}</div>
   {settingsTab==='players'&&<div className='settings-panel' role='tabpanel' aria-label='Players'><div className='player-tabs' role='tablist' aria-label='Player'>{([0,1] as const).map(owner=><button key={owner} type='button' role='tab' aria-selected={playerTab===owner} style={{'--swatch':playerColors[owner].accent} as CSSProperties} onClick={()=>setPlayerTab(owner)}><i aria-hidden='true'/>Player {owner+1}<small>{owner?'Opponent':'You'}</small></button>)}</div><PlayerSettings key={playerTab} owner={playerTab} colors={colorTheme} setColors={setColorTheme} lanes={lanePatterns} setLanes={setLanePatterns} servers={serverStyles} setServers={setServerStyles} backs={cardBacks} setBacks={setCardBacks}/></div>}
   {settingsTab==='board'&&<div className='settings-panel' role='tabpanel' aria-label='Board'><span className='bg-picker' role='group' aria-label='Floor background'><small>Background</small><button type='button' className='bg-picker-btn' aria-label='Previous floor background' onClick={()=>setBackgroundChoice(choice=>stepBackground(choice,-1))}>‹</button><span className='bg-picker-label'>{boardBackgroundLabel(floorBackground)}</span><button type='button' className='bg-picker-btn' aria-label='Next floor background' onClick={()=>setBackgroundChoice(choice=>stepBackground(choice,1))}>›</button></span><BoardStylePicker value={boardStyle} onChange={setBoardStyle}/>{boardStyle==='neon'&&<OptionPicker className='neon-surface-picker' label='Surface' name='Neon table surface' options={NEON_SURFACES} value={neonSurface} onChange={setNeonSurface}/>}<OptionPicker label='Lighting' name='Lighting' options={LIGHTING_MODES} value={lightingMode} onChange={mode=>setBackgroundChoice(choice=>({...choice,mode}))}/><OptionPicker label='Graphics' name='Graphics quality' options={qualityOptions(qualityPreference==='auto'?autoQuality:null)} value={qualityPreference} onChange={setQualityPreference}/><BoardLightSliders/></div>}
   {settingsTab==='general'&&<div className='settings-panel' role='tabpanel' aria-label='General'><button onClick={()=>{setSettingsOpen(false);setCatalogOpen(true);}}>The Card Gallery</button><button onClick={()=>{setSettingsOpen(false);setPanel('practice');}}>Evaluation build</button><button aria-pressed={fast} disabled={busy} onClick={()=>setFast(!fast)}>{fast?'Fast':'Normal'} pace</button><button aria-pressed={videoSound} onClick={()=>setVideoSound(on=>!on)}>Card video sound: {videoSound?'On':'Off'}</button><button aria-pressed={musicOn} onClick={()=>setMusicOn(on=>!on)}>Music player: {musicOn?'On':'Off'}</button></div>}  </div></>}</div>}</nav></header>
  {view&&studySession&&<div className='astra-study-banner' role='status'><strong>Astra study · Game {studySession.slot}/{studySession.total} · {studySession.arm} · Seed {studySession.seedLabel}</strong><span>{studySession.instruction}</span></div>}
  <section className={`arena ${busy?'resolving':''}`} aria-label='Three-dimensional Circuit board'>
    <BoardScene boardStyle={boardStyle} neonSurface={neonSurface} planning={phase==='runtime'} gameover={collapsing} hudFollow={collapsing&&tallied} winner={view?.winner} playerColors={playerColors} videoSound={videoSound} floorBackground={floorBackground} lightingMode={lightingMode} realLighting={realLighting} quality={qualityLevel} onAutoQuality={qualityPreference==='auto'?setAutoQuality:undefined} lanePatterns={lanePatterns} serverStyles={serverStyles} cardBacks={cardBackUrls} boardScan={boardScan} boardScanTone={boardScanTone} boardScanDuration={fast?BOARD_SCAN_MS.fast:BOARD_SCAN_MS.normal} cycle={view?.cycle??1} closedNodes={boardClosedNodes} collapseNode={collapseNode} awardNode={awardNode} selectionNode={selectionNode} onReady={()=>setBoardReady(true)} openNodes={dealing?(view?.openNodes??[]).slice(0,openingNodeCount):view?.openNodes??[]} servers={[view?.players[0].servers??{...(view?.serverPower??setup.serverPower)},view?.players[1].servers??{...(view?.serverPower??setup.serverPower)}]} serverPower={view?.serverPower??setup.serverPower} hudAnchors={hudAnchors} nodes={nodes} turn={view?.turn??1} phase={phase} priority={view?.priority??0} dragged={dragged} hoveredNode={hoveredNode} destroyPreview={destroyPreview} legal={node=>dragged&&view?.movableCardIds.includes(dragged.id)?relocateLegal(node):legal(node)} drop={node=>dragged&&view?.movableCardIds.includes(dragged.id)?relocate(node):deploy(node)} inspect={c=>!isDragging.current&&setSelected(c)} onLocationInspect={index=>{if(view?.nodes[index].location)setLocationInspect(index);}} onActivate={id=>act(()=>client.current!.activate(id))} onFieldDrag={beginFieldDrag} effect={active&&(active.kind!=='circuit'||circuitLanded)?{...active,player:active.owner,sourceCardId:active.cardId}:null} selectedNode={view?.selectedNode??null} choiceNodes={selectableNodes} chooseNode={chooseNode} transfer={transferView}/>
   <div className='turn-dock'>
    <EndTurnControl key={view?'playing':'setup'} seconds={client.current?.mode==='online'?lobby?.settings?.turnSeconds||null:runtimeSeconds} onConcede={()=>{if(client.current?.mode==='local')act(()=>client.current!.concede());}} cycle={view?.cycle??0} turn={view?.turn??1} enabled={!!view&&!busy&&phase==='runtime'&&!view.turnReady[0]} busy={busy} dealing={dealing} onEnd={endTurn} waiting={view&&phase==='runtime'&&view.turnReady[0]&&!busy?{undo:()=>act(()=>client.current!.undoEndTurn()),opponent:client.current?.seatNames?.[1]??faceNameFor(strategistAgent.current||opponent)}:null}/>
   </div>
   <div ref={handZone} className='hand-zone' data-resource='0-hand' style={handSpan?{left:handSpan.left,right:handSpan.right}:undefined}><div className='hand-instruction'>{dealing?'Five-card deal':fieldHand.length?'Drag to deploy · Click to inspect':phase==='runtime'?'Your hand is empty':'The Circuit is resolving'}</div>{view?.choice&&view.choice.owner===1&&!busy&&<div className='enemy-decision-toast' role='status'>Your enemy is making a decision.</div>}<div className='hand' style={{'--hand-overlap':`${handOverlap(fieldHand.length,handSpan?.room??0,handSpan?.cardWidth??120,handSpan?.cardHeight??168)}px`} as CSSProperties}>{fieldHand.map((card,i)=><button key={card.id} data-card-id={card.id} className={`hand-card ${arrivals.includes(card.id)?'drawing-card':''} ${dragged?.id===card.id||flight?.card.id===card.id?'dragging':''}`} style={{'--angle':`${(i-(fieldHand.length-1)/2)*Math.min(4,20/fieldHand.length)}deg`,'--lift':`${Math.abs(i-(fieldHand.length-1)/2)*5}px`,'--index':i,'--arrival-delay':`${Math.max(0,arrivals.indexOf(card.id))*110}ms`} as CSSProperties} draggable={false} aria-label={`Inspect ${card.name}`} onDragStart={e=>e.preventDefault()} onPointerDown={e=>beginCardDrag(e,card)} onClick={()=>{if(!isDragging.current)setSelected(card);}}><HandCardFace card={card}/></button>)}</div></div>
  </section>
  {cashFlight&&<div className='cash-flight' data-cash-flight={cashFlight.card.id} style={{left:cashFlight.x,top:cashFlight.y,width:cashFlight.w,height:cashFlight.h,'--cash-x':`${cashFlight.dx}px`,'--cash-y':`${cashFlight.dy}px`,'--cash-duration':`${cashFlight.duration*.72}ms`} as CSSProperties}><Icon name='crypto'/><strong>{cashFlight.card.name}</strong><b>+{cashFlight.card.cryptoValue??Number(cashFlight.card.effect.match(/\+(\d+) Crypto/)?.[1]??0)}</b></div>}
  {flight&&<div ref={flightRef} className={`flying-card ${flight.crypto?'crypto-flight':''} ${flight.release?'spring-flight':''}`} style={{left:flight.x,top:flight.y,width:flight.w,height:flight.h,'--flight-x':`${flight.dx}px`,'--flight-y':`${flight.dy}px`,'--flight-scale':flight.scale,'--flight-angle':`${flight.angle??0}deg`} as CSSProperties}><div className='flying-face hand-card flight-face-card'><HandCardFace card={flight.card}/></div><img className='flying-back' src={cardBackUrls[0]} alt=''/></div>}
  {active&&<EffectPath key={`path-${active.id}`} event={active.source==='circuit'&&active.owner===1?{...active,node:view?.selectedNode??undefined}:active} duration={eventTime(active,fast)}/>}
  {(active?.kind==='move'||active?.kind==='morph')&&<CardEffectMotion key={`card-effect-${active.id}`} event={active} duration={eventTime(active,fast)}/>}
  {globalEvent&&<EventMessage key={`global-${active.id}`} event={active}/>}
  {serverKillBanner&&<div className='choice-backdrop event-message server-kill-banner' aria-live='assertive'><section className='choice-dialog event-dialog' role='status'>
    <small>CIRCUIT TRANSMISSION</small>
    <h2>Both servers destroyed</h2>
    <p>The Circuit collapses. The singularity follows.</p>
  </section></div>}
  <footer className='status-bar' hidden={!view}><span className={`status-dot ${opponentAway?'away':''}`}/><span>{notice}</span>{client.current?.mode==='online'&&lobby?.code&&<span className='session-online' data-room-code={lobby.code}>Table {lobby.code}{opponentAway?' · opponent away':''}</span>}<span className='session-policy'>'Control Locations to earn the Circuit'</span></footer>
  {showLogin&&<LoginScreen/>}
  {!view&&!showLogin&&<div className='setup-backdrop'><div className='setup-hero' aria-hidden='true'/><section className='setup-card'><h1>The Circuit<br/><em>&amp; The Serpent</em></h1><CircuitModePicker value={circuitModeOf(setup)} onChange={mode=>changeSetup({...setup,...circuitModeFlags(mode)})} disabled={contentLoading} trailing={<GameConfigure setup={setup} onChange={changeSetup} opponent={opponent} disabled={contentLoading}/>}/><EngagementCard lockOnline={lobby?.status==='queued'||lobby?.status==='waiting'||lobby?.status==='connecting'} online={<OnlineLobby embedded lobby={lobby??IDLE_LOBBY} saved={savedOnlineSeat} turnSeconds={setup.turnSeconds} disabled={!boardReady||contentLoading} onCreate={createOnline} onQuickMatch={quickMatch} onCancelQuickMatch={cancelQuickMatch} onJoin={joinOnline} onResume={resumeOnline} onLeave={leaveTable}/>} ai={<><OpponentFacePicker value={opponent} onChange={chooseOpponent} tier={tier} onTierChange={chooseTier} disabled={contentLoading}/><div className='setup-actions'><button className='primary-button' disabled={!priority||!boardReady||contentLoading||lobby?.status==='waiting'||lobby?.status==='queued'} onClick={start}>{contentLoading?'Loading…':<><Icon name='horror'/><span>Fight the AI</span><span>↗</span></>}</button></div></>}/><button type='button' className='secondary-button setup-gallery-button' onClick={()=>setCatalogOpen(true)}><Icon name='grid'/><span>View the card gallery</span></button>{contentError&&<p role='alert'>{contentError}</p>}</section></div>}
  {draftOpen&&view&&<DraftPanel view={view} busy={busy} now={now} seconds={seconds} acquired={acquired} cycleStart={cycleStart} openZone={drawer} toggleZone={zone=>setDrawer(current=>current===zone?null:zone)} inspect={setSelected} acquire={acquire} claim={claimPrivilege} end={()=>act(()=>client.current!.endDraft())} undo={()=>act(()=>client.current!.undoEndDraft())}/>}
  {locationInspect!==null&&view?.nodes[locationInspect].location&&<div className='modal-backdrop' onClick={()=>setLocationInspect(null)}><section className='location-inspect' role='dialog' aria-modal='true' aria-label={`Inspect Location ${view.nodes[locationInspect].location!.name}`} onClick={event=>event.stopPropagation()}><button className='close' aria-label='Close Location inspect' onClick={()=>setLocationInspect(null)}>×</button><small>NODE {locationInspect+1} · LOCATION</small><h2>{view.nodes[locationInspect].location!.name}</h2><p><LocationText text={view.nodes[locationInspect].location!.rule}/></p><div className='location-inspect-reward'><small>LOCATION REWARD</small><p><LocationText text={view.nodes[locationInspect].location!.reward}/></p></div><footer>Location Rewards resolve here during Wave Collapse. The Circuit Reward is a separate Draft offering.</footer></section></div>}
  {runtimeHack&&<RuntimeHackOverlay event={runtimeHack} playerName={runtimeHack.owner===0?(client.current?.seatNames?.[0]??'You'):(client.current?.seatNames?.[1]??faceNameFor(strategistAgent.current||opponent))} rewardCard={(runtimeHack.rewardCardId?content.cards.find(card=>(card.definitionId??card.id)===runtimeHack.rewardCardId):null)??null} onClaim={claimRuntimeHack}/>}
  {catalogOpen&&<CardCatalog content={content} canTest={!!view&&phase==='runtime'&&!busy&&!view.canUndoPlanning} close={()=>setCatalogOpen(false)} inspect={setSelected} add={addTestCard}/>}
  {selected&&!dragged&&<CardInspectModal card={selected} catalog={content.cards} context={phase==='draft'?'draft':'runtime'} videoSound={videoSound} onVideoSound={setVideoSound} onClose={()=>setSelected(null)} modifierText={modifierText} deploySlot={!busy&&phase==='runtime'&&local?.hand.some(c=>c.id===selected.id)&&selected.type!=='Crypto'?<div className='inspect-deploy'><span>Deploy to Node</span>{[0,1,2,3,4].map(n=><button key={n} disabled={!!legal(n,selected)} title={legal(n,selected)??`Deploy to Node ${n+1}`} onClick={()=>deploy(n,selected)}>{n+1}</button>)}</div>:null}/>}

  {panel==='log'&&<div className='panel-backdrop' onClick={()=>setPanel(null)}><LogDrawer serverPower={view?.serverPower??setup.serverPower} events={history} cycles={client.current?.cycleHistory()??[]} live={view?{cycle:view.cycle,turn:view.turn,phase:view.phase}:null} colors={[playerColors[0].accent,playerColors[1].accent]} names={client.current?.seatNames??[savedPlayerName()||'You',faceNameFor(strategistAgent.current||opponent)]} close={()=>setPanel(null)}/></div>}
  {panel==='practice'&&<div className='panel-backdrop' onClick={()=>setPanel(null)}><aside className='side-panel' onClick={e=>e.stopPropagation()}><button className='close' aria-label='Close panel' onClick={()=>setPanel(null)}>×</button><small>0UROBOROS / EVALUATION SCOPE</small><h2>Evaluation build</h2><p>This session uses a ten-card starter deck, real draw and discard zones, and alternating reveals. Win more Locations to earn the Circuit Reward; equal win counts reward both players.</p><p>Five approved evaluation Locations and three Circuit privileges are enabled. The market includes game Character piles, rotating Draft offers, and VP piles — no Crypto card piles. Spendable Crypto comes from Character effects. New definitions are provisional evaluation content.</p><p>Controlling more Locations earns next reveal priority; ties retain priority.</p><p>The local opponent deploys and purchases using its own cards, Crypto and public board information. Both players compete for shared supply. This is a local evaluation, not online multiplayer.</p></aside></div>}
  {view&&<ZoneDrawer zone={drawerZone} view={view} choice={pileChoice} accent={pileChoice?.targetOwner===undefined?undefined:playerColors[pileChoice.targetOwner].accent} discardOwner={discardOwner} choose={choose} inspect={setSelected} close={()=>setDrawer(null)}/>}
  {pendingChoice&&!pileChoice&&<EffectChoice choice={pendingChoice} choose={choose} transferView={transferView} transferHover={setTransferHover} accent={pendingChoice.targetOwner===undefined?undefined:playerColors[pendingChoice.targetOwner].accent}/>}
  {transferDrag&&transferView&&<TransferBadge drag={transferDrag} amount={transferView.amount}/>}
  {phase==='gameover'&&ended&&!busy&&view&&<GameSummary view={view} colors={playerColors} inspect={setSelected} onTallied={markTallied} restart={()=>{leaveTable();setView(null);setHistory([]);setActive(null);}}/>}
 </main>;
}
function HandCardFace({card}:{card:Card}){return <CardFace card={card}/>;}
function Resources({owner,crypto,vp,avatar}:{owner:number;crypto:number;vp:number;avatar?:SeatAvatar|null}){
 const [labels,setLabels]=useState(false);
 useEffect(()=>{if(!labels)return;const timer=setTimeout(()=>setLabels(false),PILE_TIP_MS);return()=>clearTimeout(timer);},[labels]);
 return <div className='resources' data-labels-open={labels||undefined} onClick={()=>setLabels(true)}>
  <span className='stat-wallet' data-resource={`${owner}-wallet`}>
   <span className='stat-pair'><Icon name='crypto'/><b key={crypto}>{crypto}</b></span>
   <span className='stat-foot'><small>Crypto</small></span>
  </span>
  {avatar&&<span className='stat-avatar' title={avatar.label} aria-label={avatar.label}>
   <span className='stat-avatar-shell'>
    <span className='stat-avatar-frame'><img src={avatar.src} alt='' style={{
     objectPosition:avatar.focus,
     transform:`scale(${avatar.zoom??1.35}) translate(${avatar.x??0}px, ${avatar.y??0}px)`,
    }} draggable={false}/></span>
   </span>
  </span>}
  <span className='stat-vp' data-resource={`${owner}-vp`}>
   <span className='stat-pair'><Icon name='volume'/><b key={vp}>{vp}</b></span>
   <span className='stat-foot'><small>VP</small></span>
  </span>
 </div>;}
const MUSIC_KEY='ouroboros.musicPlayer';
const IDLE_LOBBY:LobbyState={status:'idle',connection:'offline',code:null,seat:null,seats:[null,null],mode:null,settings:null,result:null,error:null,account:null,rating:null,pack:null,queue:null};
const OPPONENT_KEY='ouroboros.opponent';
const TIER_KEY='ouroboros.opponentTier';
type SettingsTab='players'|'board'|'general';
const SETTINGS_TABS:{id:SettingsTab;label:string}[]=[{id:'players',label:'Players'},{id:'board',label:'Board'},{id:'general',label:'General'}];
const LIGHTING_MODES=[{id:'real',label:'Real lighting'},{id:'studio',label:'Studio'}] as const;
/** Auto shows the level it is running at. */
const qualityOptions=(auto:QualityLevel|null):{id:QualityPreference;label:string}[]=>[
 {id:'auto',label:auto?`Auto · ${QUALITY_LABELS[auto]}`:'Auto'},
 ...(['high','medium','low'] as const).map(id=>({id,label:QUALITY_LABELS[id]})),
];
function OptionPicker<T extends string>({label,name,options,value,onChange,className=''}:{label:string;name:string;options:readonly {id:T;label:string}[];value:T;onChange:(id:T)=>void;className?:string}){
 return <div className={`lane-pattern-picker ${className}`} role='radiogroup' aria-label={name}><small>{label}</small><div>{options.map(option=><button key={option.id} type='button' role='radio' aria-checked={value===option.id} onClick={()=>onChange(option.id)}>{option.label}</button>)}</div></div>;
}
type Update<T>=(update:(current:T)=>T)=>void;
/** One player's look on the Players tab: neon colour, lane pattern, Server tubes and card back. */
function PlayerSettings({owner,colors,setColors,lanes,setLanes,servers,setServers,backs,setBacks}:{owner:0|1;colors:ColorTheme;setColors:Update<ColorTheme>;lanes:PerPlayer<LanePattern>;setLanes:Update<PerPlayer<LanePattern>>;servers:PerPlayer<ServerStyle>;setServers:Update<PerPlayer<ServerStyle>>;backs:PerPlayer<CardBackId>;setBacks:Update<PerPlayer<CardBackId>>}){
 const who=`Player ${owner+1}`, color=playerColor(colors[owner]);
 return <section className='player-settings' role='tabpanel' aria-label={who} style={{'--swatch':color.accent} as CSSProperties}>
  <div className='lane-pattern-picker' role='radiogroup' aria-label={`${who} neon color`}><small>Neon color</small><div className='theme-swatches'>{PLAYER_COLOR_IDS.map(choice=>{
   const taken=colorTaken(colors,owner,choice);
   const label=`${who}: ${colorChoiceLabel(choice)}${taken?' (in use by the other player)':''}`;
   return <button type='button' key={choice} role='radio' aria-checked={colors[owner]===choice} aria-label={label} title={label} disabled={taken} className='theme-swatch' data-choice={choice} style={{'--swatch':playerColor(choice).accent} as CSSProperties} onClick={()=>setColors(current=>withPlayerColor(current,owner,choice))}/>;
  })}</div></div>
  <OptionPicker label='Lane pattern' name={`${who} lane pattern`} options={LANE_PATTERNS} value={lanes[owner]} onChange={id=>setLanes(current=>withPlayer(current,owner,id))}/>
  <OptionPicker label='Server tubes' name={`${who} server tubes`} options={SERVER_STYLES} value={servers[owner]} onChange={id=>setServers(current=>withPlayer(current,owner,id))}/>
  <div className='lane-pattern-picker card-back-picker' role='radiogroup' aria-label={`${who} card back`}><small>Card back</small><div>{CARD_BACKS.map(back=><button key={back.id} type='button' role='radio' aria-checked={backs[owner]===back.id} aria-label={`${who}: ${back.label}`} title={back.label} onClick={()=>setBacks(current=>withPlayer(current,owner,back.id))}><img src={cardBackSrc(back.id,color)} alt=''/></button>)}</div></div>
 </section>;
}
function Server({owner,target,color,value,max,vp,active,duration,children}:{owner:number;target:'primary'|'backup';color:PlayerColor;value:number;max:number;vp:number;active:RuntimeEvent|null;duration:number;children?:ReactNode}){return <div data-server={`${owner}-${target}`} style={{'--server-duration':`${duration}ms`,...playerColorVars(color)} as CSSProperties} className={`server ${owner===1?'far':'near'} ${active?`server-${active.kind}`:''} ${value===0?'destroyed':''}`}><div className='server-readout'><small>{`${target.toUpperCase()} • ${vp}VP`}</small><b>{value.toLocaleString()}</b>{children}</div><i role='progressbar' aria-label={`${target} integrity`} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}><em style={{width:`${max>0?Math.min(100,Math.max(0,value/max*100)):0}%`}}/></i>{active&&<span className='server-delta'>{active.kind==='drain'?'−':'+'}{active.amount}</span>}</div>;}
/** Effect Bank entry: slide in, magnetic snap to full bleed, then one lap of light around the slot. The CSS reads these as custom properties. */
const BANK_SLIDE_MS=800, BANK_SNAP_MS=460, BANK_SWEEP_MS=750, BANK_STAGGER_MS=140;
/** How long an entry of `count` cards into one bank runs, lights included; 0 for none. */
const bankEntryMs=(count:number)=>count?BANK_SLIDE_MS+BANK_SNAP_MS+BANK_SWEEP_MS+(count-1)*BANK_STAGGER_MS:0;
/** Card ids that are in each player's bank after an event but were not before it. */
function newlyBanked(before:SessionView,after:SessionView){
 return ([0,1] as const).map(owner=>{
  const held=new Set(before.players[owner].bank.map(entry=>entry.card.id));
  return after.players[owner].bank.filter(entry=>!held.has(entry.card.id)).map(entry=>entry.card.id);
 });
}
function modifierText(modifier:CardModifier,cards:readonly Card[]){
 if(modifier.kind==='authored')return `${modifier.name??'Card mod'}: ${describeMod(modifier,cards)}`;
 const details=builtinMod(modifier.kind,modifier.kind==='powerAuraAtLocation'?modifier.amount??1:undefined);
 return `${details.name}: ${details.text}`;
}

function Duration({owner,color,cycle,entries,activeCard,activeEvent,arriving,inspect}:{owner:0|1;color:PlayerColor;cycle:number;entries:SessionView['players'][0]['bank'];activeCard?:string;activeEvent?:number;arriving:string[];inspect:(card:Card)=>void}){
 const entering=entries.filter(entry=>arriving.includes(entry.card.id)).map(entry=>entry.card.id);
 return <aside className={`duration live-bank ${owner===1?'far':'near'}`} style={playerColorVars(color)} data-owner={owner} data-player-color={color.id} data-bank-count={entries.length}>
  <small>{owner===1?'OPPONENT\'S':'YOUR'} EFFECT BANK</small>
  <div>{Array.from({length:4},(_,index)=>{
   const entry=entries[index];
   if(!entry)return <i className='bank-slot' key={index}/>;
   const remaining=entry.remainingTurns??(entry.expiresCycle===undefined?null:Math.max(0,entry.expiresCycle-cycle+1));
   const effectsLeft=entry.effectsLeft??null;
   const label=`${remaining===null?'permanent':`${remaining} ${entry.remainingTurns!==undefined?'turns':'Cycles'} left`}, ${effectsLeft===null?'effects never run out':`${effectsLeft} ${effectsLeft===1?'effect':'effects'} left to resolve`}`;
   const arrival=entering.indexOf(entry.card.id), resolving=activeCard===entry.card.id;
   const timing={'--bank-delay':`${Math.max(0,arrival)*BANK_STAGGER_MS}ms`,'--bank-slide':`${BANK_SLIDE_MS}ms`,'--bank-snap':`${BANK_SNAP_MS}ms`,'--bank-sweep-ms':`${BANK_SWEEP_MS}ms`} as CSSProperties;
   const foreign=entry.owner!==owner;
   return <button key={entry.card.id} data-card-id={entry.card.id} className={`bank-slot ${foreign?'bank-slot--foreign':''} ${resolving?'active-source':''} ${arrival>=0?'bank-arriving':''}`} style={timing} aria-label={`Inspect ${entry.card.name}, ${label}${foreign?', enemy Duration':''}`} onClick={()=>inspect(entry.card)}>
    <CardFace card={entry.card} compact remainingDuration={remaining??99} bankEffects={effectsLeft}/>
    {arrival>=0&&<i className='bank-sweep after-entry' aria-hidden='true'/>}
    {resolving&&<i className='bank-sweep' key={activeEvent} aria-hidden='true'/>}
   </button>;
  })}</div>
 </aside>;
}
const PILES=[{name:'deck',label:'Draw',icon:'deck'},{name:'hand',label:'Hand',icon:'hand'},{name:'discard',label:'Discard',icon:'discard-pile'}] as const;
type PileCounts=Record<(typeof PILES)[number]['name'],number>;
const PILE_TIP_MS=1600;
/** A deployed card's flight into its slot, after which the Node commits it. */
const FLIGHT_MS=440;
/**
 * The label tooltip shows on hover, and on tap for touch screens, which have no hover.
 * The opponent's Hand is the `1-hand` resource target; the local `0-hand` id already belongs to the hand zone.
 */
function Piles({owner,counts,discardOpen,onDiscard}:{owner:0|1;counts:PileCounts;discardOpen?:boolean;onDiscard?:()=>void}){
 const [tapped,setTapped]=useState<string|null>(null);
 useEffect(()=>{if(!tapped)return;const timer=setTimeout(()=>setTapped(null),PILE_TIP_MS);return()=>clearTimeout(timer);},[tapped]);
 return <div className='pile-row'>{PILES.map(({name,label,icon})=>{
  const openDiscard=name==='discard'&&onDiscard;
  return <button type='button' key={name} className={`pile pile-${name}`} data-resource={name==='hand'&&owner===0?undefined:`${owner}-${name}`} data-tip={label} data-tip-open={tapped===name||undefined} aria-pressed={name==='discard'?discardOpen:undefined} aria-label={`${owner?'Opponent':'Your'} ${label}, ${counts[name]} cards`} onClick={()=>{if(openDiscard)onDiscard();else setTapped(name);}}><Icon name={icon}/><b>{counts[name]}</b></button>;
 })}</div>;
}
