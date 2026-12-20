import torch, timm, csv, numpy as np, os, sys, time
from PIL import Image, ImageFile
import torchvision.transforms as T
ImageFile.LOAD_TRUNCATED_IMAGES=True
torch.set_num_threads(2)
rows=list(csv.DictReader(open('/home/claude/ml/manifest.csv')))
m=timm.create_model('mobilenetv3_large_100.ra_in1k',pretrained=True).eval()
norm=T.Normalize([0.485,0.456,0.406],[0.229,0.224,0.225])
center=T.Compose([T.Resize(256),T.CenterCrop(224),T.ToTensor(),norm])
aug=T.Compose([T.RandomResizedCrop(224,scale=(0.35,1.0)),T.RandomHorizontalFlip(),T.RandomRotation(20),T.ColorJitter(0.3,0.3,0.2,0.03),T.ToTensor(),norm])
VIEWS=int(sys.argv[1]) if len(sys.argv)>1 else 2
class DS(torch.utils.data.Dataset):
    def __len__(s): return len(rows)
    def __getitem__(s,i):
        r=rows[i]
        try: im=Image.open(r['path']).convert('RGB')
        except Exception: im=Image.new('RGB',(256,256))
        im.thumbnail((400,400))
        vs=[center(im)]+[aug(im) for _ in range(VIEWS-1)] if r['split']=='train' else [center(im)]*VIEWS
        return torch.stack(vs), i
out='/home/claude/ml/feats'; os.makedirs(out,exist_ok=True)
CH=2048
dl=torch.utils.data.DataLoader(DS(),batch_size=64,num_workers=2)
buf=[];idx=[];chunk=0;t0=time.time()
def flush():
    global buf,idx,chunk
    if buf: np.savez(f'{out}/c{chunk:03d}.npz',f=np.concatenate(buf),i=np.concatenate(idx)); chunk+=1; buf=[];idx=[]
done=set()
for f in os.listdir(out):
    if f.endswith('.npz'): done.update(np.load(f'{out}/{f}')['i'].tolist())
chunk=len([f for f in os.listdir(out) if f.endswith('.npz')])
with torch.no_grad():
    for n,(x,i) in enumerate(dl):
        if all(int(k) in done for k in i): continue
        B,V=x.shape[:2]
        f=m.forward_head(m.forward_features(x.flatten(0,1)),pre_logits=True).reshape(B,V,-1)
        buf.append(f.numpy().astype(np.float16)); idx.append(i.numpy())
        if sum(len(b) for b in buf)>=CH: flush()
        if n%20==0: print(n*64, len(rows), round(time.time()-t0), flush=True)
flush(); print('DONE',flush=True)
