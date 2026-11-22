import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ChoiceOption, RuntimeEvent, SessionView } from '@0uroboros/engine/runtime';
import { Icon } from './BoardScene';
import { CardFace } from './CardFace';
import { formatAmount } from '@0uroboros/engine/transferText';
import type { TransferDrag, TransferView } from './transferDrag';
import './transfer-choice.css';

type Choice=NonNullable<SessionView['choice']>;

/*
 * Fixed 480px stage so arrowheads never stretch: three 160px columns, centres at 80/240/400. The 44px diamonds' side points
 * sit 31px either side of a centre on the diamond row's midline (y 31); push arcs skim just above it, pull arcs just below.
 */
/*
 * Push arcs leave the played Node (center → side). Pull arcs enter it (side → center).
 * Arrowheads sit on the destination end so Push points away and Pull points in.
 */
const TRANSFER_ARCS={
 push:{left:'M207 28 C194 23 126 23 113 28',right:'M273 28 C286 23 354 23 367 28'},
 pull:{left:'M113 34 C126 39 194 39 207 34',right:'M367 34 C354 39 286 39 273 34'},
};
const DIAGRAM_KEY='ouroboros.transferDiagram';

/** Arrow badge copy: Push leaves the played Node; Pull arrives into it. */
function transferArrow(mode:'push'|'pull',side:'left'|'right'|'both'){
 if(side==='both')return mode==='push'?'↔':'↔';
 if(mode==='push')return side==='left'?'←':'→';
 return side==='left'?'→':'←';
}

function TransferChoice({choice,choose,view,hover}:{choice:Choice;choose:(id:string)=>void;view:TransferView;hover:(id:string|null)=>void}){
 const transfer=choice.transfer!;
 const [shown,setShown]=useState(()=>localStorage.getItem(DIAGRAM_KEY)!=='hidden');
 const toggle=()=>setShown(value=>{localStorage.setItem(DIAGRAM_KEY,value?'hidden':'shown');return !value;});
 const has=(id:string)=>choice.options.some(option=>option.id===id);
 const label=(id:string)=>choice.options.find(option=>option.id===id)?.label??id;
 const total=(id:string)=>formatAmount((transfer.moves[id]??[]).reduce((sum,move)=>sum+move.amount,0));
 const column=(node:number)=>node<transfer.center?0:node>transfer.center?2:1;
 const slots:(typeof transfer.nodes[number]|null)[]=[null,null,null];
 transfer.nodes.forEach(entry=>{slots[column(entry.node)]=entry;});
 const delta=(node:number)=>view.delta[node]??0;
 const dragging=view.from!==null;
 const arcShown=(mode:'push'|'pull',side:'left'|'right')=>has(`${mode}-${side}`)||has(`${mode}-both`)&&!!slots[side==='left'?0:2];
 const arcActive=(mode:'push'|'pull',side:'left'|'right')=>view.option===`${mode}-${side}`||view.option===`${mode}-both`&&!!slots[side==='left'?0:2];
 const state=(node:number)=>view.over===node?'is-over':view.from===node?'is-origin':dragging?(view.targets.includes(node)?'is-target':''):view.sources.includes(node)?'is-source':'';
 const button=(id:string,mode:'push'|'pull',side:'left'|'right'|'both')=>has(id)&&<button type='button' className={`transfer-action transfer-${mode}`} data-choice-option={id} aria-label={label(id)} title={label(id)}
  onMouseEnter={()=>hover(id)} onMouseLeave={()=>hover(null)} onFocus={event=>{if(event.currentTarget.matches(':focus-visible'))hover(id);}} onBlur={()=>hover(null)} onClick={()=>choose(id)}>
  <span className='transfer-arrow' aria-hidden='true'>{transferArrow(mode,side)}</span>
  <span className='transfer-arrow-amount'>{total(id)}</span>
 </button>;
 const modes=(['push','pull'] as const).filter(mode=>choice.options.some(option=>option.id.startsWith(`${mode}-`)));
 // Push badges sit on the played Node (center). Pull badges sit on the neighbouring Nodes.
 const pushRow=<div className='transfer-row transfer-push-row'>
  <div aria-hidden='true'/>
  <div className='transfer-push-cluster'>
   {button('push-left','push','left')}
   {button('push-both','push','both')}
   {button('push-right','push','right')}
  </div>
  <div aria-hidden='true'/>
 </div>;
 const pullRow=<div className='transfer-row transfer-pull-row'>
  <div className='transfer-pull-slot'>{button('pull-left','pull','left')}</div>
  <div className='transfer-pull-slot transfer-pull-both'>{button('pull-both','pull','both')}</div>
  <div className='transfer-pull-slot'>{button('pull-right','pull','right')}</div>
 </div>;
 return <>
  <div className='transfer-head'>
   <small>{choice.sourceName}</small>
   <button type='button' className='transfer-diagram-toggle' aria-expanded={shown} aria-controls='transfer-diagram' onClick={toggle}>{shown?'Hide diagram':'Show diagram'}</button>
  </div>
  <h2>{choice.icon&&<Icon name={choice.icon}/>}{dragging?'Drop on a glowing location':'Drag power between glowing locations'}</h2>
  <p className='transfer-summary'>{choice.prompt}{dragging&&' Esc cancels.'}</p>
  {shown&&<div id='transfer-diagram' className={`transfer-stage ${dragging?'is-dragging':''}`}>
   {modes.includes('push')&&pushRow}
   <div className='transfer-row transfer-diamonds'>
    <svg className='transfer-arcs' width='480' height='62' viewBox='0 0 480 62' aria-hidden='true'>
     <defs>{modes.map(mode=><marker key={mode} id={`transfer-head-${mode}`} viewBox='0 0 10 10' refX='8' refY='5' markerWidth='7' markerHeight='7' orient='auto'><path d='M0 0 L10 5 L0 10 z'/></marker>)}</defs>
     {modes.flatMap(mode=>(['left','right'] as const).filter(side=>arcShown(mode,side)).map(side=><path key={`${mode}-${side}`} className={`transfer-${mode}-arc ${arcActive(mode,side)?'is-active':''}`} d={TRANSFER_ARCS[mode][side]} markerEnd={`url(#transfer-head-${mode})`}/>))}
    </svg>
    {slots.map((slot,index)=>slot?<div key={slot.node} className={`transfer-node ${index===1?'is-center':''} ${state(slot.node)}`}>
     <span className='transfer-node-id' aria-hidden='true'>N{slot.node+1}</span>
     <span className={`transfer-diamond ${delta(slot.node)>0?'is-gaining':delta(slot.node)<0?'is-losing':''}`} data-transfer-node={slot.node} onPointerDown={event=>view.begin(event,slot.node)} aria-label={`Node ${slot.node+1}, ${slot.name}: your Power ${slot.power}`}><b>{formatAmount(slot.power+delta(slot.node))}</b></span>
     {delta(slot.node)!==0&&<em className='transfer-delta'>{delta(slot.node)>0?'+':'−'}{formatAmount(Math.abs(delta(slot.node)))}</em>}
    </div>:<div key={`empty-${index}`} className='transfer-node is-empty' aria-hidden='true'/>)}
   </div>
   {modes.includes('pull')&&pullRow}
   <div className='transfer-row transfer-names'>{slots.map((slot,index)=><div key={index} className={slot?'':'is-empty'}>
    {slot&&<small>{slot.name}</small>}
    {slot&&index===1&&<i>This location</i>}
   </div>)}</div>
  </div>}
 </>;
}

/** The lifted Power: follows the pointer from the location it left and lights up over a valid drop. */
export function TransferBadge({drag,amount}:{drag:TransferDrag;amount:number}){
 return <div className={`transfer-badge ${drag.over!==null?'can-drop':''}`} style={{left:drag.x,top:drag.y}} aria-hidden='true'><b>{formatAmount(amount)}</b></div>;
}

/** Circuit-wide announcements, presented like a choice dialog but passive: nothing to click, resolution carries on. */
export function EventMessage({event}:{event:RuntimeEvent}){
 const circuit=event.kind==='circuit', over=event.kind==='gameover';
 return <div className='choice-backdrop event-message'><section className={`choice-dialog event-dialog ${circuit?'circuit-event':''}`} role='status' aria-live='polite'>
  <small>{circuit?'CIRCUIT REWARD':'CIRCUIT TRANSMISSION'}</small>
  <h2>{circuit?'Circuit closed':over?'Session over':'Wave Collapse'}</h2>
  <p>{event.text}</p>
  <footer><span>{over?'Final results follow.':'Resolution continues automatically.'}</span></footer>
 </section></div>;
}

/** Node choices are made on the board, so the dialog leaves the table uncovered and clickable. */
export const choiceNodes=(choice:Choice)=>choice.select||choice.groups?[]:choice.options.flatMap(option=>option.node===undefined?[]:[option.node]);

function CardOption({option,selected,onClick,disabled}:{option:ChoiceOption&{card:NonNullable<ChoiceOption['card']>};selected?:boolean;onClick:()=>void;disabled?:boolean}){
 const location=option.label.includes(' · ')?option.label.slice(option.label.indexOf(' · ')+3):null;
 return <button type='button' className={`choice-card ${selected?'selected':''}`} data-choice-option={option.id} aria-pressed={selected===undefined?undefined:selected} aria-label={option.label} disabled={disabled} onClick={onClick}>
  <span className='choice-card-face'><CardFace card={option.card}/></span>
  {location&&<small>{location}</small>}
 </button>;
}
const hasCard=(option:ChoiceOption):option is ChoiceOption&{card:NonNullable<ChoiceOption['card']>}=>!!option.card;
const DECLINE_IDS=['decline','skip'];

/** "Trash 3 cards", "Discard a card", "Select cards": the verb, plus a count once it is known. */
export function confirmLabel(verb:string,select:{min:number;max:number},picked:number,noun='card'){
 const count=select.min===select.max||select.max===1?select.max:picked;
 return count===0?`${verb} ${noun}s`:count===1?`${verb} a${/^[aeiou]/i.test(noun)?'n':''} ${noun}`:`${verb} ${count} ${noun}s`;
}
/** "Select none", "Don't discard", "Don't trash cards". */
export function declineLabel(verb:string,max:number){
 return verb==='Select'?'Select none':`Don't ${verb.toLowerCase()}${max>1?' cards':''}`;
}

/** `accent` tints the border, title and actions in the colour of the seat whose cards are offered. */
export function EffectChoice({choice,choose,transferView,transferHover,accent}:{choice:Choice;choose:(selection:string|string[])=>void;transferView?:TransferView|null;transferHover?:(id:string|null)=>void;accent?:string}){
 const dialog=useRef<HTMLElement>(null);
 const peekDone=useRef(false);
 const [picked,setPicked]=useState<string[]>([]);
 const [slammed,setSlammed]=useState<string|null>(null);
 const [peekLeft,setPeekLeft]=useState(()=>choice.mode==='peek'?Math.ceil((choice.autoResolveMs??6000)/1000):0);
 const [choiceLeft,setChoiceLeft]=useState(()=>choice.endsAt?Math.max(0,Math.ceil((choice.endsAt-Date.now())/1000)):0);
 const finishPeek=()=>{if(peekDone.current)return;peekDone.current=true;choose(['done']);};
 const isModAttach=/attach|mod|Aura Farming|Lefty|Overclock|modifier/i.test(`${choice.prompt} ${choice.verb??''} ${choice.sourceName}`);
 useEffect(()=>{
  setPicked([]);
  setSlammed(null);
  peekDone.current=false;
  const previous=document.activeElement as HTMLElement|null;
  if(choice.transfer)dialog.current?.focus();
  else dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
  return()=>{if(previous?.isConnected)previous.focus();};
 },[choice.id]);
 useEffect(()=>{
  if(choice.mode!=='peek')return;
  const ms=choice.autoResolveMs??6000;
  const started=Date.now();
  peekDone.current=false;
  setPeekLeft(Math.ceil(ms/1000));
  const tick=window.setInterval(()=>setPeekLeft(Math.max(0,Math.ceil((ms-(Date.now()-started))/1000))),250);
  const timer=window.setTimeout(()=>{if(peekDone.current)return;peekDone.current=true;choose(['done']);},ms);
  return()=>{window.clearInterval(tick);window.clearTimeout(timer);};
 // eslint-disable-next-line react-hooks/exhaustive-deps -- only restart the peek timer when the choice identity changes
 },[choice.id,choice.mode,choice.autoResolveMs]);
 useEffect(()=>{
  if(!choice.endsAt||choice.mode==='peek'){setChoiceLeft(0);return;}
  const tick=window.setInterval(()=>setChoiceLeft(Math.max(0,Math.ceil((choice.endsAt!-Date.now())/1000))),250);
  setChoiceLeft(Math.max(0,Math.ceil((choice.endsAt-Date.now())/1000)));
  return()=>window.clearInterval(tick);
 },[choice.id,choice.endsAt,choice.mode]);
 const nodes=choiceNodes(choice);
 const nodeMode=nodes.length>0;
 const peekMode=choice.mode==='peek';
 const {select,groups}=choice;
 const cardOptions=choice.options.filter(hasCard);
 const declineOption=choice.options.find(option=>!option.card&&DECLINE_IDS.includes(option.id));
 const plainOptions=choice.options.filter(option=>!option.card&&option!==declineOption);
 const verb=choice.verb??'Select';
 /* Single card picks are confirmed too, so every card choice ends on the same verb button. */
 const singleCard=!select&&!groups&&!nodeMode&&!peekMode&&cardOptions.length>0;
 const selection=select??(singleCard?{min:declineOption?0:1,max:1}:undefined);
 const confirm=()=>singleCard?choose(picked[0]):choose(picked);
 /* An optional cost: the payment becomes the primary button beside its decline. */
 const payment=!!declineOption&&!cardOptions.length&&!select&&!groups&&!nodeMode&&!peekMode;
 const decline=declineOption?()=>choose(declineOption.id):selection?.min===0?()=>choose([]):null;
 const toggle=(id:string)=>setPicked(current=>{
  if(current.includes(id))return current.filter(entry=>entry!==id);
  if(selection&&current.length>=selection.max)return selection.max===1?[id]:current;
  return [...current,id];
 });
 const pickInGroup=(group:string,id:string)=>setPicked(current=>[...current.filter(entry=>choice.options.find(option=>option.id===entry)?.group!==group),id]);
 const ready=groups&&!peekMode?groups.every(group=>picked.some(id=>choice.options.find(option=>option.id===id)?.group===group.id)):selection?picked.length>=Math.max(1,selection.min)&&picked.length<=selection.max:false;
 const transfer=!!choice.transfer&&!!transferView;
 const noun=cardOptions.length?'card':'option';
 const heading=nodeMode?'Select a Node':peekMode?'Peek at these cards':groups?'Decide for each card':select?(cardOptions.length?(select.max===1?'Select a card':'Select cards'):'Make your choices'):cardOptions.length?'Select a card':'Make your choice';
 const instruction=nodeMode?'Click one of the highlighted Nodes on the board.'
  :peekMode?`Look freely, then continue. Auto-continues in ${peekLeft}s.`
  :groups?'Choose an option under every card, then confirm. Nothing resolves until you confirm.'
  :select?`${select.min===select.max?`Select ${select.max}`:select.min?`Select ${select.min} to ${select.max}`:`Select up to ${select.max}`} ${noun}${select.max===1?'':'s'}, then confirm. Nothing resolves until you confirm.`
  :null;
 const footer=nodeMode?'Resolution continues after you select a Node.':peekMode?`Continues in ${peekLeft}s`:groups?`${picked.length} of ${groups.length} decided`:selection?`${picked.length} of ${selection.max} selected`:'Resolution continues after your choice.';
 const deadline=choiceLeft>0?` (${choiceLeft}s)`:'';
 const primary=peekMode?'Done looking':groups?`Confirm${deadline}`:selection?`${confirmLabel(verb,selection,picked.length,noun)}${deadline}`:null;
 const onBoard=nodeMode||transfer;
 const pickCard=(id:string)=>{
  if(isModAttach&&selection?.max===1){
   setSlammed(id);setPicked([id]);
   window.setTimeout(()=>choose(id),380);
   return;
  }
  toggle(id);
 };
 return <div className={`choice-backdrop ${onBoard?'node-choice':''}`}><section ref={dialog} className={`choice-dialog ${cardOptions.length||groups?'has-cards':''} ${transfer?'has-transfer':''} ${isModAttach?'mod-attach-choice':''} ${accent?'has-accent':''}`} style={accent?{'--choice-accent':accent} as CSSProperties:undefined} role='dialog' tabIndex={-1} aria-modal={onBoard?undefined:'true'} aria-label='Resolve card choice' data-choice-mode={transfer?'transfer':peekMode?'peek':nodeMode?'node':groups?'groups':select?'select':'single'} onKeyDown={event=>{
  if(onBoard||event.key!=='Tab')return;
  const buttons=Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]);
  const first=buttons[0],last=buttons[buttons.length-1];
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
 }}>
  {transfer?<TransferChoice choice={choice} choose={id=>choose(id)} view={transferView!} hover={id=>transferHover?.(id)}/>:<>
   <small>{choice.sourceName}</small>
   <h2>{choice.icon&&<Icon name={choice.icon}/>}{heading}</h2>
   <p>{choice.prompt}</p>
   {instruction&&<p className='choice-instruction'>{instruction}</p>}
  </>}
  {transfer?null
  :peekMode&&groups?<div className='choice-groups'>{groups.map(group=><div className='choice-group' key={group.id}>
    <div className='choice-group-card'>
     {group.card?<span className='choice-card-face'><CardFace card={group.card}/></span>:null}
     {(!group.card||(group.label&&group.label!==group.card.name))&&<small className='choice-group-label'>{group.label}</small>}
    </div>
   </div>)}</div>
  :groups?<div className='choice-groups'>{groups.map(group=><div className='choice-group' key={group.id}>
    <div className='choice-group-card'>
     {group.card?<span className='choice-card-face'><CardFace card={group.card}/></span>:null}
     {(!group.card||(group.label&&group.label!==group.card.name))&&<small className='choice-group-label'>{group.label}</small>}
    </div>
    <div className='choice-group-actions' role='radiogroup' aria-label={group.label}>{choice.options.filter(option=>option.group===group.id).map(option=><button type='button' key={option.id} role='radio' aria-checked={picked.includes(option.id)} className={picked.includes(option.id)?'selected':''} data-choice-option={option.id} onClick={()=>pickInGroup(group.id,option.id)}>{option.label}</button>)}</div>
   </div>)}</div>
  :<>
   {cardOptions.length>0&&<div className='choice-cards'>{cardOptions.map(option=><div key={option.id} className={`choice-card-wrap ${slammed===option.id?'is-slammed':''} ${slammed&&slammed!==option.id?'is-nudged':''}`}><CardOption option={option} selected={picked.includes(option.id)} disabled={option.disabled||!!slammed} onClick={()=>pickCard(option.id)}/>{slammed===option.id&&<span className='mod-slam-badge' aria-hidden>[MOD]</span>}</div>)}</div>}
   {plainOptions.length>0&&!payment&&<div className={`choice-options ${nodeMode?'node-options':''}`}>{plainOptions.map(option=><button type='button' key={option.id} data-choice-option={option.id} className={select&&picked.includes(option.id)?'selected':''} aria-pressed={select?picked.includes(option.id):undefined} disabled={option.disabled} title={option.disabled?'Cannot pay this cost':undefined} onClick={()=>select?toggle(option.id):choose(option.id)}>{option.label}{option.disabled&&<small className='choice-unpayable'>Cannot pay</small>}{!select&&choiceLeft>0?` · ${choiceLeft}s`:''}</button>)}</div>}
  </>}
  {!transfer&&<footer><span>{footer}{choiceLeft>0&&!peekMode?` · ${choiceLeft}s left`:''}</span>{(primary||decline||payment)&&<div className='choice-actions'>
   {decline&&<button type='button' className='choice-decline' data-choice-decline onClick={decline}>{declineLabel(verb,selection?.max??1)}</button>}
   {primary&&<button type='button' className='choice-confirm' disabled={peekMode?false:!ready||!!slammed} onClick={peekMode?finishPeek:confirm}>{primary}</button>}
   {payment&&plainOptions.map(option=><button type='button' key={option.id} className='choice-confirm' data-choice-option={option.id} onClick={()=>choose(option.id)}>{option.label}{choiceLeft>0?` (${choiceLeft}s)`:''}</button>)}
  </div>}</footer>}
 </section></div>;
}
