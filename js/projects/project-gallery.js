/*
  The Projects dialog: cards with a picture, their menu, inline rename and
  delete, the version list, search and sort. projects.js owns the storage and
  passes in what each action does.
*/
import {$,fmtTime} from '../core/utils.js';
import {FORMATS} from '../core/format.js';

const MANY=6;      // search and sort appear beyond this many projects

function element(tag,props={},...children){
  const el=Object.assign(document.createElement(tag),props);
  el.append(...children);
  return el;
}
const button=(text,className,onclick)=>element('button',{type:'button',textContent:text,className,onclick});
const date=t=>new Date(t).toLocaleString();
const relative=new Intl.RelativeTimeFormat('en',{numeric:'auto'});
function ago(t){
  const s=(t-Date.now())/1000;
  for(const [unit,size] of [['year',31536000],['month',2592000],['week',604800],['day',86400],['hour',3600],['minute',60]])
    if(Math.abs(s)>=size) return relative.format(Math.round(s/size),unit);
  return 'just now';
}
const scenes=entry=>entry.cuts?.length?entry.cuts.length+1+' scenes':'1 scene';
const fold=text=>text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();

/* `actions`: perform(fn) runs one at a time and reports errors; open, duplicate,
   exportFile, rename(doc,name), remove(doc), restore(doc,entry), start().
   `draw(doc)` makes a missing picture, or returns null. */
export function initProjectGallery(actions,draw){
  const dialog=$('projectsDialog'), list=$('projectList'), filters=$('projectFilters');
  const search=$('projectSearch'), sort=$('projectSort');
  let docs=[], current=null, cards=new Map(), versions=null;
  let urls=[], generation=0, chain=Promise.resolve();

  const seen=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting) continue;
      seen.unobserve(target);
      const card=cards.get(target.dataset.id), mine=generation;
      // One at a time, with a pause so the dialog stays responsive.
      chain=chain.then(async()=>{
        await new Promise(resolve=>setTimeout(resolve,30));
        if(mine!==generation || !dialog.open || card.thumb.querySelector('img')) return;
        const blob=await draw(card.doc);
        if(blob && mine===generation) show(card,blob);
      }).catch(error=>console.warn('Thumbnail',error));
    }
  },{root:dialog});

  function show(card,blob){
    const url=URL.createObjectURL(blob);
    urls.push(url);
    const img=element('img',{alt:'',src:url,decoding:'async'});
    img.onerror=()=>img.remove();
    card.thumb.querySelector('img')?.remove();
    card.thumb.prepend(img);
  }

  /* ---- the menu ---- */
  let menuOf=null;
  function closeMenu(focus){
    if(!menuOf) return;
    const {menu,more}=menuOf;
    menuOf=null;
    menu.hidden=true;
    more.setAttribute('aria-expanded','false');
    if(focus) more.focus();
  }
  function openMenu(card){
    closeMenu();
    menuOf=card;
    card.menu.hidden=false;
    card.more.setAttribute('aria-expanded','true');
    card.menu.querySelector('button:enabled').focus();
    card.menu.scrollIntoView({block:'nearest'});
  }

  /* ---- rename and delete, in place ---- */
  function rename(card){
    const {doc,title}=card, was=doc.current.name;
    const input=element('input',{className:'projectRename',value:was,maxLength:96,autocomplete:'off'});
    input.setAttribute('aria-label','New name for '+was);
    let done=false;
    const finish=(save,focus)=>{
      if(done) return;
      done=true;
      const name=input.value.trim();
      input.replaceWith(title);
      if(focus) card.more.focus();
      if(save && name && name!==was) actions.perform(()=>actions.rename(doc,name),true);
    };
    input.onkeydown=e=>{
      if(e.key!=='Enter' && e.key!=='Escape') return;
      e.preventDefault();
      finish(e.key==='Enter',true);
    };
    input.onblur=()=>finish(true);
    title.replaceWith(input);
    input.select();
    input.focus();
  }
  function confirmDelete(card){
    const {doc,el}=card;
    const cancel=button('Cancel','',()=>{ box.remove(); card.more.focus(); });
    const text=element('p',{id:'deleteText',textContent:'Delete “'+doc.current.name+'” and all its versions from this browser?'});
    const box=element('div',{className:'projectConfirm'},text,
      button('Delete','danger',()=>actions.perform(()=>actions.remove(doc))),cancel);
    box.setAttribute('role','alertdialog');
    box.setAttribute('aria-labelledby','deleteText');
    el.querySelector('.projectConfirm')?.remove();
    el.append(box);
    cancel.focus();
  }

  function card(doc){
    const mine=doc.id===current, name=doc.current.name, verb=mine?'Continue':'Open';
    const open=()=>actions.perform(()=>actions.open(doc));
    const thumb=element('span',{className:'thumb'});
    if(mine) thumb.append(element('span',{className:'badge',textContent:'Current'}));
    const wide=doc.current.prefs?.format==='wide';
    if(wide) thumb.classList.add('wide');
    thumb.append(element('span',{className:'cta',textContent:verb}));
    const primary=element('button',{type:'button',className:'projectOpen',onclick:open},thumb);
    primary.setAttribute('aria-label',verb+' '+name+(mine?', current project':''));
    const title=element('h3',{textContent:name,title:name});
    const when=element('span',{textContent:ago(doc.updated),title:'Last edited '+date(doc.updated)});
    const info=element('p',{},[fmtTime(doc.current.duration),scenes(doc.current),...(wide?['16:9']:[]),''].join(' · '),when);
    const more=button('','projectMore');
    more.innerHTML='<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">'+
      '<circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/></svg>';
    more.setAttribute('aria-label','Actions for '+name);
    more.setAttribute('aria-haspopup','menu');
    more.setAttribute('aria-expanded','false');
    const menu=element('div',{className:'projectMenu',hidden:true});
    menu.setAttribute('role','menu');
    menu.setAttribute('aria-label','Actions for '+name);
    const el=element('article',{className:'projectCard'},primary,
      element('div',{className:'projectMeta'},title,more,info),menu);
    el.dataset.id=doc.id;
    if(mine) el.classList.add('current');
    const entry={doc,el,thumb,title,more,menu};

    const item=(label,fn,className='')=>{
      const node=button(label,className,()=>{ closeMenu(true); fn(); });
      node.setAttribute('role','menuitem');
      node.tabIndex=-1;
      menu.append(node);
      return node;
    };
    item('Rename',()=>rename(entry));
    item('Duplicate',()=>actions.perform(()=>actions.duplicate(doc)));
    item('Export .vbproject',()=>actions.perform(()=>actions.exportFile(doc.id)));
    if(doc.history.length) item('History ('+doc.history.length+')',()=>{ versions=doc.id; paint(); });
    const remove=item('Delete',()=>confirmDelete(entry),'danger');
    if(mine){
      remove.disabled=true;
      remove.title='Open another project or start a new one first';
    }
    more.onclick=()=>menuOf===entry?closeMenu():openMenu(entry);
    // The rest of the card opens it too.
    el.onclick=e=>{ if(!e.target.closest('button,input,.projectMenu,.projectConfirm')) open(); };
    if(doc.thumb?.blob) show(entry,doc.thumb.blob);
    return entry;
  }

  function history(doc){
    const back=button('‹ All projects','historyBack',()=>leaveHistory());
    back.id='historyBack';
    const rows=doc.history.map(entry=>{
      const restore=button('Restore as copy','',()=>actions.perform(()=>actions.restore(doc,entry)));
      return element('li',{},
        element('div',{},
          element('strong',{textContent:(entry.manual?'Saved':'Auto')+' · '+date(entry.savedAt)}),
          element('span',{textContent:[entry.name,fmtTime(entry.duration),scenes(entry),FORMATS[entry.prefs?.format]?.label??'9:16',ago(entry.savedAt)].join(' · ')})),
        restore);
    });
    const view=element('section',{className:'versions'},back,
      element('h3',{id:'versionsTitle',textContent:'History of '+doc.current.name}),
      element('ul',{},...rows));
    view.setAttribute('aria-labelledby','versionsTitle');
    return view;
  }
  function leaveHistory(){
    const id=versions;
    versions=null;
    paint();
    cards.get(id)?.more.focus();
  }

  function arrange(){
    const query=fold(search.value.trim());
    const by={
      edited:(a,b)=>b.updated-a.updated,
      name:(a,b)=>a.current.name.localeCompare(b.current.name,undefined,{numeric:true}),
      created:(a,b)=>b.created-a.created
    }[sort.value];
    let found=0;
    const grid=list.querySelector('.projectGrid');
    if(!grid) return;
    for(const doc of [...docs].sort(by)){
      const {el}=cards.get(doc.id);
      el.hidden=!fold(doc.current.name).includes(query);
      if(!el.hidden) found++;
      grid.append(el);
    }
    $('projectNone').hidden=!!found;
  }

  function forget(){
    generation++;
    closeMenu();
    seen.disconnect();
    for(const url of urls) URL.revokeObjectURL(url);
    urls=[];
    cards=new Map();
  }
  function paint(){
    forget();
    const doc=versions && docs.find(d=>d.id===versions);
    filters.hidden=!!doc || docs.length<=MANY;
    if(docs.length<=MANY) search.value='';
    if(doc){
      list.replaceChildren(history(doc));
      list.querySelector('#historyBack').focus();
      return;
    }
    versions=null;
    if(!docs.length){
      list.replaceChildren(element('div',{className:'projectEmpty'},
        element('p',{textContent:'No projects yet'}),
        element('span',{textContent:'Open a song and your edit is saved here automatically. You can also import a .vbproject backup.'}),
        button('Choose a song','',()=>actions.start())));
      return;
    }
    for(const entry of docs) cards.set(entry.id,card(entry));
    const none=element('div',{className:'projectNone hint',id:'projectNone',textContent:'No project matches your search.'});
    none.setAttribute('role','status');
    list.replaceChildren(element('div',{className:'projectGrid'}),none);
    arrange();
    for(const {doc,el} of cards.values()) if(!doc.thumb?.blob) seen.observe(el);
  }

  search.oninput=arrange;
  sort.onchange=arrange;
  dialog.addEventListener('pointerdown',e=>{
    if(menuOf && !menuOf.menu.contains(e.target) && e.target!==menuOf.more) closeMenu();
  });
  dialog.addEventListener('keydown',e=>{
    if(menuOf?.el.contains(e.target)){
      const items=[...menuOf.menu.querySelectorAll('button:enabled')], at=items.indexOf(e.target);
      const to={ArrowDown:at+1,ArrowUp:at<0?-1:at-1,Home:0,End:-1}[e.key];
      if(e.key==='Escape'){ e.preventDefault(); closeMenu(true); }
      else if(e.key==='Tab') closeMenu(true);
      else if(to!==undefined){ e.preventDefault(); items.at(to%items.length).focus(); }
      return;
    }
    if(e.key!=='Escape' || e.defaultPrevented) return;
    const confirm=e.target.closest('.projectConfirm');
    if(confirm){
      e.preventDefault();
      cards.get(confirm.parentNode.dataset.id).more.focus();
      confirm.remove();
    }else if(versions){ e.preventDefault(); leaveHistory(); }
  });
  dialog.addEventListener('close',()=>{ versions=null; forget(); list.replaceChildren(); });

  return {
    // Before the dialog opens.
    reset(){ search.value=''; versions=null; },
    render(next,active){
      const focused=list.contains(document.activeElement) &&
        document.activeElement.closest('.projectCard')?.dataset.id;
      docs=next; current=active;
      paint();
      if(focused) cards.get(focused)?.more.focus({preventScroll:true});
    },
    picture(id,blob){
      const entry=cards.get(id);
      if(entry) show(entry,blob);
    }
  };
}
