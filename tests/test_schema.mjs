// The pure half of reading stored data, see js/core/schema.js.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as now from '../js/core/schema.js';

const file=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const record=JSON.parse(file('./fixtures/v1/record.json'));
const library=JSON.parse(file('./fixtures/v1/library.json'));
const stored=JSON.parse(file('./fixtures/v1/cuts.json')).value;
const copy=structuredClone;

// The module as the next version would have it, with one more entry in ADDED.
// How many there are already doesn't matter to this test.
const NEW={settings:{fxNew:10,newSetting:'old'},style:['fxNew'],options:{newOption:'old'}};
const source=file('../js/core/schema.js'), end='export const SCHEMA=';
assert.equal(source.split(end).length,2);
const next=await import('data:text/javascript,'+encodeURIComponent(
  source.replace(end,()=>`ADDED.push(${JSON.stringify(NEW)});\n${end}`)));

// What a version makes of v1 work: the same, with the fixed values of all keys since.
const values=({ADDED},part)=>Object.assign({},...ADDED.map(added=>added[part]));
const styled=(app,style)=>({...Object.fromEntries(app.ADDED.flatMap(({settings,style=[]})=>
  style.map(key=>[key,settings[key]]))),...style});
const scened=(app,cuts)=>cuts.map(cut=>cut.style?{...cut,style:styled(app,cut.style)}:cut);
const updated=(app,entry)=>({...entry,prefs:{...values(app,'settings'),...entry.prefs},
  options:{...values(app,'options'),...entry.options},cuts:scened(app,entry.cuts),
  ...(app.SCHEMA>1 && {schema:app.SCHEMA})});
const shelved=(app,books)=>({...books,presets:books.presets.map(p=>({...p,style:styled(app,p.style)}))});

const NOW=now.SCHEMA, NEXT=next.SCHEMA;
assert.equal(NOW,1+now.ADDED.length);
assert.equal(NEXT,NOW+1);
for(const data of [{},{schema:1},[],null]) assert.equal(now.versionOf(data),1);
assert.equal(now.versionOf({schema:NOW}),NOW);
for(const schema of [NEXT,NEXT+5]) assert.throws(()=>now.versionOf({schema}),e=>e.newer && /newer version.*Reload/.test(e.message));
for(const schema of [0,-1,1.5,'x','2',null]){
  assert.throws(()=>next.versionOf({schema}),e=>!e.newer && /Damaged/.test(e.message),String(schema));
  assert.throws(()=>next.migrateEntry({...record.current,schema}),/Damaged/);
}
assert.equal(next.versionOf({schema:NEXT}),NEXT);

// v1 work gets the added keys and nothing else, what is current nothing at all.
for(const was of [record.current,...record.history]){
  const entry=now.migrateEntry(was);
  assert.deepEqual(entry,updated(now,was));
  assert.deepEqual(now.migrateEntry(entry),entry);
}
assert.deepEqual(now.migrateLibrary(library),shelved(now,library));
assert.deepEqual(now.migrateCuts(stored),scened(now,stored));
// Stored cuts are a bare array while there is one version, which v1.0 reads.
assert.deepEqual(now.packCuts(stored),NOW===1?stored:{schema:NOW,cuts:stored});

// Settings added before versions were marked: only unmarked work can lack them.
const unmarked=copy(record.current);
const late=['format','safeZone','multiExport','exportVertical','exportWide'];
for(const key of late) delete unmarked.prefs[key];
assert.deepEqual(late.map(key=>now.migrateEntry(unmarked).prefs[key]),['vertical','off',false,'range','full']);
assert(!('format' in unmarked.prefs),'the input is left alone');
assert(!('format' in now.migrateEntry({...unmarked,schema:1}).prefs),'a marked record lacking it is damaged');
assert.equal(now.migrateEntry({...unmarked,prefs:{...unmarked.prefs,format:'wide'}}).prefs.format,'wide');

// The next version.
const before=copy(record.current), entry=next.migrateEntry(record.current);
assert.deepEqual(record.current,before);
assert.equal(entry.schema,NEXT);
assert.deepEqual(entry,updated(next,before));
assert.deepEqual([entry.prefs.fxNew,entry.prefs.newSetting,entry.options.newOption],[10,'old','old']);
assert.deepEqual(next.migrateEntry(entry),entry,'migrating twice changes nothing');
entry.cuts.forEach((cut,i)=>{
  const was=before.cuts[i];
  if(was.style) assert.deepEqual([cut.style.fxNew,cut.style.mode],[10,was.style.mode]);
  else assert.deepEqual(cut,was,'a built-in scene and its partial lettering stay as they are');
});
assert(entry.cuts.some(c=>c.style) && entry.cuts.some(c=>c.lyr),'the fixture has both kinds');

// A value already there stays; what was missing or wrong before is left for validation.
const odd=copy(record.current);
odd.prefs.fxNew=55;
delete odd.prefs.mode;
odd.prefs.lyrSize='big';
const own=odd.cuts.find(c=>c.style).style;
delete own.mode;
own.fxNew=44;
const kept=next.migrateEntry(odd);
assert.equal(kept.prefs.fxNew,55);
assert(!('mode' in kept.prefs));
assert.equal(kept.prefs.lyrSize,'big');
assert.deepEqual(kept.cuts.find(c=>c.style).style,styled(now,own));
for(const broken of [{...record.current,prefs:null,options:7,cuts:'no'},{...record.current,cuts:[null,{style:'x'}]}])
  assert.doesNotThrow(()=>next.migrateEntry(broken));
// Only what came after the entry's own version is filled in.
assert(!('fxNew' in next.migrateEntry({...record.current,schema:NEXT}).prefs));
assert.deepEqual(next.migrateEntry({...record.current,schema:NOW}).prefs,
  {...record.current.prefs,...NEW.settings});

const books=next.migrateLibrary(library);
assert.deepEqual(books.presets.map(p=>p.style.fxNew),library.presets.map(()=>10));
assert.deepEqual(next.migrateLibrary({...books,schema:NEXT}),{...books,schema:NEXT});
assert(!('fxNew' in library.presets[0].style));

const scenes=next.migrateCuts(stored);
assert.deepEqual(scenes.map(c=>c.style?.fxNew),stored.map(c=>c.style?10:undefined));
assert.deepEqual(scenes,scened(next,stored));
assert.deepEqual(next.migrateCuts({schema:1,cuts:stored}),scenes);
assert.deepEqual(next.packCuts(scenes),{schema:NEXT,cuts:scenes});
assert.deepEqual(next.migrateCuts(next.packCuts(scenes)),scenes);
assert.throws(()=>now.migrateCuts(next.packCuts(scenes)),e=>e.newer);
console.log('Stored data migration passed');
