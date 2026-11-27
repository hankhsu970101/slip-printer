import os
import sys, numpy as np
from PIL import Image
_c={}
def img(p):
    if p not in _c: _c[p]=np.asarray(Image.open(os.path.join(os.environ.get('SCAN_DIR', 'scan'), f'hr-{p}.png')).convert('RGB')).astype(int).min(2)
    return _c[p]
def lines(p,x0,x1,y0,y1,axis='v',frac=0.4,thr=190):
    a=img(p)[y0:y1,x0:x1]<thr
    f=a.mean(0) if axis=='v' else a.mean(1)
    off=x0 if axis=='v' else y0
    out=[];i=0
    while i<len(f):
        if f[i]>=frac:
            j=i
            while j<len(f) and f[j]>=frac: j+=1
            out.append(round(off+(i+j-1)/2,1)); i=j
        else: i+=1
    return out
if __name__=='__main__':
    p=int(sys.argv[1]); x0,x1,y0,y1=map(int,sys.argv[2:6]); ax=sys.argv[6]; fr=float(sys.argv[7]) if len(sys.argv)>7 else 0.4
    print(lines(p,x0,x1,y0,y1,ax,fr))
