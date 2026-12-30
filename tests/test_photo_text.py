"""Lyrics composed as a block beside a photo, run with python -m unittest tests.test_photo_text."""
import unittest

from tests.test_browser import CLIP, load_sample, studio


# What the tests below draw with: a photo, and stills of one made-up moment.
SETUP = """async()=>{
  const {renderView}=await import('./js/render/render.js'), {FORMATS,OVERSCAN}=await import('./js/core/format.js');
  const {state}=await import('./js/core/state.js'), {buildCustomBg}=await import('./js/render/assets.js');
  const {dyn}=await import('./js/audio/beat.js');
  await Promise.all(['700 40px "Space Grotesk"','500 40px "Space Grotesk"','400 40px "Anton"']
    .map(f=>document.fonts.load(f,'aľČ')));
  const photo=document.createElement('canvas'); photo.width=900; photo.height=1200;
  const p=photo.getContext('2d'), g=p.createLinearGradient(0,0,900,1200);
  g.addColorStop(0,'#f2c38b'); g.addColorStop(.5,'#7aa7c7'); g.addColorStop(1,'#e8e4da');
  p.fillStyle=g; p.fillRect(0,0,900,1200);
  buildCustomBg(photo);
  const canvas=document.createElement('canvas');
  const c=canvas.getContext('2d',{willReadFrequently:true});
  const quiet={visualiser:false,particles:false,flash:false,shake:false,director:false,fxGrain:0,fxVignette:0,
    fxTrails:0,fxZoom:0,fxGlitch:0,artBg:false,videoBg:false,customBg:true,safe:false,lyrics:true,card:true,wm:true,
    wmText:'VB STUDIO',lyrFont:'grotesk',lyrCaps:false,lyrOutline:60,lyrPos:50,lyrSize:100,lyrAnim:'none',
    textVertical:'default',textWide:'default',shadeVertical:false,shadeWide:false};
  const LONG='Najneuveriteľnejší večer keď sa mesto rozsvieti a my spolu kráčame domov po tichých uliciach';
  const line=(text,t,animP=1)=>{
    const list=text.split(' ');
    return {prev:text,active:text,next:text,lineStart:1,lineEnd:40,progress:.6,chars:null,t,plain:false,animP,
      words:list.map((w,i)=>({time:1+i*.3,text:i<list.length-1?w+' ':w}))};
  };
  const draw=(format,patch,disp,pulse=0)=>{
    const {W,H}=FORMATS[format];
    if(canvas.width!==W || canvas.height!==H) Object.assign(canvas,{width:W,height:H});
    const none=n=>new Float32Array(n);
    renderView(canvas,{...quiet,...patch},{format,still:true,disp,spectrum:none,wave:none,
      history:{peak:none(270),rms:none(270),head:0},song:{at:2,length:10},
      poses:[()=>{dyn.pulse=pulse; dyn.flash=0; dyn.shakeAmp=0;}]});
  };
  /* The lyrics' text calls of one frame, as the boxes of their ink in the frame's
     own pixels. Only the lyrics are centred text while the visual is off. */
  const inked=(format,patch,disp,pulse)=>{
    const proto=CanvasRenderingContext2D.prototype, real={fill:proto.fillText,stroke:proto.strokeText}, out=[];
    for(const [kind,name] of [['fill','fillText'],['stroke','strokeText']]) proto[name]=function(text,x,y,...rest){
      if(this.canvas===canvas && this.textAlign==='center'){
        const m=this.measureText(text), t=this.getTransform(), o=kind==='stroke'?this.lineWidth/2:0;
        const at=(px,py)=>[t.a*px+t.c*py+t.e, t.b*px+t.d*py+t.f];
        const [x0,y0]=at(x-m.actualBoundingBoxLeft-o,y-m.actualBoundingBoxAscent-o);
        const [x1,y1]=at(x+m.actualBoundingBoxRight+o,y+m.actualBoundingBoxDescent+o);
        out.push({kind,text,x0,y0,x1,y1,at:at(x,y),size:parseFloat(this.font.match(/[\\d.]+px/)[0])*t.a});
      }
      return real[kind].call(this,text,x,y,...rest);
    };
    try{ draw(format,patch,disp,pulse); }
    finally{ proto.fillText=real.fill; proto.strokeText=real.stroke; }
    return out;
  };
  window.T={canvas,c,draw,inked,line,LONG,quiet,photo,FORMATS,OVERSCAN,state,dyn,renderView};
}"""


class PhotoTextTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.studio = studio()
        cls.page = cls.studio.__enter__()
        load_sample(cls.page, 5)
        cls.page.evaluate(SETUP)

    @classmethod
    def tearDownClass(cls):
        cls.studio.__exit__(None, None, None)

    def test_block_applies_only_over_the_photo(self):
        bad = self.page.evaluate("""async()=>{
          const {draw,line,canvas,c,state}=T, {renderScene}=await import('./js/render/preview.js'), bad=[];
          const shot=()=>canvas.toDataURL();
          const block={textVertical:'left',textWide:'left',shadeVertical:true,shadeWide:true};
          const disp=line('Hold on to the glow',3);
          for(const format of ['vertical','wide']){
            const pair=(patch,d=disp)=>{ draw(format,patch,d); const a=shot(); draw(format,{...patch,...block},d);
              return a===shot(); };
            if(pair({})) bad.push(format+' control: the block changes nothing');
            if(!pair({customBg:false})) bad.push(format+' without the photo');
            for(const lyrAnim of ['poster','roll','satellite','editorial','stills','stamp','mirror','offset','depth'])
              if(!pair({lyrAnim})) bad.push(format+' '+lyrAnim);
            draw(format,{},disp); const plain=shot();
            draw(format,{shadeVertical:true,shadeWide:true},disp);
            if(shot()!==plain) bad.push(format+' shade without a block');
          }
          canvas.width=270; canvas.height=480;
          const crop={x:0,y:960,w:1080,h:960}, {quiet}=T;
          renderScene(canvas,quiet,{crop,time:1}); const small=shot();
          renderScene(canvas,{...quiet,...block},{crop,time:1});
          if(shot()!==small) bad.push('cropped preview');
          return bad;
        }""")
        self.assertEqual(bad, [])

        clip = self.page.evaluate(CLIP, '#305070')
        bad = self.page.evaluate("""async bytes=>{
          const {loadVideo,videoReady,restoreVideo,video}=await import('./js/render/videobg.js');
          const {renderView,quiet,state,canvas}=T;
          loadVideo(new File([new Uint8Array(bytes)],'clip.mp4',{type:'video/mp4'}));
          state.videoBg=true;
          while(!videoReady()) await new Promise(r=>setTimeout(r,20));
          await new Promise(r=>setTimeout(r,500));
          Object.assign(canvas,{width:1080,height:1920});
          const shot=patch=>{ renderView(canvas,{...quiet,videoBg:true,...patch},{format:'vertical'});
            return canvas.toDataURL(); };
          const a=shot({}), b=shot({textVertical:'left',shadeVertical:true});
          state.videoBg=false;
          return a===b;
        }""", clip)
        self.assertTrue(bad, 'the block moved the lyrics over a video')

    def test_ink_stays_inside_the_block_the_frame_and_the_overlays(self):
        bad = self.page.evaluate("""()=>{
          const {inked,line,LONG,FORMATS}=T, bad=[];
          const check=(format,place,patch,disp,pulse=0)=>{
            const {W,H,G=FORMATS[format],edge,blocks,card,mark}=FORMATS[format], {cx,w}=blocks[place];
            const z=1+pulse*(patch.fxZoom||0)/100*FORMATS[format].zoom;
            const sx=x=>W/2+(x-W/2)*z, sy=y=>H/2+(y-H/2)*z;
            const ink=inked(format,{...patch,textVertical:place,textWide:place},disp,pulse);
            if(!ink.length) return bad.push('nothing drawn');
            const out=ink.filter(r=>{
              // The outline and a pixel of rounding may pass the block's width.
              const o=r.size*.08+1;
              return r.x0<edge-1 || r.x1>W-edge+1 || r.x0<sx(cx-w/2)-o || r.x1>sx(cx+w/2)+o
                || r.y0<sy(mark.text[1]+8) || r.y1>sy(card.y);
            });
            if(out.length) bad.push([format,place,JSON.stringify(patch),disp.animP,pulse,out[0].text,
              ...['x0','y0','x1','y1'].map(k=>Math.round(out[0][k]))].join(' '));
          };
          const words=['Hold on',LONG,'Pneumonoultramicroscopicsilicovolcanoconiosis','ŽÍŠ Ľúbim ťa'];
          for(const format of ['vertical','wide'])
            for(const place of ['left','right','top','bottom','center'])
              for(const lyrAnim of ['none','sweep','pop','reveal','spotlight','oneword','phrase'])
                for(const lyrPos of [0,50,100]) for(const lyrSize of [70,140]){
                  const patch={lyrAnim,lyrPos,lyrSize};
                  // Just after a word lands, where pop and oneword are largest.
                  for(const text of words.slice(0,2)) check(format,place,patch,line(text,1.12+.3*(text.split(' ').length-1)));
                  if(lyrSize===140){
                    check(format,place,{...patch,lyrFont:'anton',lyrCaps:true},line(words[3],1.72));
                    check(format,place,patch,line(words[2],1.11));
                    check(format,place,patch,line(LONG,6.02,0));
                    check(format,place,{...patch,fxZoom:100},line(LONG,6.02),1);
                  }
                }
          return bad.slice(0,20);
        }""")
        self.assertEqual(bad, [])

    def test_lines_do_not_move_with_time(self):
        bad = self.page.evaluate("""()=>{
          const {inked,line,LONG,FORMATS}=T, bad=[];
          // By the outlines: the sweep draws more fills the further it is.
          const at=ink=>ink.filter(r=>r.kind==='stroke').map(r=>[r.text,...r.at.map(v=>Math.round(v*10)/10),Math.round(r.size*10)/10]);
          for(const format of ['vertical','wide']) for(const place of ['left','bottom','top']){
            const {W,H,zoom}=FORMATS[format];
            const base={textVertical:place,textWide:place,lyrSize:140,lyrPos:100,fxZoom:100};
            for(const lyrAnim of ['none','sweep','spotlight']){
              const a=at(inked(format,{...base,lyrAnim},line(LONG,8)));
              const b=at(inked(format,{...base,lyrAnim},{...line(LONG,20),progress:.9}));
              // A beat zooms the whole frame; underneath nothing may change.
              const z=1+zoom;
              const beat=at(inked(format,{...base,lyrAnim},line(LONG,8),1))
                .map(([t,x,y,s])=>[t,W/2+(x-W/2)/z,H/2+(y-H/2)/z,s/z]);
              if(JSON.stringify(a)!==JSON.stringify(b)) bad.push([format,place,lyrAnim,'time']);
              if(beat.length!==a.length || beat.some((r,i)=>r[0]!==a[i][0] || r.slice(1).some((v,k)=>Math.abs(v-a[i][k+1])>.2)))
                bad.push([format,place,lyrAnim,'beat']);
            }
            // One word after another, short and long, on one baseline.
            const places=[1.11,1.41,1.71,2.01].map(t=>inked(format,{...base,lyrAnim:'oneword'},
              line('I Najneuveriteľnejší a domov',t)).at(-1).at.map(Math.round).join());
            if(new Set(places).size>1) bad.push([format,place,'oneword',places]);
          }
          return bad;
        }""")
        self.assertEqual(bad, [])

    def test_shade_stays_between_lines_and_off_the_far_side(self):
        bad = self.page.evaluate("""()=>{
          const {draw,c,canvas,FORMATS}=T, bad=[];
          const gap={prev:'',active:'',next:'',words:null,t:2,progress:0,animP:1,plain:false};
          for(const format of ['vertical','wide']) for(const place of ['left','right','top','bottom','center']){
            const {W,H,blocks}=FORMATS[format], {cx,y}=blocks[place];
            const patch={textVertical:place,textWide:place,card:false,wm:false};
            const read=()=>c.getImageData(0,0,W,H).data;
            draw(format,patch,gap); const off=read();
            draw(format,{...patch,shadeVertical:true,shadeWide:true},gap); const on=read();
            const light=(d,x,y)=>{const i=(Math.round(y)*W+Math.round(x))*4; return d[i]+d[i+1]+d[i+2];};
            const near={left:[2,H/2],right:[W-3,H/2],top:[W/2,2],bottom:[W/2,H-3],center:[cx,y]}[place];
            const far={left:[W-3,H/2],right:[2,H/2],top:[W/2,H-3],bottom:[W/2,2],center:[2,2]}[place];
            const kept=light(on,...near)/light(off,...near);
            if(!(kept>.3 && kept<.65)) bad.push([format,place,'near',kept]);
            if(Math.abs(light(on,...far)-light(off,...far))>2) bad.push([format,place,'far']);
          }
          return bad;
        }""")
        self.assertEqual(bad, [])


if __name__ == '__main__':
    unittest.main()
