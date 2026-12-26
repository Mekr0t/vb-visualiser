/*
  Exporting several files in one go: what gets made, and how the run goes.
  Nothing is encoded here. The caller renders and saves, so a test page can
  drive the queue with stand-ins.
*/
import {FORMATS} from './format.js';

// One per format. `key` names the setting that says what it covers.
export const OUTPUTS=[
  {format:'vertical', key:'exportVertical', tag:'9x16'},
  {format:'wide',     key:'exportWide',     tag:'16x9'}
];
export const CHOICES=['range','full','skip'];

// Every output with its stretch of the song. `range` is the one selected in the
// panel, which without From and To is the whole song.
export function planBatch(choices,{duration,range}){
  return OUTPUTS.map(output=>{
    const choice=choices[output.key];
    const {from,to}=choice==='full' ? {from:0,to:duration} : range;
    return {...output, label:FORMATS[output.format].label, choice, from, to,
      valid:choice!=='skip' && duration>0 && to>from};
  });
}

/* One file after another. `render(job,progress)` resolves to a file and
   `save(job,file)` hands it over. A failure moves on to the next job, an abort
   ends the run. `progress` gets one figure for the whole run, weighted by
   length, that never goes back. */
export async function runBatch(jobs,{signal,starting=()=>{},render,save,progress=()=>{}}){
  const length=job=>job.to-job.from;
  const total=jobs.reduce((sum,job)=>sum+length(job),0);
  const saved=[], failed=[];
  let before=0, shown=0;
  const report=part=>{ shown=Math.max(shown,Math.min(1,part/total)); progress(shown); };
  for(const [index,job] of jobs.entries()){
    if(signal.aborted) break;
    starting(job,index,jobs.length);
    report(before);
    try{
      const file=await render(job,v=>report(before+length(job)*v));
      save(job,file);
      saved.push(job);
    }catch(error){
      if(signal.aborted) break;
      failed.push({job,error});
    }
    before+=length(job);
    report(before);
  }
  return {saved,failed,cancelled:signal.aborted && saved.length+failed.length<jobs.length};
}
