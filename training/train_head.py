import numpy as np, csv, os, torch, torch.nn as nn, json
torch.manual_seed(0); np.random.seed(0)
rows=list(csv.DictReader(open('/home/claude/ml/manifest.csv')))
F=np.zeros((len(rows),2,1280),np.float32); have=np.zeros(len(rows),bool)
for f in sorted(os.listdir('/home/claude/ml/feats')):
    z=np.load('/home/claude/ml/feats/'+f); F[z['i']]=z['f']; have[z['i']]=True
print('features for',have.sum(),'of',len(rows))
CROPS=sorted(set(r['crop'] for r in rows)); GR=['A','B','C']
yc=np.array([CROPS.index(r['crop']) for r in rows]); yg=np.array([GR.index(r['grade']) if r['grade'] else -1 for r in rows])
sp=np.array([r['split'] for r in rows]); src=np.array([r['src'] for r in rows])
tr=np.where((sp=='train')&have)[0]; va=np.where((sp=='val')&have)[0]; te=np.where((sp=='test')&have)[0]
class Head(nn.Module):
    def __init__(s,nc):
        super().__init__(); s.d=nn.Dropout(0.3)
        s.c=nn.Sequential(nn.Linear(1280,256),nn.ReLU(),nn.Dropout(0.3),nn.Linear(256,nc))
        s.g=nn.Sequential(nn.Linear(1280,256),nn.ReLU(),nn.Dropout(0.3),nn.Linear(256,3))
    def forward(s,x): x=s.d(x); return s.c(x), s.g(x)
h=Head(len(CROPS))
# class weights (sqrt-inverse frequency)
cc=np.bincount(yc[tr],minlength=len(CROPS)); wc=torch.tensor((cc.max()/np.maximum(cc,1))**0.5,dtype=torch.float32)
gc=np.bincount(yg[tr][yg[tr]>=0],minlength=3); wg=torch.tensor((gc.max()/gc)**0.5,dtype=torch.float32)
lc=nn.CrossEntropyLoss(weight=wc,label_smoothing=0.05); lg=nn.CrossEntropyLoss(weight=wg,ignore_index=-1,label_smoothing=0.05)
opt=torch.optim.AdamW(h.parameters(),1e-3,weight_decay=1e-3)
X=torch.tensor(F); YC=torch.tensor(yc); YG=torch.tensor(yg)
def evaluate(ix):
    h.eval()
    with torch.no_grad(): c,g=h(X[ix,0])
    pc=c.argmax(1).numpy(); pg=g.argmax(1).numpy(); m=yg[ix]>=0
    return (pc==yc[ix]).mean(), (pg[m]==yg[ix][m]).mean(), pc, pg, torch.softmax(c,1).numpy(), torch.softmax(g,1).numpy()
best=(0,None); EP=40
sched=torch.optim.lr_scheduler.CosineAnnealingLR(opt,EP)
for ep in range(EP):
    h.train(); perm=np.random.permutation(tr)
    for b in range(0,len(perm),256):
        ix=perm[b:b+256]; v=torch.randint(0,2,(len(ix),))
        x=X[ix,v]; c,g=h(x); loss=lc(c,YC[ix])+lg(g,YG[ix])
        opt.zero_grad(); loss.backward(); opt.step()
    sched.step()
    ac,ag,*_=evaluate(va)
    if ac+ag>best[0]: best=(ac+ag,{k:v.clone() for k,v in h.state_dict().items()})
    if ep%5==4: print(ep,'val crop',round(ac,3),'grade',round(ag,3))
h.load_state_dict(best[1])
ac,ag,pc,pg,Pc,Pg=evaluate(te)
print('TEST crop acc',round(ac,3),'grade acc',round(ag,3), 'n',len(te))
from sklearn.metrics import confusion_matrix, classification_report
m=yg[te]>=0
print('grade confusion (rows=true A,B,C):\n',confusion_matrix(yg[te][m],pg[m]))
for s in set(src[te]):
    k=src[te]==s; mk=m&k
    print(s,'crop',round((pc[k]==yc[te][k]).mean(),3),'grade',round((pg[mk]==yg[te][mk]).mean(),3) if mk.any() else '-', k.sum())
print(classification_report(yc[te],pc,labels=list(range(len(CROPS))),target_names=CROPS,zero_division=0))
torch.save({'state':h.state_dict(),'crops':CROPS},'/home/claude/ml/head.pt')
json.dump({'crops':CROPS,'grades':GR},open('/home/claude/ml/labels.json','w'))
