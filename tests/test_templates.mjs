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
const {subjectIn,frameBrief,tryPlaces,analysePixels,visualCover,visualBehind,phraseBox}=await import('../js/render/photo.js');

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
if(reduced){
  // A single template asks for no movement either, unless told otherwise.
  if(!flag('golden') && !flag('record')){
    const {prepareSong,buildProposal}=await import('../js/edit/arrange.js'), {getTemplate}=await import('../js/edit/templates.js');
    const song=prepareSong(SONGS.ordinary), photo={mode:'image',palette:true,format:'vertical',lyrics:true,frames:frames([.5,.4],'default')};
    for(const key of ['photo/dark-trap','photo/dynamic','visual/dark-trap','visual/kinetic']){
      const {base,cuts}=buildProposal(song,getTemplate(key),{photo:key.startsWith('photo')?photo:null});
      assert(cuts.length && cuts.every(c=>c.transition==='cut' && c.photo!=='pulse'));
      for(const {style} of [base,...cuts]) assert(!style.flash && !style.shake && !style.particles && !style.fxZoom && !style.fxGlitch,key);
    }
  }
  process.exit();
}
{
  const {status,error}=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--reduced',...['--record','--golden'].filter(name=>process.argv.includes(name))],
    {stdio:['ignore','inherit','inherit']});
  if(error) throw error;
  if(status) process.exit(1);
}
if(flag('golden') || flag('record')) process.exit();

/* ---------------- the built-in templates ---------------- */

const {BUILT_IN,CINEMATIC,FORMAT,checkTemplate,loadTemplates,library,getTemplate,templateKey,templateNeeds}=await import('../js/edit/templates.js');
const {prepareSong,buildProposal}=await import('../js/edit/arrange.js');
const {SCHEMA}=await import('../js/core/schema.js');
const {validCuts,validStyle}=await import('../js/edit/looks.js');
const {LYRIC_ANIMS,LYRIC_FONTS}=await import('../js/core/config.js');
const {buildPath,poseAt,pulseAt,STILL}=await import('../js/render/camera.js');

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
  // What only some templates have.
  [V,t=>{ t.parts={chorus:{}}; },'parts.chorus: is not a known name here'],
  [V,t=>{ t.parts={peak:{ink:'gold'}}; },'parts.peak.ink: "gold" is not a colour such as "#ffb454"'],
  [V,t=>{ t.parts={peak:{lines:'pop'}}; },'parts.peak.lines: lyric animation "pop" needs word times'],
  [V,t=>{ t.parts={peak:{size:80}}; },'parts.peak.size: 80 is not a number from -40 to 40'],
  [V,t=>{ t.parts={peak:{colour:'#ffffff'}}; },'parts.peak.colour: is not a known name here'],
  [V,t=>{ t.strict=true; },'strict: is not a known name here'],
  [V,t=>{ t.colours=[['#000000','#ffffff']]; delete t.themes; },'colours[0]: 2 colours instead of 4'],
  [V,t=>{ t.colours=[Array(4).fill('#ffffff')]; },'themes: is not a known name here'],
  [P,t=>{ t.parts={calm:{timed:'poster'}}; },'parts.calm.timed: lyric animation "poster" cannot be set as a block over a photo'],
  [P,t=>{ t.parts={calm:{flash:1,vignette:101}}; },'parts.calm.flash: 1 is not true or false','parts.calm.vignette: 101 is not a number fxVignette allows'],
  [P,t=>{ t.strongest='yes'; },'strongest: "yes" is not true or false'],
  [P,t=>{ t.strict=1; },'strict: 1 is not true or false'],
  [P,t=>{ t.aside='left'; },'aside: "left" is not one of always, covered'],
  [P,t=>{ t.careful=-1; },'careful: -1 is not a number from 0 to 100'],
  [P,t=>{ t.darkness=200; },'darkness: 200 is not a number bgDarkness allows'],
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

/* ---------------- Golden Hour, Dark Trap, Artist Portrait ---------------- */
{
  const CELLS=analysePixels(new Uint8ClampedArray(64*64*4).fill(90),64,64), PHOTO={width:2400,height:1600};
  const path=(name,{plan,structure}=SONGS[name])=>buildPath({duration:plan.duration,sections:structure?.sections,hits:plan.hits});
  // What photoBrief() in focus.js says of a photo, without the browser.
  const about=(mode,{focus=[.6,.7],focusSize=15,size=PHOTO,zoom=100,place='default',lyrics=true,format='vertical',palette=true,cells=CELLS,route=null}={})=>({
    mode,palette,format,lyrics,marked:focus.length>0,path:route,
    frames:Object.fromEntries(Object.values(FORMATS).map(f=>[f.name,frameBrief({cells,size,format:f,lyrPos:50,visual:null,
      card:false,darkness:50,settings:{fit:'cover',zoom,x:0,y:0,focus,focusSize}},place)]))});
  const ALL=CINEMATIC.map(id=>'photo/'+id), ALONE=CINEMATIC.slice(0,2).map(id=>'visual/'+id);
  const scenes=p=>[{time:0,...p.base},...p.cuts];
  const at=(p,time)=>scenes(p).findLast(s=>s.time<=time);
  // Where the edit may be seen, with the present place of the lyrics and the suggested one.
  const every=(photo,places)=>Object.entries(photo.frames).flatMap(([name,frame])=>
    [frame,...(places?.[name]?[frameBrief(frame.layout,places[name].place)]:[])]);

  assert.deepEqual(CINEMATIC,['golden-hour','dark-trap','artist-portrait']);
  assert(!KEYS.includes('visual/artist-portrait'));
  // Everything true of any of their videos.
  const sound=(p,key,input,photo,what)=>{
    const {duration}=input.plan, all=scenes(p), words=input.lines.some(l=>l.words);
    assert.deepEqual(validCuts(p.cuts,duration),p.cuts,what);
    for(const {style} of all){
      assert.deepEqual(validStyle(style),style,what);
      const anim=LYRIC_ANIMS[style.lyrAnim];
      assert((words || !anim.word) && (!photo || anim.block),what+' '+style.lyrAnim);
      assert(!style.shake && !style.particles,what);
      if(photo?.mode==='image') assert.equal(style.visualiser,false,what);
    }
    p.cuts.forEach((c,i)=>assert(c.time>(p.cuts[i-1]?.time??0) && c.name!==all[i].name,what));
    if(!photo) return assert(!('amount' in p) && !('darkness' in p) && !('places' in p) && p.cuts.every(c=>!('photo' in c)),what);
    // One movement a cut: the photo's own.
    for(const c of p.cuts) assert(c.transition==='cut' && ['none','sweep','focus','pulse'].includes(c.photo),what);
    // The subject and the words are free in both formats, wherever the lyrics end up.
    for(const {style} of all) if(style.visualiser){
      assert(photo.marked,what);
      for(const frame of every(photo,p.places)){
        const {format}=frame.layout, type={phrases:['Every streetlight'],scale:style.lyrSize/100*LYRIC_FONTS[style.lyrFont].scale,wide:.42};
        // Somewhat larger, as the camera comes closer.
        assert(visualCover(format,style.mode,photo.lyrics,{...frame,radius:frame.radius*1.06}).subject<=.03,what+' '+style.mode);
        if(photo.lyrics && input.lines[0]?.text?.length>12) assert(visualBehind(format,style.mode,phraseBox(format,frame.place,type))<=.05,what+' '+style.mode);
      }
    }
    for(const {style} of all) assert.equal(style.lyrAnim,'phrase','no other lines around these');
    assert(p.alone===undefined || ['unmarked','subject','lyrics'].includes(p.alone));
    if(p.alone) assert.equal(p.alone==='unmarked',!photo.marked);
    assert.equal(!!p.alone,photo.mode==='both' && !all.some(s=>s.style.visualiser),what);
    for(const c of p.cuts) if(c.photo==='pulse') for(const {camera} of every(photo,p.places))
      assert(pulseAt(camera,p.amount,photo.path?poseAt(photo.path,c.time):STILL).size>=.03,what);
    assert(p.amount>0 && p.darkness>=0);
  };

  let seen=0, guests=new Set();
  for(const [name,input] of Object.entries(SONGS)){
    const song=prepareSong(input), route=path(name), before=JSON.stringify(input);
    for(const round of [0,1,2,3]){
      for(const key of ALONE){
        const p=buildProposal(song,getTemplate(key),{round});
        sound(p,key,input,null,[name,key,round].join());
        assert(scenes(p).every(s=>s.style.visualiser && s.style.theme==='custom'));
        seen++;
      }
      for(const key of ALL) for(const mode of ['image','both']) for(const format of ['vertical','wide']) for(const lyrics of [true,false])
        for(const focus of [[.6,.7],[],[.1,.1]]) for(const r of round?[route]:[route,null]){
          const photo=about(mode,{format,lyrics,focus,focusSize:focus[0]===.1?8:15,route:r,palette:round<3}), told=JSON.stringify(photo);
          const quiet={...input,lines:lyrics?input.lines:[]}, played=lyrics?song:prepareSong(quiet);
          const p=buildProposal(played,getTemplate(key),{round,photo}), what=[name,key,mode,format,lyrics,focus,round].join();
          sound(p,key,quiet,photo,what);
          assert.deepEqual(buildProposal(played,getTemplate(key),{round,photo}),p,'the same again');
          assert.equal(JSON.stringify(photo),told,'the photo is left alone');
          assert(scenes(p).every(s=>s.style.theme===(round<3?'image':key==='photo/artist-portrait'?'studio':'custom')),what);
          if(p.base.style.visualiser || p.cuts.some(c=>c.style.visualiser)) guests.add(key+focus.length);
          seen++;
        }
    }
    assert.equal(JSON.stringify(input),before);
  }
  assert(ALL.every(key=>guests.has(key+2)),'where there is room there is a visualiser');
  assert(!ALL.some(key=>guests.has(key+0)),'nobody knows where it would be in the way');

  // Both formats count, whichever one is open.
  for(const key of ALL) for(const mode of ['image','both'])
    assert.deepEqual(build(SONGS.ordinary,key,{photo:about(mode,{format:'wide'})}),build(SONGS.ordinary,key,{photo:about(mode)}));
  const covered=build(SONGS.ordinary,'photo/dark-trap',{photo:about('both',{focus:[.5,.4]})});
  assert.equal(covered.alone,'subject');
  assert.equal(build(SONGS.ordinary,'photo/dark-trap',{photo:about('both',{focus:[]})}).alone,'unmarked');
  assert(range(19,i=>range(19,k=>build(SONGS.ordinary,'photo/dark-trap',{photo:about('both',{focus:[(i+1)/20,(k+1)/20],focusSize:8})}).alone)).flat().includes('lyrics'));
  assert(scenes(covered).every(s=>!s.style.visualiser));

  // Calm and peak look different, and so do all the templates there are.
  const CHORUS=60, VERSE=30, look=s=>JSON.stringify([s.style.mode,s.style.visualiser,s.style.theme,s.style.lyrAnim,s.style.lyrFont,s.style.lyrColor,s.style.lyrCaps]);
  for(const [keys,photo] of [[[...SHOWN.photo,...ALL],about('image')],[[...SHOWN.visual,...ALONE],null]]) for(const input of [SONGS.ordinary,SONGS['no word times']]){
    const made=keys.map(key=>build(input,key,{photo}));
    for(const time of [CHORUS,VERSE]) assert.equal(new Set(made.map(p=>{ const {style}=at(p,time);
      return look({style})+style.fxVignette+(p.darkness??50); })).size,keys.length);
    for(const p of made.slice(3)){
      const [calm,peak]=[at(p,VERSE).style,at(p,CHORUS).style];
      assert(Math.abs(peak.fxVignette-calm.fxVignette)>=30,p.id);
      assert(peak.lyrSize>calm.lyrSize+15,p.id);
    }
  }
  {
    const chorus=(key,photo)=>build(SONGS.ordinary,key,{photo}).cuts.find(c=>c.time===50), photo=about('image',{route:path('ordinary')});
    assert.deepEqual(ALL.map(key=>chorus(key,photo).photo),['sweep','pulse','focus']);
    // As close as it gets, a photo of few pixels has no room for a pulse.
    const tight=about('image',{size:{width:300,height:200},route:path('ordinary')});
    assert.equal(chorus('photo/dark-trap',tight).photo,'sweep','light instead');
    assert.equal(chorus('photo/dynamic',tight).photo,'pulse','the others leave that to the drawing');
    // Nor does one format alone decide.
    const half={...photo,frames:{vertical:photo.frames.vertical,wide:tight.frames.wide}};
    assert.equal(chorus('photo/dark-trap',half).photo,'sweep');
    // A brief that says nothing of the camera promises no room.
    assert.equal(chorus('photo/dark-trap',brief('image')).photo,'sweep');
  }

  // Places are suggested, never set, and only where the standard one still is.
  {
    const places=(key,more)=>build(SONGS.ordinary,key,{photo:about('image',more)}).places;
    const portrait=places('photo/artist-portrait');
    assert.deepEqual(Object.keys(portrait),['vertical','wide']);
    for(const {place,shade} of Object.values(portrait)) assert(['bottom','center','top','left','right'].includes(place) && typeof shade==='boolean');
    for(const key of ALL){
      assert.equal(places(key,{place:'top'}),undefined,'chosen by hand');
      assert.equal(places(key,{lyrics:false}),undefined);
      assert.equal(places(key,{cells:null}),undefined,'a photo that can\'t be read');
    }
    // Nothing is marked: the more a photo is enlarged the more of it is taken for the subject.
    for(const key of ALL){
      const guessed=places(key,{focus:[],size:{width:1200,height:1600}});
      assert(['left','right'].includes(guessed.wide.place) && !guessed.vertical,key);
      assert.equal(places(key,{focus:[],size:{width:1200,height:1600},cells:null}),undefined);
    }
    // A photo that is busy where the lyrics are, and calm above.
    const busy=new Uint8ClampedArray(64*64*4).fill(60);
    for(let y=36;y<64;y++) for(let x=0;x<64;x+=2) busy.fill(255,(y*64+x)*4,(y*64+x)*4+4);
    assert.equal(places('photo/dark-trap',{focus:[],cells:analysePixels(busy,64,64)}).vertical.place,'top');
    const free={focus:[.5,.2],focusSize:8}, lowest={focus:[.5,.7],focusSize:30};
    assert.equal(places('photo/golden-hour',free),undefined,'the lyrics are fine where they are');
    assert(places('photo/artist-portrait',free) && places('photo/golden-hour',lowest));
    // Never one that covers more of the subject than the standard place does.
    const over=({point:[x,y],reach,box})=>{
      let on=0, n=0;
      for(let i=-1;i<=1.001;i+=.1) for(let j=-1;j<=1.001;j+=.1) if(i*i+j*j<=1){
        const a=x+i*reach, b=y+j*reach;
        n++; on+=a>=box[0] && a<=box[2] && b>=box[1] && b<=box[3];
      }
      return on/n;
    };
    let offered=0;
    for(const x of [.05,.15,.3,.5,.7,.85]) for(const y of [.1,.3,.5,.7,.9]) for(const focusSize of [8,15,25,35])
      for(const size of [PHOTO,{width:1200,height:1600}]) for(const always of [true,false]){
        const photo=about('image',{focus:[x,y],focusSize,size});
        for(const frame of Object.values(photo.frames)){
          const {now,better}=tryPlaces(frame,{type:{phrases:['lorem dolor','consectetur'],scale:1.1,wide:.6},amount:60,always});
          if(!better) continue;
          offered++;
          assert(over(better)<=Math.max(.03,over(now)+.01),[x,y,focusSize,size.width,always,better.place,over(now),over(better)].join(' '));
        }
      }
    assert(offered>100,'suggested '+offered);
  }
  // Without a marked face the camera holds back.
  assert.equal(build(SONGS.ordinary,'photo/artist-portrait',{photo:about('image',{focus:[]})}).amount,12);
  assert(build(SONGS.ordinary,'photo/artist-portrait',{photo:about('image')}).amount>20);
  assert.equal(build(SONGS.ordinary,'photo/golden-hour',{photo:about('image',{focus:[]})}).amount,80);
  // Where the subject fills the frame no part has larger letters.
  {
    const sizes=focusSize=>{ const p=build(SONGS.ordinary,'photo/golden-hour',{photo:about('image',{focus:[.5,.5],focusSize,size:{width:1200,height:1600}})});
      return [at(p,30),at(p,60)].map(s=>s.style.lyrSize); };
    const [calm,peak]=sizes(6), [small,large]=sizes(24);
    assert(peak>calm+15 && large>=small && large<peak-10);
  }

  // Safe mode: nothing pulses, flashes, shakes, zooms or rushes. All templates can do it.
  for(const key of KEYS) for(const mode of key.startsWith('photo')?['image','both']:[null]) for(const input of [SONGS.ordinary,SONGS['one section']]){
    const photo=mode && about(mode), p=build(input,key,{photo,still:true}), usual=build(input,key,{photo});
    assert.deepEqual(scenes(p).map(s=>[s.time,s.name]),scenes(usual).map(s=>[s.time,s.name]));
    for(const {style} of scenes(p)) assert(!style.flash && !style.shake && !style.particles && !style.fxZoom && !style.fxTrails && !style.fxGlitch && !style.fxGrain,key);
    for(const c of p.cuts) assert(c.transition==='cut' && c.photo!=='pulse',key);
    if(mode && !SHOWN.photo.includes(key)) assert(p.amount<=20,key);
  }

  // Without a chorus the strongest part stands in for one.
  const strongest=getTemplate('photo/dark-trap'), image=about('image'), kinds=input=>scenes(buildProposal(prepareSong(input),strongest,{photo:image})).map(s=>[s.time,s.name]);
  const calmSong=laid([['intro',10,.2],['verse',40,.45,1],['bridge',65,.75,3],['verse',95,.45,1],['outro',110,.2]]);
  const without={plan:planned(110),structure:calmSong,lines:sung(110,2)};
  assert.deepEqual(kinds(without),[[0,'Blackout'],[40,'Strike'],[65,'Blackout']]);
  assert.equal(build(without,'photo/dark-trap',{photo:image}).highlight,36);
  assert(!build(without,'photo/minimal',{photo:image}).cuts.some(c=>c.time===40),'the others are as they were');
  // Even and short: one scene. Even and long: the second camera brings the peak.
  const evenly=(n,length)=>({plan:planned(n*length),structure:laid(range(n,i=>['verse',(i+1)*length,.5,1])),lines:sung(n*length,2)});
  for(const key of [...ALL,...ALONE]){
    const photo=key.startsWith('photo')?image:null;
    assert.equal(build(evenly(2,14),key,{photo}).cuts.length,0,key);
    assert.equal(build(SONGS['very short'],key,{photo}).cuts.length,0,key);
    const p=build(SONGS['one section'],key,{photo});
    assert(p.cuts.length && new Set(scenes(p).map(s=>s.name)).size>1,key);
  }
  // Another song, other times: none are the template's own.
  for(const key of ALL){
    const [a,b]=['ordinary','repeated chorus'].map(name=>build(SONGS[name],key,{photo:image}));
    assert(a.cuts.every(c=>pop.sections.some(s=>s.start===c.time)) && b.cuts.every(c=>swing.sections.some(s=>s.start===c.time)));
    assert.notDeepEqual(a.cuts.map(c=>c.time),b.cuts.map(c=>c.time));
  }

  // What each needs as things are.
  const now={photo:true,shown:true,covered:false,marked:true,mode:'image',lyrics:true}, needs=(id,more)=>Object.values(templateNeeds(id,{...now,...more}));
  for(const mode of ['image','both']) for(const id of CINEMATIC) assert.deepEqual(needs(id,{mode}),['ready','photo/'+id,mode]);
  assert.deepEqual(CINEMATIC.map(id=>needs(id,{mode:'off'})[2]),['image','both','image'],'what suits it best');
  assert.deepEqual(CINEMATIC.map(id=>needs(id,{marked:false})[0]),['mark','mark','mark']);
  assert.deepEqual(CINEMATIC.map(id=>needs(id,{marked:false,lyrics:false})[0]),['ready','ready','mark'],'nothing to keep clear of it');
  assert.deepEqual(CINEMATIC.map(id=>needs(id,{marked:false,lyrics:false,mode:'both'})[0]),['mark','mark','mark']);
  for(const [more,status] of [[{photo:false,shown:false},'photo'],[{photo:false,covered:true},'photo'],[{covered:true},'video'],[{shown:false},'hidden']]){
    assert.deepEqual(needs('artist-portrait',more),[status,null,null]);
    for(const id of CINEMATIC.slice(0,2)) assert.deepEqual(needs(id,more),[status==='photo'?'ready':status,'visual/'+id,'off']);
  }
  assert.throws(()=>templateNeeds('nobody',now),/No template "nobody"/);
  // What it says can be built, can be.
  for(const id of CINEMATIC) for(const photo of [true,false]) for(const mode of ['off','image','both']){
    const {key,mode:use}=templateNeeds(id,{...now,photo,mode});
    if(key) sound(build(SONGS.ordinary,key,{photo:use==='off'?null:about(use)}),key,SONGS.ordinary,use==='off'?null:about(use),key);
  }
  console.log('Cinematic templates passed:',seen,'videos');
}
console.log('Templates passed:',REFUSED.length,'reasons to refuse one');
