import {state} from './state.js';
import {currentPrefs,applySettings} from './prefs.js';
import {audio} from './audio.js';
import {video} from './videobg.js';
import {lyr,onLyricsChange,rebuildTimed,lyrStatus} from './lyrics.js';
import {sequence,validCuts} from './looks.js';
import {$,fmtTime} from './utils.js';
import {packProject,unpackProject} from './project-file.js';

const extras=['title','artist','recRange','recFrom','recTo','customBg','useCustomArt','videoBg','vidRate',
  ...['bg','cover','vid'].flatMap(p=>['Fit','Zoom','X','Y'].map(k=>p+k))];
const fileIds=new WeakMap();
const uid=()=>crypto.getRandomValues(new Uint32Array(4)).join('-');
const request=req=>new Promise((resolve,reject)=>{
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
});
let database;
function connect(){
  if(!database){
    const req=indexedDB.open('vb.studio.projects',1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('projects',{keyPath:'id'});
      req.result.createObjectStore('media');
    };
    database=request(req);
  }
  return database;
}

// A project and its media references change in one transaction. File bytes
// are written once, even when a project has many versions or copies.
async function transaction(mode,work){
  const db=await connect();
  const tx=db.transaction(['projects','media'],mode);
  const done=new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error||Error('Save cancelled'));
  });
  let result;
  try{
    result=await work(tx.objectStore('projects'),tx.objectStore('media'));
  }catch(error){
    try{tx.abort();}catch{}
    await done.catch(()=>{});
    throw error;
  }
  await done;
  return result;
}
const list=()=>transaction('readonly',docs=>request(docs.getAll()));
async function pruneMedia(docs,media){
  const used=new Set();
  for(const doc of await request(docs.getAll())){
    for(const entry of [doc.current,...doc.history])
      for(const id of Object.values(entry.files)) used.add(id);
  }
  for(const id of await request(media.getAllKeys())) if(!used.has(id)) media.delete(id);
}

function snapshot(){
  const files={}, blobs=[];
  for(const [kind,file] of Object.entries({audio:state.audioFile,cover:state.customArt?.sourceFile,
    background:state.customBgImage?.sourceFile,video:video.sourceFile})){
    if(!file) continue;
    if(!fileIds.has(file)) fileIds.set(file,uid());
    files[kind]=fileIds.get(file);
    blobs.push([files[kind],file]);
  }
  const {lines,plain,offsetMs,edited,source}=lyr;
  const data=structuredClone({
    name:$('projectName').value.trim()||state.fileName.replace(/\.[^.]+$/,'')||'Untitled',
    prefs:currentPrefs(),options:Object.fromEntries(extras.map(k=>[k,state[k]])),
    lyrics:{lines,plain,offsetMs,edited,source},cuts:sequence.cuts,files,
    duration:audio.duration,position:Math.floor(audio.currentTime*100)/100
  });
  return {data,blobs};
}
function write(session,snap,manual){
  return transaction('readwrite',async(docs,media)=>{
    const prior=await request(docs.get(session.id));
    if((prior?.rev??0)!==session.rev) throw Error('Project changed in another tab. Reopen it before editing.');
    for(const [id,file] of snap.blobs){
      if(!await request(media.count(id))) media.add(file,id);
    }
    const now=Date.now();
    const history=prior?.history||[];
    // Keep an explicit checkpoint and periodically retain the previous autosave.
    if(manual) history.unshift({...snap.data,savedAt:now,manual:true});
    else if(prior && now-(history[0]?.savedAt??prior.created)>=60000)
      history.unshift({...prior.current,savedAt:prior.updated});
    const trimmed=history.length>12;
    history.splice(12);
    docs.put({id:session.id,created:prior?.created??now,rev:session.rev+1,
      updated:now,current:snap.data,history});
    if(trimmed || (prior && Object.values(prior.current.files).some(id=>!Object.values(snap.data.files).includes(id))))
      await pruneMedia(docs,media);
  });
}

let active=null, timer, tail=Promise.resolve(), enabled=false;
const report=(text,bad=false)=>{
  $('saveState').textContent=text;
  $('saveState').classList.toggle('failed',bad);
};
function failure(err){
  return err.name==='QuotaExceededError'?'Browser storage full. Free space and retry.':err.message||'Storage unavailable';
}
function save(manual=false){
  clearTimeout(timer);
  timer=null;
  const session=active;
  if(!session || session.file!==state.audioFile || audio.error || !Number.isFinite(audio.duration)) return tail;
  const snap=snapshot();
  const key=JSON.stringify(snap.data);
  if(!manual && key===session.last){
    if(!session.pending && $('saveState').textContent==='Saving…') report('Saved locally');
    return tail;
  }
  session.last=key;
  session.pending=snap;
  report('Saving…');
  tail=tail.catch(()=>{}).then(async()=>{
    await write(session,snap,manual);
    session.rev++;
    if(session.pending===snap){
      session.pending=null;
      if(active===session){
        $('recoverProject').hidden=true;
        $('saveState').title='Save a version';
        if(!timer) report(manual?'Version saved':'Saved locally');
      }
    }
  }).catch(err=>{
    if(session.pending===snap) session.last=session.pending=null;
    if(active===session){
      report('Not saved',true);
      $('saveState').title=failure(err);
      $('recoverProject').hidden=false;
      $('libraryStatus').textContent=failure(err);
    }
    throw err;
  });
  tail.catch(()=>{});
  return tail;
}
export function queueProject(){
  if(!active || active.file!==state.audioFile) return;
  clearTimeout(timer);
  timer=setTimeout(()=>{save();},350);
}
export function leaveProject(){
  if(!enabled) return;
  save();
  active=null;
  $('saveState').hidden=true;
  const url=new URL(location.href);
  if(url.searchParams.has('project')){
    url.searchParams.delete('project');
    history.replaceState(null,'',url);
  }
}
function navigate(id){
  const url=new URL(location.href);
  if(id) url.searchParams.set('project',id);
  else url.searchParams.delete('project');
  location.assign(url);
}

export async function readProject(){
  const id=new URL(location.href).searchParams.get('project');
  if(!id) return null;
  try{
    const result=await transaction('readonly',async(docs,media)=>{
      const doc=await request(docs.get(id));
      if(!doc) throw Error('Project not found on this device.');
      const files={};
      for(const [kind,key] of Object.entries(doc.current.files)){
        const file=await request(media.get(key));
        if(!file) throw Error('A project file is missing.');
        files[kind]=file;
        fileIds.set(file,key);
      }
      return {id,rev:doc.rev,data:doc.current,files};
    });
    const {prefs,options}=result.data;
    applySettings(prefs);
    for(const k of extras) if(typeof options[k]===typeof state[k]) state[k]=options[k];
    $('projectName').value=result.data.name;
    return result;
  }catch(err){
    $('storageHint').textContent=failure(err);
    return null;
  }
}

export function startProject(saved){
  if(!enabled || !Number.isFinite(audio.duration) || audio.error) return;
  if(saved){
    Object.assign(lyr,saved.data.lyrics);
    lyr.loaded=!!lyr.lines.length;
    sequence.cuts=validCuts(saved.data.cuts,audio.duration);
    rebuildTimed();
    $('lyrOff').value=lyr.offsetMs;
    $('lyrOffVal').textContent=(lyr.offsetMs/1000).toFixed(2)+' s';
    lyrStatus(lyr.loaded?'Restored project lyrics':'');
    audio.currentTime=Math.min(saved.data.position,audio.duration);
  }
  active={id:saved?.id??uid(),rev:saved?.rev??0,file:state.audioFile};
  $('saveState').hidden=false;
  $('recoverProject').hidden=true;
  $('saveState').title='Save a version';
  if(saved){
    active.last=JSON.stringify(snapshot().data);
    report('Saved locally');
  }else save();
}

function element(tag,text){
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}
function action(label,fn){
  const button=element('button',label);
  button.onclick=()=>perform(fn);
  return button;
}
let busy=false;
async function perform(fn){
  if(busy) return;
  busy=true;
  $('libraryStatus').textContent='';
  try{await fn();}
  catch(err){
    $('libraryStatus').textContent=failure(err);
    if(!$('projectsDialog').open) $('projectsDialog').showModal();
  }finally{busy=false;}
}

async function exportProject(id){
  if(active?.id===id) await save();
  $('libraryStatus').textContent='Preparing backup…';
  const {doc,media}=await transaction('readonly',async(docs,store)=>{
    const doc=await request(docs.get(id));
    if(!doc) throw Error('Project no longer available.');
    const media=new Map();
    for(const entry of [doc.current,...doc.history]){
      for(const key of Object.values(entry.files)){
        if(!media.has(key)) media.set(key,await request(store.get(key)));
      }
    }
    return {doc,media};
  });
  const backup=await packProject(doc,media);
  const link=document.createElement('a');
  link.download=doc.current.name.replace(/[<>:"/\\|?*]/g,'_').slice(0,96)+'.vbproject';
  link.href=URL.createObjectURL(backup);
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  $('libraryStatus').textContent='Download requested · '+(backup.size/1048576).toFixed(1)+' MiB';
}

async function importProject(file){
  await save();
  $('libraryStatus').textContent='Checking backup…';
  const {current,history,media}=await unpackProject(file,uid);
  $('libraryStatus').textContent='Saving imported project…';
  const id=uid(), now=Date.now();
  await transaction('readwrite',async(docs,store)=>{
    const projects=await request(docs.getAll());
    const names=new Set(projects.map(doc=>doc.current.name));
    const base=current.name.slice(0,76);
    for(let n=1;names.has(current.name);n++)
      current.name=base+' · imported'+(n===1?'':' '+n);
    for(const [key,blob] of media) store.add(blob,key);
    docs.add({id,rev:1,created:now,updated:now,current,history});
  });
  navigate(id);
}

async function copy(doc,version){
  const id=uid(), now=Date.now();
  await transaction('readwrite',async docs=>{
    const source=await request(docs.get(doc.id));
    if(!source || source.rev!==doc.rev) throw Error('Project changed. Reopen Projects and try again.');
    const data=version||source.current;
    const suffix=version?' · restored':' · copy';
    const current={...data,name:data.name.slice(0,96-suffix.length)+suffix};
    docs.add({id,rev:1,created:now,updated:now,current,history:[]});
  });
  return id;
}
const date=t=>new Date(t).toLocaleString();
async function renderLibrary(){
  const target=$('projectList');
  const projects=(await list()).sort((a,b)=>b.updated-a.updated);
  $('saveVersion').disabled=!active;
  target.replaceChildren();
  if(!projects.length) target.append(element('p','Choose a song to create your first project.'));
  for(const doc of projects){
    const row=document.createElement('article');
    const current=doc.id===active?.id;
    const name=element('h3',doc.current.name);
    if(current) name.append(element('small','Current'));
    const info=element('p',[fmtTime(doc.current.duration),doc.current.cuts.length?doc.current.cuts.length+1+' scenes':'1 scene',date(doc.updated)].join(' · '));
    const controls=document.createElement('div');
    controls.append(action(current?'Continue':'Open',async()=>{
      if(current) return $('projectsDialog').close();
      await save();
      navigate(doc.id);
    }), action('Duplicate',async()=>{
      await save();
      navigate(await copy(doc));
    }));
    controls.append(action('Export .vbproject',()=>exportProject(doc.id)));
    const history=element('section','');
    history.hidden=true;
    if(doc.history.length){
      controls.append(action('History ('+doc.history.length+')',()=>{history.hidden=!history.hidden;}));
      for(const entry of doc.history){
        const line=element('div','');
        line.append(element('span',(entry.manual?'Saved':'Auto')+' · '+date(entry.savedAt)),
          action('Restore as copy',async()=>{
            await save();
            navigate(await copy(doc,entry));
          }));
        history.append(line);
      }
    }
    if(!current) controls.append(action('Delete',async()=>{
      if(!confirm('Delete “'+doc.current.name+'” and all its versions from this browser?')) return;
      await transaction('readwrite',async(docs,media)=>{
        const latest=await request(docs.get(doc.id));
        if(latest?.rev!==doc.rev) throw Error('Project changed. Reopen Projects and try again.');
        docs.delete(doc.id);
        await pruneMedia(docs,media);
      });
      await renderLibrary();
      await recent();
    }));
    row.append(name,info,controls,history);
    target.append(row);
  }
}
async function recent(){
  const button=$('resumeProject');
  button.hidden=true;
  try{
    const doc=(await list()).sort((a,b)=>b.updated-a.updated)[0];
    if(!doc || active) return;
    button.textContent='Resume · '+doc.current.name;
    button.hidden=false;
    button.onclick=()=>navigate(doc.id);
  }catch{ $('storageHint').textContent='Browser storage unavailable. Changes will not be saved.'; }
}
export function initProjects(demo,recording){
  if(demo){$('projectsBtn').hidden=true;return;}
  enabled=true;
  const dialog=$('projectsDialog');
  dialog.oncancel=e=>{if(busy) e.preventDefault();};
  $('importProject').onclick=()=>{if(!busy) $('projectFile').click();};
  $('projectFile').onchange=e=>{
    const file=e.target.files[0];
    e.target.value='';
    if(file) perform(()=>importProject(file));
  };
  $('projectsBtn').onclick=()=>perform(async()=>{
    if(recording()){
      $('status').textContent='Finish recording before switching projects.';
      return;
    }
    audio.pause();
    dialog.showModal();
    await save().catch(()=>{});
    await renderLibrary();
  });
  $('recoverProject').onclick=()=>perform(async()=>{
    const snapshotCopy=snapshot();
    snapshotCopy.data.name=snapshotCopy.data.name.slice(0,89)+' · copy';
    const id=uid();
    await write({id,rev:0},snapshotCopy,false);
    navigate(id);
  });
  $('closeProjects').onclick=()=>{if(!busy) dialog.close();};
  $('newProject').onclick=()=>perform(async()=>{
    await save();
    navigate(null);
  });
  $('saveVersion').onclick=$('saveState').onclick=()=>perform(async()=>{
    if(!active) return;
    await save(true);
    if(dialog.open){
      await renderLibrary();
      $('libraryStatus').textContent='Version saved. The latest 12 checkpoints are kept.';
    }
  });
  for(const event of ['input','change','click','keydown','pointerup','toggle'])
    document.addEventListener(event,e=>{
      if(dialog.open || e.target.closest?.('#projectsDialog,#saveState,#projectsBtn')) return;
      if(active && event==='input') report('Saving…');
      queueProject();
    },true);
  onLyricsChange(queueProject);
  for(const event of ['pause','seeked','vb:tagsdone','vb:artdone']) audio.addEventListener(event,queueProject);
  document.addEventListener('visibilitychange',()=>{ if(document.hidden) save(); });
  addEventListener('pagehide',()=>save());
  recent();
}
