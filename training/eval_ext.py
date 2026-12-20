import onnxruntime as ort, numpy as np, json, os, sys
from PIL import Image
L=json.load(open('/home/claude/ml/out/labels.json')); s=ort.InferenceSession('/home/claude/ml/out/bhorsha.onnx')
def prep(p):
    im=Image.open(p).convert('RGB'); w,h=im.size; k=256/min(w,h); im=im.resize((round(w*k),round(h*k)),Image.BILINEAR)
    W,H=im.size; l=(W-224)//2; t=(H-224)//2; im=im.crop((l,t,l+224,t+224))
    return (np.asarray(im,np.float32)/255).transpose(2,0,1)[None]
for d in sys.argv[1:]:
    fs=sorted(os.listdir(d)); cr={}; gr=np.zeros(3,int); conf=[]
    for f in fs:
        c,g=s.run(None,{'image':prep(os.path.join(d,f))}); c=c[0]; g=g[0]
        top=L['crops'][c.argmax()]; cr[top]=cr.get(top,0)+1; conf.append(c.max())
        if top!='other' and c.max()>=0.6: gr[g.argmax()]+=1
    print(d, len(fs), 'crop:',dict(sorted(cr.items(),key=lambda x:-x[1])), '| confident(>=.6):',sum(np.array(conf)>=0.6), '| grade A/B/C among confident:',gr)
