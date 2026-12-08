"""
Shrink a GLB with KHR_mesh_quantization (int16 positions, int8 normals), no extra dependencies beyond numpy.
three.js GLTFLoader supports this extension natively.

    python scripts/blender/quantize_glb.py in.glb out.glb
"""
import json, struct, sys, numpy as np
src,dst=sys.argv[1],sys.argv[2]
d=open(src,'rb').read()
jl=struct.unpack('<I',d[12:16])[0]; J=json.loads(d[20:20+jl]); bo=20+jl; bl=struct.unpack('<I',d[bo:bo+4])[0]; BIN=d[bo+8:bo+8+bl]
CT={5126:('f4',4),5123:('u2',2),5125:('u4',4),5122:('i2',2),5120:('i1',1)}
NC={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}
def read(ai):
    a=J['accessors'][ai]; bv=J['bufferViews'][a['bufferView']]; t,sz=CT[a['componentType']]; n=NC[a['type']]
    off=bv.get('byteOffset',0)+a.get('byteOffset',0); stride=bv.get('byteStride',sz*n)
    raw=np.frombuffer(BIN,dtype=np.uint8,count=stride*(a['count']-1)+sz*n,offset=off)
    arr=np.lib.stride_tricks.as_strided(raw.view(np.dtype(t))[:0] if False else np.frombuffer(BIN,dtype=t,count=(stride*(a['count']-1)+sz*n)//sz,offset=off),shape=(a['count'],n),strides=(stride,sz))
    return np.array(arr)
newbin=bytearray(); views=[]; accs=[]
def addview(b,target,stride=None):
    while len(newbin)%4: newbin.append(0)
    v={'buffer':0,'byteOffset':len(newbin),'byteLength':len(b)}
    if stride: v['byteStride']=stride
    if target: v['target']=target
    newbin.extend(b); views.append(v); return len(views)-1
for node in J['nodes']:
    if 'mesh' not in node: continue
    assert not any(k in node for k in ('rotation','scale','matrix')), node
    mesh=J['meshes'][node['mesh']]
    P=[read(p['attributes']['POSITION']) for p in mesh['primitives']]
    allp=np.concatenate(P); mn=allp.min(0); mx=allp.max(0); c=(mn+mx)/2; h=float((mx-mn).max()/2)
    s=h/32767.0
    t0=node.get('translation',[0,0,0])
    node['translation']=[float(t0[i]+c[i]) for i in range(3)]; node['scale']=[s,s,s]
    for prim,p in zip(mesh['primitives'],P):
        q=np.round((p-c)/s).astype(np.int16)
        q4=np.zeros((len(q),4),np.int16); q4[:,:3]=q
        bv=addview(q4.tobytes(),34962,8)
        accs.append({'bufferView':bv,'componentType':5122,'count':len(q),'type':'VEC3','min':q.min(0).tolist(),'max':q.max(0).tolist()})
        prim['attributes']['POSITION']=len(accs)-1
        if 'NORMAL' in prim['attributes']:
            nrm=read(prim['attributes']['NORMAL']); nrm/=np.maximum(np.linalg.norm(nrm,axis=1,keepdims=True),1e-8)
            n4=np.zeros((len(nrm),4),np.int8); n4[:,:3]=np.round(nrm*127).astype(np.int8)
            bv=addview(n4.tobytes(),34962,4)
            accs.append({'bufferView':bv,'componentType':5120,'normalized':True,'count':len(nrm),'type':'VEC3'})
            prim['attributes']['NORMAL']=len(accs)-1
        for k in list(prim['attributes']):
            if k not in ('POSITION','NORMAL'): del prim['attributes'][k]
        if 'indices' in prim:
            idx=read(prim['indices']).ravel()
            if idx.max()<65536: b=idx.astype(np.uint16).tobytes(); ct=5123
            else: b=idx.astype(np.uint32).tobytes(); ct=5125
            bv=addview(b,34963)
            accs.append({'bufferView':bv,'componentType':ct,'count':len(idx),'type':'SCALAR'})
            prim['indices']=len(accs)-1
J['accessors']=accs; J['bufferViews']=views
while len(newbin)%4: newbin.append(0)
J['buffers']=[{'byteLength':len(newbin)}]
for k in ('extensionsUsed','extensionsRequired'):
    J[k]=sorted(set(J.get(k,[]))|{'KHR_mesh_quantization'})
js=json.dumps(J,separators=(',',':')).encode()
while len(js)%4: js+=b' '
out=struct.pack('<III',0x46546C67,2,12+8+len(js)+8+len(newbin))+struct.pack('<II',len(js),0x4E4F534A)+js+struct.pack('<II',len(newbin),0x004E4942)+bytes(newbin)
open(dst,'wb').write(out); print(len(d),'->',len(out))
