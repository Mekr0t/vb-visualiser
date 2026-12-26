/*
  Where each platform's own interface covers a video, as an overlay above the
  preview. It is DOM only and never drawn on the canvas, so no export, recording
  or picture can contain it.

  Margins in pixels of the 1080x1920 video, taken from third-party reports of
  the platforms' ad safe-zone templates. Ordinary posts have no official
  numbers, so treat them as approximate. These platforms are all vertical, so
  with a 16:9 project the overlay is off and the choice waits.
*/
import {state} from '../core/state.js';

export const ZONES={
  tiktok:{name:'TikTok',top:240,bottom:660,left:120,right:120,
    column:{width:180,from:840}},            // like, comment and share buttons
  reels:{name:'Reels',top:269,bottom:672,left:65,right:65},
  shorts:{name:'Shorts',top:288,bottom:672,left:48,right:192}
};

// The corners of the area left uncovered, clockwise from the top left.
export function clearArea({top,bottom,left,right,column}){
  const x=1080-right, y=1920-bottom;
  const side=column?[[x,column.from],[1080-column.width,column.from],[1080-column.width,y]]:[[x,y]];
  return [[left,top],[x,top],...side,[left,y]];
}

export function initSafeZones(changed){
  const id=name=>document.getElementById(name);
  const overlay=id('safeZone'), buttons=document.querySelectorAll('#safeSeg button');
  function paint(){
    const wide=state.format==='wide', zone=!wide && ZONES[state.safeZone];
    buttons.forEach(b=>{
      const on=b.dataset.zone===state.safeZone;
      b.classList.toggle('on',on);
      b.setAttribute('aria-pressed',String(on));
      b.disabled=wide;
    });
    id('safeHint').textContent=wide?'For vertical video only. Your choice comes back with 9:16.'
      :'Approximate areas the app’s own buttons and captions cover. A preview guide, never exported.';
    // An SVG element has no `hidden` property, only the attribute.
    overlay.toggleAttribute('hidden',!zone);
    id('safeName').hidden=!zone;
    if(!zone) return;
    const clear='M'+clearArea(zone).join('L')+'Z';
    // Even-odd: everything outside the clear area is shaded.
    id('safeShade').setAttribute('d','M0,0H1080V1920H0Z'+clear);
    for(const line of overlay.querySelectorAll('.safeLine')) line.setAttribute('d',clear);
    id('safeName').textContent=zone.name+' safe area';
    id('safeName').style.left=zone.left/10.8+'%';
    id('safeName').style.top=zone.top/19.2+'%';
  }
  buttons.forEach(b=>b.addEventListener('click',()=>{
    state.safeZone=b.dataset.zone;
    paint();
    changed();
  }));
  document.addEventListener('vb:format',paint);
  paint();
}
