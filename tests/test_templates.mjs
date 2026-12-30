// Smart Create's templates (js/edit/templates.js) and the planner that builds
// proposals from them (js/edit/arrange.js).
//
//   node tests/test_templates.mjs            everything
//   node tests/test_templates.mjs --golden   the golden samples alone; they need
//                                            nothing but propose()
//   node tests/test_templates.mjs --record   records them again: only when the
//                                            proposals are meant to change
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const flag=name=>process.argv.includes('--'+name);
// config.js reads this once, so reduced motion has a process of its own.
const reduced=flag('reduced');
globalThis.matchMedia=()=>({matches:reduced});
const {propose}=await import('../js/edit/arrange.js');
const {state}=await import('../js/core/state.js');
const {FORMATS}=await import('../js/core/format.js');
const {subjectIn}=await import('../js/render/photo.js');

/* ---------------- songs ---------------- */

// [kind, end, power, group]
const laid=(list,bpm=120)=>({duration:list.at(-1)[1],bpm,sections:list.map(([kind,end,power,group=0],i)=>
  ({start:list[i-1]?.[1]??0,end,kind,label:kind,power,group,vocal:null}))});
const range=(n,make)=>Array.from({length:n},(_,i)=>make(i));
// Strong hits every four seconds or so, and energy that swells towards 70 %.
const planned=(duration,hits=range(Math.floor(duration/4),i=>i*4+1+(i%3)*.25))=>({duration,cuts:[],hits,
  energy:range(Math.round(duration*8),i=>Math.round(100*Math.max(0,1-Math.abs(i/(duration*8)-.7)*2))/100)});
// `rate` words a second, or no word times.
const sung=(duration,rate,count=7,every=5)=>range(Math.max(1,Math.floor((duration-15)/every)),i=>{
  const time=13+i*every, list=range(count,k=>'la na oh hey'.split(' ')[k%4]);
  return {time,end:time+every-.5,text:list.join(' '),words:rate?list.map((text,k)=>({text,time:time+k/rate})):null};
});

const pop=laid([['intro',14,.2],['verse',40,.45,1],['prechorus',50,.6,3],['chorus',72,.85,2],['verse',94,.5,1],
  ['chorus',116,.95,2],['bridge',130,.4,4],['chorus',152,.9,2],['outro',164,.2]]);
const swing=laid(range(8,i=>i%2?['chorus',(i+1)*11,.8,2]:['verse',(i+1)*11,.5,1]));
const overlong=laid([['verse',20,.5,1],['chorus',70,.8,2],['chorus',120,.8,2],['verse',150,.5,1],['chorus',180,.8,2],['verse',200,.5,1]]);
const flat=laid([['intro',8,.4],['verse',119.5,.55,1],['outro',150,.3]]);
const lone=duration=>laid([['instrumental',duration,.5]]);
const SONGS={
  ordinary:{plan:planned(164),structure:pop,lines:sung(164,2)},
  // Words of a slow song, a fast one in long lines, and only the times of lines.
  slow:{plan:planned(164),structure:pop,lines:sung(164,1,3)},
  fast:{plan:planned(164),structure:pop,lines:sung(164,6,16)},
  'no word times':{plan:planned(164),structure:pop,lines:sung(164,0)},
  'no lyrics':{plan:planned(164),structure:pop,lines:[]},
  'one section':{plan:planned(120),structure:lone(120),lines:sung(120,2)},
  'repeated chorus':{plan:planned(88,[]),structure:swing,lines:[]},
  // Its first chorus takes 100 s, in two halves that look alike.
  overlong:{plan:planned(200),structure:overlong,lines:sung(200,2)},
  'no chorus':{plan:planned(150),structure:flat,lines:sung(150,0,16)},
  // Nor anything long enough for a second camera.
  even:{plan:planned(66),structure:laid([['verse',22,.5,1],['bridge',44,.6,3],['verse',66,.5,1]]),lines:[]},
  // Two peaks with a verse between them that is shorter than some cut.
  'tight peaks':{plan:planned(104),structure:laid([['intro',17,.2],['chorus',29,.8,2],['verse',36.5,.5,1],['drop',44,.8,2],
    ['chorus',58,.8,2],['verse',89,.5,1],['chorus',104,.8,2]],null),lines:sung(104,2)},
  // Instrumental parts: one that sounds like the drop, the others as loud as they are.
  instrumental:{plan:planned(140),structure:laid([['instrumental',30,.2],['instrumental',60,.4,2],['drop',80,.9,2],
    ['break',95,.2],['instrumental',140,.15]]),lines:[]},
  'loud instrumental':{plan:planned(140),structure:laid([['intro',10,.5],['instrumental',90,.8,1],['instrumental',140,.75,3]]),lines:[]},
  short:{plan:planned(32),structure:laid([['verse',14,.4,1],['chorus',32,.9,2]]),lines:sung(32,2)},
  'very short':{plan:planned(5),structure:lone(5),lines:[]},
  'no analysis':{plan:{duration:60},structure:null,lines:[{time:10,end:14,words:true}]},
};

/* ---------------- cases ---------------- */

const frames=(point,place)=>Object.fromEntries(Object.values(FORMATS).map(f=>[f.name,{place,
  ...subjectIn({width:1200,height:1600},{fit:'cover',zoom:100,x:0,y:0,focus:point,focusSize:12},f,place)}]));
// Each as [what it is, input]. With reduced motion a few songs are enough.
function* cases(){
  for(const [song,input] of Object.entries(SONGS)){
    if(reduced && !['ordinary','no lyrics','overlong','one section'].includes(song)) continue;
    const rounds=range(reduced?2:4,i=>i);
    for(const round of song==='ordinary' && !reduced?[...rounds,4,5]:rounds) yield [[song,'no photo','round '+round].join(', '),{...input,round}];
    for(const mode of ['image','both']) for(const format of ['vertical','wide']) for(const palette of [true,false])
      // Further rounds for the longer lists of visualisers.
      for(const round of !reduced && song==='ordinary' && mode==='both' ? [...rounds,4,5,6,7,8,9] : rounds)
        yield [[song,mode,format,palette?'palette':'no palette','round '+round].join(', '),
          {...input,round,photo:{mode,palette,format,lyrics:!!input.lines.length,
            frames:frames(round%2?[.5,.9]:[],round%2?'top':'default')}}];
  }
}

/* ---------------- the fixture ---------------- */

/* What repeats is stored once and named by its index:
     common     what every style has the same
     styles     the other values of a style in the order of `keys`, without its theme
     edits      a proposal's scenes, the base first: [time, name, transition,
                photo transition, style], with - for what isn't there
     texts      [id, name, tagline]
     proposals  [text, theme, highlight, amount or null, edit]
     cases      what it is: its proposals in order
*/
const FILE=fileURLToPath(new URL(`fixtures/smart-create${reduced?'-reduced':''}.json`,import.meta.url));
function pack(results){
  const all=results.flatMap(([,list])=>list.flatMap(p=>[p.base,...p.cuts])).map(s=>s.style), [first]=all;
  const same=key=>all.every(style=>JSON.stringify(style[key])===JSON.stringify(first[key]));
  const names=Object.keys(first).filter(key=>key!=='theme'), keys=names.filter(key=>!same(key));
  const common=Object.fromEntries(names.filter(same).map(key=>[key,first[key]]));
  const tables={texts:new Map,styles:new Map,edits:new Map,proposals:new Map};
  const put=(table,value)=>{ const map=tables[table], text=JSON.stringify(value);
    if(!map.has(text)) map.set(text,map.size);
    return map.get(text); };
  const cases=Object.fromEntries(results.map(([what,list])=>[what,list.map(({id,name,tagline,base,cuts,highlight,amount})=>
    put('proposals',[put('texts',[id,name,tagline]),base.style.theme,highlight,amount??null,
      put('edits',[base,...cuts].map(s=>[s.time??'-',s.name,s.transition??'-',s.photo??'-',
        put('styles',keys.map(key=>s.style[key]))]))]))]));
  const rows=list=>'[\n'+list.join(',\n')+'\n]';
  return '{"common":'+JSON.stringify(common)+',\n"keys":'+JSON.stringify(keys)+',\n'+Object.entries(tables).map(([name,map])=>`"${name}":`+rows([...map.keys()])).join(',\n')+
    ',\n"cases":{\n'+Object.entries(cases).map(([what,list])=>JSON.stringify(what)+':'+JSON.stringify(list)).join(',\n')+'\n}}\n';
}
function unpack(text){
  const {common,keys,texts,styles,edits,proposals,cases}=JSON.parse(text);
  return Object.entries(cases).map(([what,list])=>[what,list.map(n=>{
    const [text,theme,highlight,amount,edit]=proposals[n], [id,name,tagline]=texts[text];
    const [base,...cuts]=edits[edit].map(([time,name,transition,photo,style])=>({...(time!=='-' && {time}),name,
      ...(transition!=='-' && {transition}),...(photo!=='-' && {photo}),
      style:{...common,...Object.fromEntries(keys.map((key,i)=>[key,styles[style][i]])),theme}}));
    return {id,name,tagline,base,cuts,highlight,...(amount!==null && {amount})};
  })]);
}
// Every place where two results differ, as [path, is, was].
function* differences(is,was,path=''){
  if(Object.is(is,was)) return;
  if(!is || !was || typeof is!=='object' || typeof was!=='object' || Array.isArray(is)!==Array.isArray(was))
    return yield [path,is,was];
  for(const key of new Set([...Object.keys(was),...Object.keys(is)])){
    const at=Array.isArray(was)?`${path}[${key}]`:path?path+'.'+key:key;
    if(!Object.hasOwn(is,key) || !Object.hasOwn(was,key)) yield [at,Object.hasOwn(is,key)?is[key]:'missing',Object.hasOwn(was,key)?was[key]:'missing'];
    else yield* differences(is[key],was[key],at);
  }
}

/* ---------------- golden samples ---------------- */

{
  const own={typeSource:'artist',customBgColor:'#123456',customAccents:['#111111','#222222','#333333']};
  const before=structuredClone({typeSource:state.typeSource,customBgColor:state.customBgColor,customAccents:state.customAccents});
  Object.assign(state,own);
  const results=[...cases()].map(([what,input])=>[what,propose(input)]);
  Object.assign(state,before);
  if(flag('record')){
    const text=pack(results);
    assert.deepEqual(unpack(text),results,'the fixture says everything');
    writeFileSync(FILE,text);
    console.log('Recorded',results.length,'cases,',Math.round(text.length/1024),'KB:',FILE);
  }
  const golden=unpack(readFileSync(FILE,'utf8'));
  assert.deepEqual(results.map(([what])=>what),golden.map(([what])=>what),'the cases are those recorded');
  const show=value=>JSON.stringify(value)?.slice(0,120)??String(value);
  const wrong=results.flatMap(([what,list],i)=>{
    const found=[...differences(list,golden[i][1])];
    return found.length?[`  ${what}: ${found.length} difference${found.length>1?'s':''}\n`+
      found.slice(0,4).map(([path,is,was])=>`    ${path} is ${show(is)}, was ${show(was)}`).join('\n')]:[];
  });
  if(wrong.length){
    console.error(`Smart Create${reduced?' with reduced motion':''} differs from the golden samples in ${wrong.length} of ${results.length} cases:\n`+
      wrong.slice(0,5).join('\n')+(wrong.length>5?`\n  and ${wrong.length-5} more`:''));
    process.exit(1);
  }
  console.log(`Golden samples passed${reduced?' with reduced motion':''}:`,results.length,'cases');
}
if(reduced) process.exit();
{
  const {status,error}=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--reduced',...(flag('record')?['--record']:[])],
    {stdio:['ignore','inherit','inherit']});
  if(error) throw error;
  if(status) process.exit(1);
}
if(flag('golden') || flag('record')) process.exit();

/* ---------------- the built-in templates ---------------- */

const {BUILT_IN,FORMAT,checkTemplate,loadTemplates,library,getTemplate,templateKey}=await import('../js/edit/templates.js');
const {prepareSong,buildProposal}=await import('../js/edit/arrange.js');
const {SCHEMA}=await import('../js/core/schema.js');
const {validCuts,validStyle}=await import('../js/edit/looks.js');
const {LYRIC_ANIMS}=await import('../js/core/config.js');

// The three the dialog shows, and whatever else is built in.
const SHOWN={visual:['visual/cinematic','visual/kinetic','visual/graphic'],photo:['photo/cinematic','photo/dynamic','photo/minimal']};
const KEYS=BUILT_IN.map(templateKey), builtIn=key=>BUILT_IN.find(raw=>templateKey(raw)===key);
for(const raw of BUILT_IN) assert.deepEqual(checkTemplate(raw),[]);
for(const key of [...SHOWN.visual,...SHOWN.photo]) assert(KEYS.includes(key),key);
assert.deepEqual([...library().templates.keys()],KEYS);
assert.deepEqual(library().refused,[]);
assert.equal(library(),library(),'read once');
assert.notEqual(FORMAT,SCHEMA,'nothing to do with stored projects');
for(const key of KEYS) assert.equal(templateKey(getTemplate(key)),key);
assert.throws(()=>getTemplate('photo/kinetic'),/No template "photo\/kinetic"/);

/* ---------------- one proposal at a time ---------------- */

const brief=(mode,more={})=>({mode,palette:true,format:'vertical',lyrics:true,frames:frames([.5,.4],'default'),...more});
const build=(input,key,options)=>buildProposal(prepareSong(input),getTemplate(key),options);
{
  const frozen=value=>!value || typeof value!=='object' || Object.isFrozen(value) && Object.values(value).every(frozen);
  for(const [name,input] of Object.entries(SONGS)){
    const before=JSON.stringify(input), song=prepareSong(input), prepared=JSON.stringify(song);
    assert(frozen(song),name);
    // One preparation serves every template, mode and round, in any order.
    for(const round of [2,0]) for(const photo of [null,brief('image'),brief('both')]){
      const whole=propose({...input,round,photo}), keys=SHOWN[photo?'photo':'visual'], about=JSON.stringify(photo);
      const taken=new Set();
      assert.deepEqual(keys.map(key=>buildProposal(song,getTemplate(key),{round,photo,taken})),whole,name+': all three');
      for(const i of [2,0,1]){
        // On its own a template doesn't know what the others show. The first one
        // never has to give way, nor any without a visualiser.
        const alone=buildProposal(song,getTemplate(keys[i]),{round,photo});
        if(!i || photo?.mode!=='both') assert.deepEqual(alone,whole[i],name+': '+keys[i]);
        else assert.deepEqual(alone.cuts.map(c=>[c.time,c.name,c.photo]),whole[i].cuts.map(c=>[c.time,c.name,c.photo]));
        assert.deepEqual(buildProposal(song,getTemplate(keys[i]),{round,photo}),alone,'the same again');
      }
      assert.equal(JSON.stringify(photo),about);
    }
    assert.equal(JSON.stringify(song),prepared,name+': the prepared song is left alone');
    assert.equal(JSON.stringify(input),before,name+': so is the input');
  }
  // The caller's own objects are neither kept nor frozen.
  const input=structuredClone(SONGS.ordinary), song=prepareSong(input), was=buildProposal(song,getTemplate(KEYS[0]));
  input.structure.sections[1].start=1; input.plan.hits.length=0; input.lines[0].time=0;
  assert.deepEqual(buildProposal(song,getTemplate(KEYS[0])),was);
  // What was built can be changed without a trace in the template.
  was.base.style.fxGrain=99; was.cuts.length=0;
  assert.notDeepEqual(buildProposal(song,getTemplate(KEYS[0])),was);
}
assert.throws(()=>prepareSong({plan:{duration:0}}),/No audio to analyse/);
assert.throws(()=>build(SONGS.ordinary,'visual/kinetic',{photo:brief('image')}),/^Error: visual\/kinetic cannot be used with a photo alone$/);
assert.throws(()=>build(SONGS.ordinary,'visual/kinetic',{photo:brief('both')}),/visual\/kinetic cannot be used with a photo and a visualiser/);
assert.throws(()=>build(SONGS.ordinary,'photo/minimal'),/photo\/minimal cannot be used without an animated photo/);

/* ---------------- a definition of one's own ---------------- */

const own=(key,change=()=>{})=>{ const raw=structuredClone(builtIn(key)); change(raw); return raw; };
{
  // What used to belong to Dynamic and Cinematic alone.
  const raw=own('photo/minimal',t=>Object.assign(t,{id:'mine',modes:['image'],punch:true,growth:1,least:{fxGrain:7},fx:{...t.fx,fxGrain:9}}));
  delete raw.visuals; delete raw.shows;
  const before=JSON.stringify(raw);
  const {base,cuts}=buildProposal(prepareSong(SONGS.ordinary),raw,{photo:brief('image')}), scenes=[base,...cuts];
  assert(scenes.some(s=>s.style.flash) && scenes.every(s=>s.style.fxGrain>=7));
  assert.deepEqual(validCuts(cuts,164),cuts);
  assert.deepEqual(validStyle(base.style),base.style);
  assert.equal(JSON.stringify(raw),before);
  assert(!Object.isFrozen(raw),'the caller\'s definition stays the caller\'s');
  assert.throws(()=>buildProposal(prepareSong(SONGS.ordinary),raw,{photo:brief('both')}),/photo\/mine cannot be used with a photo and a visualiser/);
  // The least a template can say: two parts, one of everything.
  const small=own('visual/kinetic',t=>Object.assign(t,{id:'small',looks:[{verse:'Silk',peak:'Pulse'}],themes:['soda'],moves:{verse:'cut',peak:'cut',extra:'cut'}}));
  for(const [name,input] of Object.entries(SONGS)) for(const round of [0,1]){
    const found=buildProposal(prepareSong(input),small,{round});
    assert.deepEqual(validCuts(found.cuts,input.plan.duration),found.cuts,name);
    assert.deepEqual(validStyle(found.base.style),found.base.style,name);
  }
}

/* ---------------- what is refused, and why ---------------- */

const V='visual/graphic', P='photo/dynamic';
const REFUSED=[
  // Unknown names.
  [V,t=>{ t.looks[1].lift='Silkk'; },'looks[1].lift: unknown look "Silkk"'],
  [V,t=>{ t.looks[0].verse='constructor'; },'looks[0].verse: unknown look "constructor"'],
  [V,t=>{ t.themes[2]='sunset'; },'themes[2]: unknown theme "sunset"'],
  [V,t=>{ t.themes=['image']; },'themes[0]: theme "image" has no colours of its own'],
  [V,t=>{ t.font='toString'; },'font: unknown font "toString"'],
  [V,t=>{ t.timed.mid='wobble'; },'timed.mid: unknown lyric animation "wobble"'],
  [V,t=>{ t.moves.peak='wipe'; },'moves.peak: unknown transition "wipe"'],
  [V,t=>{ t.fx.fxBlur=3; },'fx.fxBlur: is not a known name here'],
  [V,t=>{ t.fonts=['serif']; },'fonts: is not a known name here'],
  [P,t=>{ t.visuals[1]='lava'; },'visuals[1]: unknown visualiser "lava"'],
  [P,t=>{ t.fonts[0]='comic'; },'fonts[0]: unknown font "comic"'],
  [P,t=>{ t.photos[2].extra='wipe'; },'photos[2].extra: unknown photo transition "wipe"'],
  [P,t=>{ t.shows=['chorus']; },'shows[0]: unknown part "chorus"'],
  [P,t=>{ t.looks[0].chorus='Impact'; },'looks[0].chorus: is not a known name here'],
  // Ranges.
  [V,t=>{ t.fx.fxZoom=101; },'fx.fxZoom: 101 is not a number fxZoom allows'],
  [V,t=>{ t.fx.fxZoom=-1; },'fx.fxZoom: -1 is not a number fxZoom allows'],
  [V,t=>{ t.fx.shakeIntensity=NaN; },'fx.shakeIntensity: NaN is not a number shakeIntensity allows'],
  [V,t=>{ t.fx.fxGrain='44'; },'fx.fxGrain: "44" is not a number fxGrain allows'],
  [V,t=>{ t.size=60; },'size: 60 is not a number lyrSize allows on top of 106'],
  [V,t=>{ t.size=null; },'size: null is not a number lyrSize allows on top of 106'],
  [V,t=>{ t.long=0; },'long: 0 is not a number from 4 to 600'],
  [V,t=>{ t.spread=Infinity; },'spread: Infinity is not a number from 0.25 to 4'],
  [P,t=>{ t.amounts[1]=140; },'amounts[1]: 140 is not a number from 0 to 100'],
  [P,t=>{ t.growth='1'; },'growth: "1" is not a number from 0 to 2'],
  [P,t=>{ t.least={fxGrain:30}; },'least.fxGrain: 30 is above its fx, 8'],
  // Empty and missing.
  [V,t=>{ t.looks=[]; },'looks: is empty'],
  [V,t=>{ t.looks[0]={}; },'looks[0].verse: is missing','looks[0].peak: is missing'],
  [V,t=>{ delete t.looks[2].peak; },'looks[2].peak: is missing'],
  [V,t=>{ delete t.moves.calm; },'moves.calm: is missing'],
  [V,t=>{ delete t.moves.extra; },'moves.extra: is missing'],
  [V,t=>{ t.fx={}; },'fx.fxZoom: is missing','fx.fxVignette: is missing'],
  [V,t=>{ delete t.lines.fast; },'lines.fast: is missing'],
  [V,t=>{ delete t.themes; },'themes: is missing'],
  [P,t=>{ delete t.photos[1].lift; },'photos[1].lift: is missing'],
  [P,t=>{ t.visuals=[]; },'visuals: is empty'],
  [P,t=>{ delete t.shows; },'shows: is missing'],
  [P,t=>{ delete t.punch; },'punch: is missing'],
  // Lyric animations that wouldn't work there.
  [V,t=>{ t.lines.slow='pop'; },'lines.slow: lyric animation "pop" needs word times'],
  [P,t=>{ t.lines[0]='reveal'; },'lines[0]: lyric animation "reveal" needs word times'],
  [P,t=>{ t.timed[2]='poster'; },'timed[2]: lyric animation "poster" cannot be set as a block over a photo'],
  // Modes, identity and versions.
  [V,t=>{ t.modes=['off','image']; },'modes[1]: mode "image" does not go with the family "visual"'],
  [P,t=>{ t.modes=['off']; },'modes[0]: mode "off" does not go with the family "photo"'],
  [P,t=>{ t.modes=['video']; },'modes[0]: unknown mode "video"'],
  [P,t=>{ t.modes=[]; },'modes: is empty'],
  [V,t=>{ t.format=2; },'format: 2 is not supported, only 1'],
  [V,t=>{ delete t.format; },'format: undefined is not supported, only 1'],
  [V,t=>{ t.revision=0; },'revision: 0 is not a whole number from 1'],
  [V,t=>{ t.name=' '; },'name: " " is not a text of 1 to 40 characters'],
];
for(const [key,change,...expected] of REFUSED){
  const raw=own(key,change), errors=checkTemplate(raw);
  for(const text of expected) assert(errors.includes(`${key}, ${text}`),`${text}\n  in: ${errors.join('\n      ')}`);
  if(expected.length===1) assert.equal(errors.length,1,errors.join('\n'));
  assert.throws(()=>buildProposal(prepareSong(SONGS.ordinary),raw,{photo:key===P?brief('both'):null}),
    error=>!(error instanceof TypeError) && error.message.startsWith(key+', '));
}
assert.deepEqual(checkTemplate(own(V,t=>{ t.id='No Spaces'; })),['visual/No Spaces, id: "No Spaces" is not a name of small letters, digits and hyphens']);
assert.deepEqual(checkTemplate(own(V,t=>{ delete t.id; })),['A template, id: is missing']);
assert.deepEqual(checkTemplate(own(V,t=>{ t.family='video'; })),['video/graphic, family: unknown family "video"']);

// Anything at all in place of any field, or of the whole: a reason, never a crash.
{
  const cyclic={}; cyclic.self=cyclic;
  const odd=[undefined,null,0,-1,NaN,Infinity,1n,'','x',true,Symbol('x'),()=>{},[],[null],[[]],Array(2),{},{x:1},
    Object.create(null),cyclic,new Map,new Date(0)];
  for(const raw of odd){
    const errors=checkTemplate(raw);
    assert(errors.length && errors.every(text=>text.startsWith('A template')));
    assert.equal(loadTemplates([raw]).refused[0].errors.length,errors.length);
  }
  assert.deepEqual(checkTemplate({get format(){ throw Error('no'); }}),['A template: cannot be read, no']);
  function* places(value){
    for(const key of Object.keys(value)){
      yield [value,key];
      if(value[key] && typeof value[key]==='object') yield* places(value[key]);
    }
  }
  let tried=0, fine=0;
  for(const key of [V,P]){
    const raw=own(key);
    for(const [holder,name] of [...places(raw)]) for(const value of odd){
      const was=holder[name];
      holder[name]=value;
      const errors=checkTemplate(raw), what=`${key} ${name} ${typeof value}`;
      assert(errors.every(text=>typeof text==='string' && !/cannot be read/.test(text)),what);
      // What passes has to work.
      if(errors.length) assert.equal(loadTemplates([raw]).templates.size,0);
      else{
        for(const input of [SONGS.ordinary,SONGS['no lyrics'],SONGS['one section']])
          assert(validStyle(buildProposal(prepareSong(input),raw,{photo:key===P?brief('both'):null}).base.style),what);
        fine++;
      }
      holder[name]=was;
      tried++;
    }
  }
  assert(tried>1000 && fine>10 && fine<tried/5,tried+' '+fine);
}

/* ---------------- one bad definition among good ones ---------------- */
{
  const bad=own(P,t=>{ t.fonts=[]; }), twin=own('visual/kinetic',t=>{ t.name='Twin'; });
  const {templates,refused}=loadTemplates([builtIn('visual/cinematic'),null,bad,builtIn('visual/kinetic'),twin,builtIn('photo/minimal')]);
  assert.deepEqual([...templates.keys()],['visual/cinematic','visual/kinetic','photo/minimal']);
  assert.equal(templates.get('visual/kinetic').name,'Kinetic','the first of two stays');
  assert.deepEqual(refused,[{key:'template 2',errors:['template 2: null instead of a definition']},
    {key:'photo/dynamic',errors:['photo/dynamic, fonts: is empty']},{key:'visual/kinetic',errors:['visual/kinetic, id: is already taken']}]);
  // The same id in the other family is another template.
  assert.equal(loadTemplates([builtIn('visual/cinematic'),builtIn('photo/cinematic')]).templates.size,2);
  const kept=templates.get('visual/kinetic');
  assert.throws(()=>{ kept.fx.fxZoom=0; },TypeError);
  assert.notEqual(kept,builtIn('visual/kinetic'));
  for(const raw of [null,undefined,{},'x']) assert.match(loadTemplates(raw).refused[0].errors[0],/instead of a list/);
}
// Whatever is offered around a photo works there.
for(const raw of BUILT_IN) if(raw.family==='photo'){
  for(const name of [...raw.timed,...raw.lines]) assert(LYRIC_ANIMS[name].block);
  for(const name of raw.lines) assert(!LYRIC_ANIMS[name].word);
}
console.log('Templates passed:',REFUSED.length,'reasons to refuse one');
