import assert from 'node:assert/strict';
globalThis.matchMedia=()=>({matches:false});
const {state}=await import('../js/core/state.js');
const {validateSettings,applySettings,directorSchema}=await import('../js/core/prefs.js');
const original=state.theme;
assert.throws(()=>applySettings({theme:'neon',lyrSize:141}),/lyrSize/);
assert.equal(state.theme,original,'Invalid patches must not apply partially');
for(const patch of [{audioFile:{}},{flash:1},{fxGlitch:NaN},{lyrColor:'red'},null,[]])
  assert.throws(()=>validateSettings(patch));
applySettings({theme:'neon',lyrSize:140,flash:false});
assert.equal(state.theme,'neon');
const schema=directorSchema();
assert.equal(schema.properties.lyrSize.maximum,140);
assert.equal(schema.properties.lyrSize.minimum,70);
assert.equal(schema.additionalProperties,false);
assert.deepEqual(schema.required,Object.keys(schema.properties));
assert(!schema.properties.theme.enum.includes('custom'));
// The shape of the video is the user's: a setting, but not the Director's.
assert(!('format' in schema.properties));
assert.equal(state.format,'vertical');
validateSettings({format:'wide'});
assert.throws(()=>validateSettings({format:'16:9'}),/format/);
// Likewise what one click of the export button makes.
for(const key of ['multiExport','exportVertical','exportWide']) assert(!(key in schema.properties));
validateSettings({multiExport:true,exportVertical:'skip',exportWide:'range'});
assert.throws(()=>validateSettings({exportWide:'both'}),/exportWide/);
// Every value offered to the Director must actually be accepted by the app.
const candidate=Object.fromEntries(schema.required.map(key=>[key,state[key]]));
validateSettings(candidate);
for(const [key,property] of Object.entries(schema.properties)){
  for(const value of property.enum||[]) validateSettings({...candidate,[key]:value});
  if(property.minimum!==undefined){
    validateSettings({...candidate,[key]:property.minimum});
    validateSettings({...candidate,[key]:property.maximum});
    assert.throws(()=>validateSettings({...candidate,[key]:property.minimum-1}));
    assert.throws(()=>validateSettings({...candidate,[key]:property.maximum+1}));
  }
}
console.log('Strict settings validation passed');
