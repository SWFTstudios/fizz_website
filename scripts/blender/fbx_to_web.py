"""
Convert the Fizz product FBX (KeyShot/SolidWorks export, ~2.4M faces) into a web-ready GLB.

    pip install bpy                     # Blender as a Python module (5.x), or run inside Blender
    python scripts/blender/fbx_to_web.py path/to/Fizz.fbx /tmp/fizz-bottle-raw.glb 0.05
    python scripts/blender/quantize_glb.py /tmp/fizz-bottle-raw.glb fizz-final/models/fizz-bottle.glb

What it does:
  - drops cameras and the internal valve/spring parts that are hidden inside the opaque column
  - bakes transforms, decimates every part (ratio arg, default 0.05), joins parts into
    Body (base) / Lid / Button / Housing / Canister / Shell / Liquid
  - assigns named materials the viewer restyles: Color_Matte, Color_Gloss, Spout, Accent, Clear, Liquid
  - moves the bottle so the base centre sits at the origin, then exports GLB (Y-up)
"""
import bpy, re, sys
from mathutils import Vector, Matrix
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
SRC = args[0]
OUT = args[1]
RATIO = float(args[2]) if len(args) > 2 else 0.05
MINF = int(args[3]) if len(args) > 3 else 400  # never decimate a part below this many faces
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=SRC)
for o in list(bpy.data.objects):
    if o.type in ('CAMERA','LIGHT'): bpy.data.objects.remove(o)

DROP = re.compile(r'^(11088|1_5X1|6_8X1|9_5X1|BOTTOM_PINVE|CARBACTIVATIONPIN|NEWBOTTOMSEAL|O_XING|NORINGTOSEAL|CANISTERPUSHER|CARNCANISTERINTERFACESEAL|INNERCANISTERVAL|CANISTERHOLDERFILTER|SPOUTSPRING|SPRING2|M3PLUNGERSCREW|PLUNGERNUT|MIFENG2|NEWSPRINGBASE|ORINGSPOUT|CARBPLUNGER|LIDSEAL|LIDPT2COMOLD|LEVERDOWEL|LEVERPIN|BOTTLEMAINBODY.*\.00[246]$)')
LID = re.compile(r'^(CARBLID|LIDFLAP|SPOUT|LEVERLOCK|CARBONLY_LIDHANDLE)')
BUTTON = re.compile(r'^(LEVERBODY|LEVEROVERMOLD)')
HOUSING = re.compile(r'^(CANISTERHOLDERMAIN|BOTTOMCANISTER)')
def cat(o):
    """Movable groups the viewer animates: Lid (twists off with the housing), Button (push to fizz),
    Housing (untwists from the lid), Canister (sits inside the housing, held by the lid)."""
    n=o.name
    if n=='ActivelyCarb': return 'Liquid'
    if n.startswith('BOTTLEMAINBODY'): return 'Shell'
    if n.startswith('CANISTERBODY'): return 'Canister'
    if BUTTON.match(n): return 'Button'
    if HOUSING.match(n): return 'Housing'
    if LID.match(n): return 'Lid'
    return 'Body'
def matname(o):
    m=o.material_slots[0].material.name if o.material_slots and o.material_slots[0].material else ''
    c=cat(o)
    if c=='Liquid': return 'Liquid'
    if c=='Shell': return 'Clear'
    if c=='Canister':
        return {'002':'Brass','006':'Canister_Label'}.get(o.name.rsplit('.',1)[-1],'Canister')
    if 'HighPolish' in m: return 'Color_Gloss'
    if 'Silicone' in m: return 'Seal'
    if 'Stainless' in m: return 'Metal'
    if 'SPOUTMAINBODY' in m: return 'Spout'
    if 'Textured_YS1288B_Approx   #6' in m: return 'Accent'
    return 'Color_Matte'
mats={}
def M(name):
    if name not in mats: mats[name]=bpy.data.materials.new(name)
    return mats[name]
dropped=0
meshes=[o for o in bpy.data.objects if o.type=='MESH']
for o in meshes:
    if DROP.match(o.name): bpy.data.objects.remove(o); dropped+=1
meshes=[o for o in bpy.data.objects if o.type=='MESH']
total=0
groups={}
for o in meshes:
    mn=matname(o); c=cat(o)
    # bake world transform
    o.data=o.data.copy()
    o.data.transform(o.matrix_world); 
    o.parent=None; o.matrix_world=Matrix.Identity(4)
    o.data.materials.clear(); o.data.materials.append(M(mn))
    f=len(o.data.polygons)
    r=RATIO
    if c=='Shell': r=RATIO*1.2
    if f*r<MINF: r=min(1.0,MINF/f)
    if r<1:
        mod=o.modifiers.new('dec','DECIMATE'); mod.ratio=r; mod.use_collapse_triangulate=True
    groups.setdefault(c,[]).append(o)
for o in list(bpy.data.objects):
    if o.type=='EMPTY': bpy.data.objects.remove(o)
# apply modifiers and join per group
dg=bpy.context.evaluated_depsgraph_get()
for c,objs in groups.items():
    for o in objs:
        bpy.context.view_layer.objects.active=o
        for mod in o.modifiers: 
            with bpy.context.temp_override(object=o): bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active=objs[0]
    if len(objs)>1: bpy.ops.object.join()
    objs[0].name=c; objs[0].data.name=c
# recentre: base centre at origin, using shell bounds
sh=bpy.data.objects['Shell']
xs=[v.co.x for v in sh.data.vertices]; ys=[v.co.y for v in sh.data.vertices]; zs=[v.co.z for v in sh.data.vertices]
cx=(min(xs)+max(xs))/2; cy=(min(ys)+max(ys))/2
allz=[v.co.z for o in bpy.data.objects if o.type=='MESH' for v in o.data.vertices]
T=Matrix.Translation((-cx,-cy,-min(allz)))
for o in bpy.data.objects:
    if o.type=='MESH':
        o.data.transform(T)
        bpy.context.view_layer.objects.active=o
        o.select_set(True)
        bpy.ops.object.shade_auto_smooth(angle=0.6) if hasattr(bpy.ops.object,'shade_auto_smooth') else None
        print("OBJ",o.name,len(o.data.polygons), sorted({s.material.name for s in o.material_slots}))
        total+=len(o.data.polygons)
print("dropped",dropped,"total faces",total)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_apply=True, export_yup=True,
    export_normals=True, export_texcoords=False, export_materials='EXPORT', export_animations=False,
    export_cameras=False, export_lights=False)
