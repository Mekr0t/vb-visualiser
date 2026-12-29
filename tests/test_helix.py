"""The helix draws its letters from cached pictures: python -m unittest tests.test_helix."""
import unittest
from contextlib import contextmanager

from pipeline.run import FONTS
from tests.test_browser import studio

# draw() is one helix on a new canvas; the calls and the pictures it used are counted.
SETUP = """async()=>{
  const {artScene}=await import('./js/render/art.js');
  const P=CanvasRenderingContext2D.prototype, {fillText,drawImage}=P;
  let seen={texts:0,images:0,used:new Set()};     // the app may draw before draw() does
  P.fillText=function(...a){ seen.texts++; return fillText.apply(this,a); };
  P.drawImage=function(...a){ seen.used.add(a[0]); seen.images++; return drawImage.apply(this,a); };
  window.draw=(text='Příšerně žluťoučký',scale=.5,colors=['#00e7ff','#ff2ed2','#ffffff'])=>{
    seen={texts:0,images:0,used:new Set()};
    const cv=document.createElement('canvas'); cv.width=1080*scale; cv.height=1920*scale;
    const c=cv.getContext('2d'); c.scale(scale,scale);
    artScene(c,'helix',colors,700,4.3,.5,.3,text);
    return {...seen,cv};
  };
}"""


@contextmanager
def lettering():
    """studio() without its fallback fonts: the app's own are there, and loaded."""
    with studio() as page:
        page.route('**/assets/fonts/*', lambda route: route.fulfill(path=FONTS / route.request.url.split('/')[-1]))
        page.reload(wait_until='domcontentloaded')
        loaded = page.evaluate("""async()=>{
          const faces=await document.fonts.load('700 91px "Space Grotesk"','Aabcř');
          await document.fonts.ready;
          return faces.length;
        }""")
        assert loaded == 2, 'the latin and the latin-ext file'
        page.evaluate(SETUP)
        yield page


class HelixTests(unittest.TestCase):
    def test_letters_come_from_pictures_of_them(self):
        with lettering() as page:
            found = page.evaluate("""()=>{
              // A web font on its way: the letters are drawn directly, and not kept.
              const check=document.fonts.check;
              document.fonts.check=()=>false;
              const waiting=draw();
              document.fonts.check=check;
              const first=draw(), later=draw();
              return {waiting:[waiting.texts,waiting.images], first:first.texts,
                later:[later.texts,later.images]};
            }""")
            self.assertEqual(found['waiting'], [108, 0])
            self.assertGreater(found['first'], 0)
            self.assertEqual(found['later'], [0, 108])

    def test_nothing_is_cut_off(self):
        with lettering() as page:
            found = page.evaluate("""()=>{
              const pictures=[...draw('ÅǺÉŘĢgjy@W🎵مح漢',1).used];
              // Ink on the outermost pixels would mean that some was left outside.
              const touching=pictures.filter(p=>{
                const {width:w,height:h}=p, d=p.getContext('2d').getImageData(0,0,w,h).data;
                return d.some((v,i)=>i%4===3 && v &&
                  (i<4*w || i>=4*w*(h-1) || (i>>2)%w===0 || (i>>2)%w===w-1));
              });
              return [pictures.length,touching.length];
            }""")
            self.assertGreater(found[0], 10)
            self.assertEqual(found[1], 0)

    def test_the_same_picture_whatever_was_drawn_before(self):
        with lettering() as page:
            found = page.evaluate("""()=>{
              const read=()=>draw().cv.toDataURL(), first=read();
              // Other sizes, colours and letters, enough of them to empty the cache.
              for(let i=0;i<60;i++) draw('abcdefghijklmnopqrstuvwxyz',i%3?1:.25,
                ['#'+(65536+i*997).toString(16).slice(-6).padStart(6,'0'),'#22d3ee','#ffffff']);
              const after=read();
              document.fonts.dispatchEvent(new Event('loadingdone'));
              const rebuilt=draw();
              return {after:after===first, rebuilt:rebuilt.cv.toDataURL()===first, again:rebuilt.texts};
            }""")
            self.assertTrue(found['after'])
            self.assertTrue(found['rebuilt'])
            self.assertGreater(found['again'], 0, 'a font that arrives drops the pictures')


if __name__ == '__main__':
    unittest.main()
