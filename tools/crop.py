import os
import sys, numpy as np
from PIL import Image, ImageDraw, ImageFont
p,x0,y0,x1,y1,out=sys.argv[1:7]; sc=float(sys.argv[7]) if len(sys.argv)>7 else 1.0
step=int(sys.argv[8]) if len(sys.argv)>8 else 100
x0,y0,x1,y1=map(int,(x0,y0,x1,y1))
a=np.asarray(Image.open(os.path.join(os.environ.get('SCAN_DIR', 'scan'), f'hr-{p}.png')).convert('RGB')).astype(float)[y0:y1,x0:x1]
m=a.min(2); m=np.clip((m-150)/(250-150),0,1)*255
im=Image.fromarray(m.astype('uint8')).convert('RGB')
im=im.resize((int(im.width*sc),int(im.height*sc)))
d=ImageDraw.Draw(im)
f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',11)
for x in range((x0//step+1)*step,x1,step):
    X=(x-x0)*sc; d.line([(X,0),(X,im.height)],fill=(0,160,255),width=1); d.text((X+2,2),str(x),fill=(0,90,200),font=f)
for y in range((y0//step+1)*step,y1,step):
    Y=(y-y0)*sc; d.line([(0,Y),(im.width,Y)],fill=(255,0,160),width=1); d.text((2,Y+1),str(y),fill=(200,0,120),font=f)
im.save(out)
