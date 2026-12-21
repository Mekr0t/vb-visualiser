import assert from 'node:assert/strict';
globalThis.matchMedia=()=>({matches:false});
const {state}=await import('../js/state.js');
const {validateSettings,applySettings,directorSchema}=await import('../js/prefs.js');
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
console.log('Strict settings validation passed');
