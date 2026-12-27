/*
  What a video is made of must not change while it is being made. The controls
  are out of reach during an export, but something asked for earlier can still
  arrive: fetched lyrics, an analysis, a decoded picture. It waits here until the
  take is over. During a recording the controls work, so what the user `asked`
  for goes through and only what comes by itself waits.
*/
const holds={export:0,recording:0};
let late=[];

// `kind` is 'export' or 'recording'. Returns what ends it, which may be called twice.
export function hold(kind){
  let on=true;
  holds[kind]++;
  return ()=>{
    if(!on) return;
    on=false;
    holds[kind]--;
    // Another take may have begun by the time each gets its turn.
    for(const {run,asked} of late.splice(0)) queueMicrotask(()=>whenFree(run,{asked}));
  };
}
export const holding=(asked=false)=>holds.export>0 || (!asked && holds.recording>0);
export function whenFree(run,{asked=false}={}){
  holding(asked) ? late.push({run,asked}) : run();
}
// The same to await. Check again afterwards that nothing overtook you.
export const free=options=>new Promise(resolve=>whenFree(resolve,options));
