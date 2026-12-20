import torch, torch.nn as nn, timm, json, sys, numpy as np, onnx
sys.path.insert(0,'/home/claude/ml/scripts')
ck=torch.load('/home/claude/ml/head.pt'); CROPS=ck['crops']
class Head(nn.Module):
    def __init__(s,nc):
        super().__init__(); s.d=nn.Dropout(0.3)
        s.c=nn.Sequential(nn.Linear(1280,256),nn.ReLU(),nn.Dropout(0.3),nn.Linear(256,nc))
        s.g=nn.Sequential(nn.Linear(1280,256),nn.ReLU(),nn.Dropout(0.3),nn.Linear(256,3))
    def forward(s,x): x=s.d(x); return s.c(x), s.g(x)
class Full(nn.Module):
    def __init__(s):
        super().__init__()
        s.b=timm.create_model('mobilenetv3_large_100.ra_in1k',pretrained=True)
        s.h=Head(len(CROPS)); s.h.load_state_dict(ck['state'])
        s.register_buffer('mean',torch.tensor([0.485,0.456,0.406]).view(1,3,1,1)); s.register_buffer('std',torch.tensor([0.229,0.224,0.225]).view(1,3,1,1))
    def forward(s,x):   # x: RGB 0..1, 1x3x224x224
        f=s.b.forward_head(s.b.forward_features((x-s.mean)/s.std),pre_logits=True)
        c,g=s.h(f); return torch.softmax(c,1), torch.softmax(g,1)
m=Full().eval(); x=torch.rand(1,3,224,224)
out=sys.argv[1]
torch.onnx.export(m,x,out,input_names=['image'],output_names=['crop_probs','grade_probs'],opset_version=17,dynamo=False)
onnx.checker.check_model(out)
import onnxruntime as ort
s=ort.InferenceSession(out); a=s.run(None,{'image':x.numpy()})
with torch.no_grad(): b=m(x)
print('max diff',float(np.abs(a[0]-b[0].numpy()).max()),float(np.abs(a[1]-b[1].numpy()).max()))
json.dump({'version':sys.argv[2],'size':224,'resize':256,'crops':CROPS,'grades':['A','B','C']},open(sys.argv[3],'w'),ensure_ascii=False)
