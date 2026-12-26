// In-place iterative radix-2 FFT; re.length must be a power of two.
export function fft(re,im){
  const n=re.length;
  for(let i=1,j=0;i<n;i++){
    let bit=n>>1;
    for(;j&bit;bit>>=1) j^=bit;
    j^=bit;
    if(i<j){
      let t=re[i]; re[i]=re[j]; re[j]=t;
      t=im[i]; im[i]=im[j]; im[j]=t;
    }
  }
  for(let len=2;len<=n;len<<=1){
    const ang=-2*Math.PI/len, wr=Math.cos(ang), wi=Math.sin(ang);
    for(let i=0;i<n;i+=len){
      let cr=1, ci=0;
      for(let k=i;k<i+len/2;k++){
        const m=k+len/2;
        const xr=re[m]*cr-im[m]*ci, xi=re[m]*ci+im[m]*cr;
        re[m]=re[k]-xr; im[m]=im[k]-xi;
        re[k]+=xr; im[k]+=xi;
        const next=cr*wr-ci*wi;
        ci=cr*wi+ci*wr; cr=next;
      }
    }
  }
}
