import os, re, csv, random, hashlib
R='/home/claude/ml/data'; rows=[]
def add(path, crop, grade, group, src, test_ok=True):
    rows.append(dict(path=path, crop=crop, grade=grade or '', group=f'{src}:{group}', src=src, test_ok=int(test_ok)))
# AgriFreshNET
amap={'banana':'banana','bittermelon':'bitter_gourd','cucumber':'cucumber','orange':'orange','papaya':'raw_papaya','tomato':'tomato','eggplant':'brinjal','pineapple':'pineapple'}
base=f'{R}/agri/Processed Data'
for d in os.listdir(base):
    dl=d.lower(); g='C' if dl.startswith('rotten') else 'B' if dl.startswith('semi') else 'A'
    crop=next(v for k,v in amap.items() if k in dl)
    for f in os.listdir(f'{base}/{d}'):
        orig=re.sub(r'^aug_\d+_','',f)
        add(f'{base}/{d}/{f}', crop, g, d+'/'+orig, 'agri')  # fruits are 'other' as crops, but their rot still teaches the grade head
# Potato BD (multi-view per tuber -> group by minute)
base=f'{R}/potbd'
for d in os.listdir(base):
    cond=d.split('__')[1]
    g='A' if cond=='Healthy' else 'B' if (cond.startswith('Scab') or cond.endswith(('Mild','Moderate'))) else 'C'
    for f in os.listdir(f'{base}/{d}'):
        add(f'{base}/{d}/{f}','potato',g,d+'/'+f[:15],'potbd')
# PotatoCare (augmented, no group info -> train only)
base=f'{R}/potcare/Potato Disease Dataset'
pmap={'Healthy Potatoes':'A','Blackspot Bruising':'B','Common Scab':'B','Black Scurf':'B','Dry Rot':'C','Soft Rot':'C','Brown Rot':'C','Pink Rot':'C','Blackleg':'C'}
for d,g in pmap.items():
    for f in os.listdir(f'{base}/{d}'): add(f'{base}/{d}/{f}','potato',g,d+'/'+f,'potcare',False)
# 15-veg (partial)
base=f'{R}/hf/veg15/Vegetable Images/test'
vmap={'Bean':'bean','Bitter_Gourd':'bitter_gourd','Bottle_Gourd':'bottle_gourd','Brinjal':'brinjal'}
for d,c in vmap.items():
    for f in os.listdir(f'{base}/{d}'): add(f'{base}/{d}/{f}',c,'',d+'/'+f,'veg15')
# fruit & vegetable recognition (web images)
base=f'{R}/hf/fv'
fmap={'apple':'apple','banana':'banana','orange':'orange','pineapple':'pineapple','cabbage':'cabbage','carrot':'carrot','cauliflower':'cauliflower','chilli pepper':'green_chili','cucumber':'cucumber','eggplant':'brinjal','garlic':'garlic','ginger':'ginger','onion':'onion','potato':'potato','raddish':'radish','tomato':'tomato'}
for d in os.listdir(base):
    c=fmap.get(d,'other')
    for f in os.listdir(f'{base}/{d}'): add(f'{base}/{d}/{f}',c,'',d+'/'+f,'fv')
# imagenette -> other
random.seed(0)
base=f'{R}/hf/imagenette2-160/train'
for d in os.listdir(base):
    fs=sorted(os.listdir(f'{base}/{d}')); random.shuffle(fs)
    for f in fs[:120]: add(f'{base}/{d}/{f}','other','',d+'/'+f,'imnette')
# Daffodil Intl. Univ. tomato grading (Bangladesh, real market photos) - appended last so feature indices stay valid
base=f'{R}/tomdiu'
for d,g in [('Fresh','A'),('Rotten','C')]:
    for f in sorted(os.listdir(f'{base}/{d}')): add(f'{base}/{d}/{f}','tomato',g,f[:13],'tomdiu')
# split by group: ~15% test, ~10% val
def bucket(g): return int(hashlib.md5(g.encode()).hexdigest(),16)%100
for r in rows:
    b=bucket(r['group'])
    r['split']='train' if not r['test_ok'] else (('test' if b<30 else 'val' if b<40 else 'train') if r['src']=='tomdiu' else ('test' if b<15 else 'val' if b<25 else 'train'))
with open('/home/claude/ml/manifest.csv','w',newline='') as fh:
    w=csv.DictWriter(fh,fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
from collections import Counter
print(len(rows)); print(Counter((r['crop']) for r in rows)); print(Counter((r['split'],r['grade']) for r in rows if r['grade']))
