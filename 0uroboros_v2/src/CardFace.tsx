import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { builtinMod } from '@0uroboros/engine/builtinMods';
import { CARD_ART_PLACEHOLDER, cardArtworkPath } from '@0uroboros/engine/cardArtwork';
import { cardPresentation, type CardWithPresentation } from './cardPresentation';
import { servedArtPath } from './depthArt/depthManifest';
import './card-face.css';

/**
 * A clip laid over the art window. Without `loop`, `onEnd` fires when it finishes or fails to play.
 * `playing: false` keeps the clip loaded but hidden on its first frame, so a later start has no load delay.
 */
export type CardArtVideo = { src: string; loop?: boolean; loopDelayMs?: number; sound?: boolean; playing?: boolean; rate?: number; onEnd?: () => void };
export type CardFaceProps = { card: CardWithPresentation; context?: 'runtime' | 'draft' | 'preview'; compact?: boolean; remainingDuration?: number; /** In the Effect Bank: effect steps left to resolve (null = unending); replaces Power. */ bankEffects?: number | null; powerChanging?: boolean; className?: string; movableCue?: boolean; /** Stolen / foreign copy — pink mono like enemy Effect Bank. */ foreign?: boolean; video?: CardArtVideo };

function ArtVideoInner({src,loop=false,loopDelayMs=0,sound=false,playing=true,rate=1,onEnd}:CardArtVideo){
  const ref=useRef<HTMLVideoElement>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const endRef=useRef(onEnd);endRef.current=onEnd;
  const stateRef=useRef({sound,playing,rate});stateRef.current={sound,playing,rate};
  const clearTimer=()=>{if(timer.current!==null){clearTimeout(timer.current);timer.current=null;}};
  const playVideo=(video:HTMLVideoElement)=>{
    const state=stateRef.current;
    video.muted=!state.sound;
    video.playbackRate=state.rate;
    void video.play().catch(()=>{video.muted=true;return video.play();}).catch(()=>endRef.current?.());
  };
  // `muted` is set on the element directly: React does not reliably reflect it, and autoplay depends on it.
  useEffect(()=>{const video=ref.current;if(video)video.muted=!sound;},[sound]);
  useEffect(()=>{
    clearTimer();
    const video=ref.current;if(!video)return;
    if(!playing){video.pause();if(video.currentTime)video.currentTime=0;return;}
    // Sound can be refused without a recent tap; the clip then plays silently rather than not at all.
    playVideo(video);
    return clearTimer;
  },[src,playing,rate]);
  const end=()=>{
    if(!stateRef.current.playing)return;
    if(loop&&loopDelayMs>0){
      clearTimer();
      timer.current=setTimeout(()=>{
        timer.current=null;
        const video=ref.current;
        if(!video||!stateRef.current.playing)return;
        video.currentTime=0;
        playVideo(video);
      },loopDelayMs);
      return;
    }
    endRef.current?.();
  };
  const error=()=>{clearTimer();if(stateRef.current.playing)endRef.current?.();};
  return <video ref={ref} className="cf-art cf-art-video" data-idle={playing?undefined:''} src={src} loop={loop&&loopDelayMs<=0} playsInline preload="auto" aria-hidden="true" onEnded={end} onError={error}/>;
}
const ArtVideo=memo(ArtVideoInner,(before,after)=>before.src===after.src&&before.loop===after.loop&&before.loopDelayMs===after.loopDelayMs&&before.sound===after.sound&&before.playing===after.playing&&before.rate===after.rate&&before.onEnd===after.onEnd);
type TitleFit = { scale: number; truncated: boolean };

/** The name is set at 14px against the template and shrunk to 9px before it ellipsizes. */
const TITLE_MIN_SCALE = 9 / 14;

/**
 * Fit the name to the strip. Both measurements are layout pixels taken in the same space,
 * so the ratio holds no matter what transform scale an ancestor applies to the card.
 */
function useTitleFit(name:string, compact:boolean) {
  const windowRef=useRef<HTMLSpanElement>(null), measureRef=useRef<HTMLSpanElement>(null);
  const [fit,setFit]=useState<TitleFit>({scale:1,truncated:false});
  useLayoutEffect(()=>{
    if(compact)return;
    let active=true;
    const measure=()=>{
      const strip=windowRef.current,sample=measureRef.current;
      if(!strip||!sample||strip.clientWidth<=0||sample.offsetWidth<=0)return;
      // A pixel of slack keeps a name that measures exactly to the edge off the ellipsis.
      const ratio=(strip.clientWidth-1)/sample.offsetWidth;
      const next:TitleFit=ratio>=1?{scale:1,truncated:false}
        :{scale:Math.max(ratio,TITLE_MIN_SCALE),truncated:ratio<TITLE_MIN_SCALE};
      if(active)setFit(current=>Math.abs(current.scale-next.scale)<.005&&current.truncated===next.truncated?current:next);
    };
    measure(); const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
    if(windowRef.current)observer?.observe(windowRef.current);
    if(measureRef.current)observer?.observe(measureRef.current);
    void document.fonts?.ready.then(()=>{if(active)measure()});
    return()=>{active=false;observer?.disconnect()};
  },[name,compact]);
  return{windowRef,measureRef,fit};
}

/** How far the rules panel may close up its leading before the text starts shrinking. */
const KEYWORD_TIERS = 3;

/**
 * Close the rules panel up a step at a time until the tags sit inside it. Overflow is the
 * trigger rather than a row count, because one long clause wrapping inside a single tag
 * overruns the panel just as readily as three short tags on three rows do. Each tier only
 * touches vertical space, so the tags keep their line breaks and the measurement settles
 * instead of oscillating between two layouts. Every step is proportional to the card, so the
 * tier a card settles on holds at every size it is drawn at.
 */
function useKeywordFit(signature:string) {
  const panelRef=useRef<HTMLDivElement>(null);
  const [tier,setTier]=useState(0);
  useLayoutEffect(()=>{setTier(0)},[signature]);
  useLayoutEffect(()=>{
    const panel=panelRef.current;
    if(!panel)return;
    let active=true;
    const measure=()=>{
      if(!active||panel.clientHeight<=0)return;
      // A pixel of slack keeps sub-pixel rounding from provoking a needless tightening.
      if(panel.scrollHeight>panel.clientHeight+1)setTier(current=>current<KEYWORD_TIERS?current+1:current);
    };
    measure(); const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
    observer?.observe(panel);
    void document.fonts?.ready.then(()=>{if(active)measure()});
    return()=>{active=false;observer?.disconnect()};
  },[signature,tier]);
  return{panelRef,tier};
}

/**
 * Split printed rules into the tags the template prints under the name: one tag per sentence,
 * printed as written. Only a full stop ending a sentence splits, so "×1.5" stays whole.
 */
export function effectKeywords(effect:string|undefined):string[]{
  return (effect??'').split(/\.(?=\s|$)/).map(sentence=>sentence.trim()).filter(Boolean);
}

const DURATION_ICONS={infinite:'/assets/Icons/icon-infinite.svg',runtime:'/assets/Icons/icon-turns.svg',cycle:'/assets/Icons/icon-duration.svg'};

export function CardFace({card,context='runtime',compact=false,remainingDuration,bankEffects,powerChanging=false,className='',movableCue=false,foreign=false,video}:CardFaceProps){
  const {style,icon}=cardPresentation(card),{windowRef,measureRef,fit}=useTitleFit(card.name,compact);
  const art=cardArtworkPath(card);
  const duration=card.duration===undefined?undefined:remainingDuration??card.duration,printed=card.basePower;
  const durationKind=card.duration===99?'infinite':card.durationPeriod==='runtime'?'runtime':'cycle';
  const powerState=card.power===undefined||printed===undefined||card.power===printed?'':card.power>printed?'boosted':'reduced';
  const titleStyle={'--cf-title-scale':fit.scale} as CSSProperties;
  const keywords=compact?[]:effectKeywords(card.effect);
  const {panelRef,tier}=useKeywordFit(keywords.join('|'));
  const modifiers=card.modifiers??[];
  const stolen=foreign||card.stolenFrom!==undefined;
  const badges=modifiers.map(modifier=>{
    if(modifier.kind==='authored')return {key:modifier.id,label:modifier.badge??'[MOD]',title:modifier.name??'Card mod'};
    const details=builtinMod(modifier.kind,modifier.kind==='powerAuraAtLocation'?modifier.amount??1:undefined);
    return {key:modifier.id,label:details.badge,title:details.name};
  });
  return <div className={`cf-card${compact?' cf-card--compact':''}${movableCue?' cf-card--movable':''}${stolen?' cf-card--foreign':''}${className?` ${className}`:''}`} data-card-style={style} data-card-context={context} data-movable={movableCue||undefined} data-foreign={stolen||undefined} title={card.name}>
    <div className="cf-body">
      <div className="cf-image-wrap" data-depth-art-src={art} data-depth-intensity={compact?.7:1}>
        <img className="cf-art" src={servedArtPath(art)} alt="" onError={event=>{const current=event.currentTarget.getAttribute('src');event.currentTarget.src=current!==art&&current!==CARD_ART_PLACEHOLDER?art:CARD_ART_PLACEHOLDER}}/>
        {video&&<ArtVideo key={video.src} {...video}/>}
        {badges.length>0&&<div className="cf-modifier-badges" aria-label="Card modifiers">{badges.map(badge=><span className="cf-modifier-badge" key={badge.key} title={badge.title}>{badge.label}</span>)}</div>}
      </div>
      {!compact&&<div className="cf-title-strip"><img className="cf-class-icon" src={icon} alt=""/><span className="cf-title-window" ref={windowRef}><span className="cf-title card-name" data-title-fit={fit.truncated?'truncated':'exact'} title={card.name} style={titleStyle}>{card.name}</span></span><span className="cf-title-measure" ref={measureRef} aria-hidden="true">{card.name}</span></div>}
        {keywords.length>0&&<div className="cf-keywords" ref={panelRef} data-fit={tier}>{keywords.map((keyword,index)=><span className="cf-keyword" key={index}>{keyword}</span>)}</div>}
    </div>
    {duration!==undefined&&bankEffects===undefined&&<span className="cf-duration" data-card-duration={duration} data-duration-period={duration===99?'infinite':card.durationPeriod??'cycle'} aria-label={duration===99?'Permanent':`Duration ${duration} ${card.durationPeriod==='runtime'?'Runtime turns':'Cycles'}`}><img src={DURATION_ICONS[duration===99?'infinite':card.durationPeriod==='runtime'?'runtime':'cycle']} alt=""/>{duration!==99&&<b>{duration}</b>}</span>}
    {bankEffects!==undefined&&<span className="cf-bank-effects" data-effects-left={bankEffects??'infinite'} data-duration-period={durationKind} aria-label={bankEffects===null?'Effects never run out':`${bankEffects} ${bankEffects===1?'effect':'effects'} left to resolve`}><img src={DURATION_ICONS[durationKind]} alt=""/>{bankEffects!==null&&<b>{bankEffects}</b>}</span>}
    {bankEffects===undefined&&card.power!==undefined&&<b className={`cf-power card-power-value${powerState?` ${powerState}`:''}${powerChanging?' power-changing':''}`} data-card-power={card.power} aria-label={`Power ${card.power}${printed!==undefined?`, printed Power ${printed}`:''}`}>{card.power}</b>}
    {context==='draft'&&<span className="cf-cost" data-card-cost={card.cost} aria-label={`Draft cost ${card.cost}`}><b>{card.cost}</b><span className="cf-cost-icon" aria-hidden="true" style={{maskImage:'url(/assets/Icons/icon-crypto.svg)',WebkitMaskImage:'url(/assets/Icons/icon-crypto.svg)'}}/></span>}
    {!!card.activate?.length&&<span className="cf-activate" aria-label="Activate once per game" title="Activate (once per game)"/>}
  </div>;
}
