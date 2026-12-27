/*
  The style cards: built-in looks and the user's own presets, favourites,
  saving and managing presets. Applying a style is main.js's business, this
  file only says which one was picked.
*/
import {$} from '../core/utils.js';
import {ART_MODES} from '../core/config.js';
import {state} from '../core/state.js';
import {looks,presets,STYLE_KEYS} from '../edit/looks.js';
import {library,isFavorite,toggleFavorite,addPreset,renamePreset,updatePreset,removePreset,
  restorePreset,getStyle,onLibraryChange} from '../edit/library.js';
import {renderScene,sampleDisplay} from '../render/preview.js';
import {hoverable,lazyStill,refreshStills,stopPreview} from './hover.js';
import {onPaletteChange} from '../render/palette.js';
import {photoOnly} from '../render/photo-cuts.js';
import {onLyricsChange} from '../lyrics/lyrics.js';

// The part of the vertical frame a card shows, in either format: the visual and
// the lyrics.
export const CARD_CROP={x:0,y:360,w:1080,h:1200};

const collections={
  '3d':['galaxy','tunnel','shatter','eclipse','crystal','knot','alloy','mercury'],
  type:['depth','satellite','editorial','offset','stamp','mirror','poster','roll'],
  art:ART_MODES,
  minimal:['silk','horizon','bars','ring']
};
const EMPTY={
  favorites:'Star a style to keep it here.',
  mine:'Save your current look to reuse it in any project.'
};

// Settings that don't show while something else is off don't tell looks apart.
const unused=(key,style)=>
  (key==='typeSource' && style.mode!=='type') ||
  (key==='shakeIntensity' && !style.shake) ||
  ((key==='customAccents' || key==='customBgColor') && style.theme!=='custom');
const norm=value=>JSON.stringify(value).toLowerCase();
const matches=(style,other)=>STYLE_KEYS.every(key=>
  !(key in style) || unused(key,style) || norm(style[key])===norm(other[key]));

function element(tag,props={},...children){
  const el=Object.assign(document.createElement(tag),props);
  el.append(...children);
  return el;
}

// `current()` is the style on screen, `apply(id)` what a click on a card does.
export function initGallery({current,apply,repaint}){
  const grid=$('lookGrid'), filterSelect=$('styleFilter');
  const cards=new Map();
  // Two cards can hold the same settings: the one last picked wins.
  let preferred=null, signature='';

  function card(id,name,look){
    const el=element('div',{className:look?'lookCard':'lookCard user'});
    el.dataset.id=id;
    const canvas=element('canvas',{width:300,height:333});
    canvas.setAttribute('aria-hidden','true');
    const label=element('span',{className:'lookName',textContent:name});
    const pick=element('button',{type:'button',className:'lookPick',title:name},canvas,label);
    pick.setAttribute('aria-pressed','false');
    const star=element('button',{type:'button',className:'lookStar'},'★');
    el.append(pick,star);
    const entry={id,el,pick,star,label,canvas,look,name,style:''};
    const style=()=>getStyle(id);
    const draw=time=>{
      const patch=style();
      return !!patch && renderScene(canvas,patch,{time,crop:CARD_CROP});
    };
    entry.still=lazyStill(canvas,style,()=>draw(0));
    hoverable(el,{frame:draw,hide:()=>entry.still.draw()});
    pick.onclick=()=>choose(id);
    star.onclick=()=>{
      const at=visible().indexOf(entry);
      toggleFavorite(id);
      // Unstarred under the Favorites filter, the card goes away with the focus.
      if(el.hidden) (visible()[Math.min(at,visible().length-1)]?.star??filterSelect).focus();
    };
    if(!look){
      entry.more=element('button',{type:'button',className:'lookMore'});
      entry.more.innerHTML='<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="4" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="20" cy="12" r="2.2"/></svg>';
      entry.more.setAttribute('aria-haspopup','menu');
      entry.more.onclick=()=>openMenu(entry);
      el.append(entry.more);
    }
    cards.set(id,entry);
    return entry;
  }
  const visible=()=>[...grid.children].map(el=>cards.get(el.dataset.id)).filter(c=>!c.el.hidden);

  function choose(id){
    preferred=id;
    apply(id);
    repaint();
  }

  /* ---- order, names, filter ---- */
  function sync(){
    const own=[...library.presets].reverse();
    for(const entry of [...cards.values()]){
      if(entry.look || own.some(p=>p.id===entry.id)) continue;
      stopPreview(entry.el);
      entry.still.drop();
      entry.el.remove();
      cards.delete(entry.id);
    }
    const order=[
      ...own.map(preset=>{
        const entry=cards.get(preset.id)??card(preset.id,preset.name);
        const style=JSON.stringify(preset.style);
        entry.name=entry.label.textContent=entry.pick.title=preset.name;
        entry.more.setAttribute('aria-label','Actions for '+preset.name);
        if(entry.style && entry.style!==style) entry.still.refresh();
        entry.style=style;
        return entry;
      }),
      ...looks.map(look=>cards.get('builtin:'+look[0])??card('builtin:'+look[0],look[0],look))
    ];
    // Only move what is out of place, moving a node drops its focus.
    order.forEach((entry,i)=>{
      if(grid.children[i]!==entry.el) grid.insertBefore(entry.el,grid.children[i]??null);
      const on=isFavorite(entry.id);
      entry.star.setAttribute('aria-pressed',String(on));
      const action=on?'Remove '+entry.name+' from favorites':'Add '+entry.name+' to favorites';
      entry.star.setAttribute('aria-label',action);
      entry.star.title=on?'Remove from favorites':'Add to favorites';
    });
    $('libraryHint').textContent=library.notice||'Presets and favorites last only until this tab closes.';
    $('libraryHint').hidden=library.persistent && !library.notice;
    filter();
  }
  function filter(){
    const key=filterSelect.value;
    let count=0;
    for(const entry of cards.values()){
      const {look}=entry;
      entry.el.hidden=key==='favorites' ? !isFavorite(entry.id)
        : key==='mine' ? !!look
        : key!=='all' && (!look || !collections[key].includes(look[key==='type'?3:1]));
      if(!entry.el.hidden) count++;
    }
    $('styleCount').textContent=count;
    $('styleEmpty').textContent=count?'':EMPTY[key]??'';
    $('styleEmpty').hidden=!!count;
  }
  filterSelect.addEventListener('change',()=>{ closeMenu(); filter(); });

  /* ---- which card is on ---- */
  // Returns the name of the card matching the base style.
  function paint(cut,automatic){
    const all=[...cards.values()];
    const pickFrom=list=>list.find(c=>c.id===preferred)??list.find(c=>c.look)??list[0];
    const base=pickFrom(all.filter(c=>matches(getStyle(c.id),state)));
    let active=base;
    // A preset just saved or updated from this scene is the one that is on.
    const own=cards.get(preferred);
    if(cut && own && !own.look && matches(getStyle(own.id),current())) active=own;
    else if(cut){
      if(cut.style){
        const same=all.filter(c=>!c.look && matches(getStyle(c.id),cut.style));
        // Smart Create adjusts a built-in look under its own name.
        active=pickFrom(same.filter(c=>c.name===cut.name).concat(same))??cards.get('builtin:'+cut.name);
      }else active=cards.get('builtin:'+cut.name);
    }
    for(const c of all) c.pick.setAttribute('aria-pressed',String(!automatic && c===active));
    // Thumbnails also show these, none of which are part of a style.
    const {prev,active:line,next}=sampleDisplay();
    const seen=JSON.stringify([prev,line,next,state.wm,state.artBg,state.customBg,state.safe,photoOnly()]);
    if(signature && seen!==signature) refreshStills();
    signature=seen;
    return base?.name??'Custom';
  }

  /* ---- notices ---- */
  let noticeTimer=0;
  function tell(text,undo){
    const notice=$('styleNotice'), button=notice.querySelector('button');
    clearTimeout(noticeTimer);
    notice.hidden=false;
    notice.querySelector('span').textContent=text;
    button.hidden=!undo;
    button.onclick=()=>{
      try{ undo(); }
      catch(error){ tell(error.message); }
    };
    const expire=()=>{
      if(notice.contains(document.activeElement) || notice.matches(':hover'))
        noticeTimer=setTimeout(expire,4000);
      else notice.hidden=true;
    };
    noticeTimer=setTimeout(expire,8000);
  }
  function reveal(id){
    const entry=cards.get(id);
    if(!entry) return;
    if(entry.el.hidden){ filterSelect.value='all'; filter(); }
    entry.el.scrollIntoView({block:'nearest'});
    return entry;
  }

  /* ---- save ---- */
  const form=$('saveForm'), name=$('saveName');
  function closeForm(){
    form.hidden=true;
    $('saveLook').setAttribute('aria-expanded','false');
  }
  $('saveLook').onclick=()=>{
    form.hidden=false;
    $('saveLook').setAttribute('aria-expanded','true');
    name.value='';
    $('saveError').textContent='';
    name.focus();
  };
  const cancel=()=>{ closeForm(); $('saveLook').focus(); };
  $('saveCancel').onclick=cancel;
  form.addEventListener('keydown',e=>{
    if(e.key!=='Escape') return;
    e.preventDefault(); e.stopPropagation();
    cancel();
  });
  form.onsubmit=e=>{
    e.preventDefault();
    let preset;
    try{ preset=addPreset(name.value,current()); }
    catch(error){ $('saveError').textContent=error.message; return; }
    closeForm();
    preferred=preset.id;
    repaint();
    reveal(preset.id)?.pick.focus({preventScroll:true});
    tell('Saved “'+preset.name+'”');
  };

  /* ---- preset menu ---- */
  const menu=$('lookMenu'), items=[...menu.querySelectorAll('button')];
  let menuFor=null, menuAt=0;
  function closeMenu(refocus){
    if(!menuFor) return;
    menu.hidden=true;
    menuFor.more.setAttribute('aria-expanded','false');
    menuFor.el.classList.remove('menuOpen');
    if(refocus) menuFor.more.focus();
    menuFor=null;
  }
  function openMenu(entry){
    if(menuFor===entry) return closeMenu(true);
    closeMenu();
    menuFor=entry;
    stopPreview();
    menu.hidden=false;
    menu.setAttribute('aria-label','Actions for '+entry.name);
    entry.more.setAttribute('aria-expanded','true');
    entry.el.classList.add('menuOpen');
    const at=entry.more.getBoundingClientRect(), box=menu.getBoundingClientRect();
    menuAt=at.top;
    const below=at.bottom+4+box.height<=innerHeight-8;
    menu.style.left=Math.max(8,Math.min(innerWidth-box.width-8,at.right-box.width))+'px';
    menu.style.top=Math.max(8,below?at.bottom+4:at.top-4-box.height)+'px';
    items[0].focus({preventScroll:true});
  }
  menu.addEventListener('keydown',e=>{
    const i=items.indexOf(document.activeElement);
    const to={ArrowDown:i+1,ArrowUp:i-1,Home:0,End:items.length-1}[e.key];
    if(to!==undefined) items[(to+items.length)%items.length].focus();
    else if(e.key==='Escape') closeMenu(true);
    else if(e.key==='Tab') return closeMenu(true);
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  document.addEventListener('pointerdown',e=>{
    if(menuFor && !menu.contains(e.target) && e.target!==menuFor.more) closeMenu();
  },true);
  // Only when the button has actually moved: a late scroll event isn't that.
  $('console').addEventListener('scroll',()=>{
    if(menuFor && Math.abs(menuFor.more.getBoundingClientRect().top-menuAt)>1) closeMenu();
  });
  addEventListener('resize',()=>closeMenu());

  function rename(entry){
    const input=element('input',{className:'lookRename',value:entry.name,maxLength:40,autocomplete:'off'});
    input.setAttribute('aria-label','New name for '+entry.name);
    let done=false;
    const finish=(save,refocus)=>{
      if(done) return;
      done=true;
      input.remove();
      if(save && input.value.trim() && input.value.trim()!==entry.name)
        renamePreset(entry.id,input.value);
      if(refocus) entry.more.focus();
      repaint();
    };
    input.onkeydown=e=>{
      if(e.key!=='Enter' && e.key!=='Escape') return;
      e.preventDefault(); e.stopPropagation();
      finish(e.key==='Enter',true);
    };
    input.onblur=()=>finish(true);
    entry.el.append(input);
    input.focus();
    input.select();
  }
  const actions={
    rename,
    update(entry){
      const before=getStyle(entry.id);
      try{ updatePreset(entry.id,current()); }
      catch(error){ return tell(error.message); }
      preferred=entry.id;
      entry.more.focus();
      repaint();
      tell('Updated “'+entry.name+'”',()=>{
        updatePreset(entry.id,before);
        cards.get(entry.id)?.more.focus();
        $('styleNotice').hidden=true;
        repaint();
      });
    },
    delete(entry){
      const removed=removePreset(entry.id);
      if(!removed) return;
      repaint();
      tell('Deleted “'+removed.preset.name+'”',()=>{
        const back=restorePreset(removed);
        $('styleNotice').hidden=true;
        reveal(back.id)?.pick.focus({preventScroll:true});
        repaint();
      });
      $('styleNotice').querySelector('button').focus({preventScroll:true});
    }
  };
  for(const item of items) item.onclick=()=>{
    const entry=menuFor;
    closeMenu();
    actions[item.dataset.action](entry);
  };

  onLibraryChange(()=>{ closeMenu(); sync(); repaint(); });
  onLyricsChange(()=>queueMicrotask(repaint));
  onPaletteChange(refreshStills);
  sync();
  return {paint,filter,choose};
}
