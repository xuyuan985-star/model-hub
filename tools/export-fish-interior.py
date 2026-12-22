"""Bake the authored Tide apartment into small, offline WebGL batches.

Run with Blender 4.2 in background, factory startup, autoexec disabled and
the HomeHall or NewGame_Interaction v05 scene open. Run once per scene. This exporter does not save the source .blend.
No rigs, reference actors, animation data or character maps are exported.
"""
from base64 import b64encode
from collections import defaultdict
import json
import math
from pathlib import Path
import re
import struct
import sys
import tempfile

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


SCENE = bpy.context.scene
ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / 'web/assets/tide'
ROOMS = 'NewGame_Interaction' in Path(bpy.data.filepath).name
DUTY = 'TideRoom' if ROOMS else 'TideHall'
# Only the listed CC0 / CC BY household models can enter the second scene.
FURNITURE = {
    'BB · 三座沙发 | Wig42': 'sofa',
    'BB · 壁架与花器 | Wig42': 'shelf',
    'BB · 枝果瓶 | Wig42': 'vase',
    'BB · 柜上藏书 | Jay-Artist': 'books',
    'BB · 青瓷壶 | Jay-Artist': 'pot',
    'BB · 西墙抽屉柜 | Jay-Artist': 'drawers',
    'BB · 起居茶几 | Jay-Artist': 'table',
    'BB · 北窗帘 1 | Jay-Artist': 'blind',
    'BB · 纸罩吊灯 | Jay-Artist': 'pendant',
    'PH  |  modern_wooden_cabinet': 'sideboard',
    'PH  |  wall_clock': 'clock',
    'PH  |  chinese_screen_panels': 'screen'
}
EXTRA_MAPS = {
    'oak_veneer_03_Diffuse': ('oak', 512),
    'wool_boucle_Diffuse': ('boucle', 512),
    'herringbone_parquet_Diffuse': ('parquet', 1024),
    'modern_wooden_cabinet_diff': ('cabinet', 512),
    'wall_clock_diff': ('dial', 512),
    'chinese_screen_panels_diff': ('fold', 512),
    'book-spines.jpg': ('spines', 512),
    'Shade-paper.jpg': ('paper', 256)
}
TEXTURES = {
    'carpet-text3b.jpg': ('runner', 768),
    'natural_walnut_veneer_Diffuse': ('wood', 1024),
    'Wallpaper.jpg': ('wall', 512),
    'white_plaster_02_Diffuse': ('plaster', 512),
    'poly_wool_herringbone_Diffuse': ('wool', 512),
    'quatrefoil_jacquard_fabric_Diffuse': ('jacquard', 512),
    'rough_linen_Diffuse': ('linen', 512),
    'potted_plant_02_leaves_diff': ('leaf', 512),
    'potted_plant_04_diff': ('fern', 512),
    'book_pattern_Diffuse': ('book', 512),
}
ALLOWED = ('01 Shell', '02 Doors', '03 Observation', '06 Optional', 'BB ·', 'PF 01', 'PF 11',
           'PF 12', 'PF 13', 'PH  |', '五金', '住宅', '地面', '旧宅', '木作', '玄关', '窗边', '过道')
VERT = struct.Struct('<3h3bB2hBB')


def source(o):
    if ROOMS and (len(o.users_collection)!=1 or o.users_collection[0].name not in FURNITURE):
        return False
    return (o.type == 'MESH' and not o.hide_render and o.users_collection
            and all(c.name.startswith(ALLOWED) for c in o.users_collection)
            and not o.find_armature())


def category(o):
    if ROOMS:
        return FURNITURE[o.users_collection[0].name]
    if o.name.startswith('potted_plant_02'):
        return 'plant'
    if o.name.startswith('potted_plant_04') and '.' not in o.name:
        return 'fern'
    if o.users_collection[0].name.startswith('PF 13') and not o.name.startswith('查验板'):
        return 'drape'
    m = re.match(r'D0([1-5])(?: ·| .*leaf| peephole)',o.name)
    if m:
        return 'door'+m[1]
    if o.name.startswith('玄关收音机'):
        return 'radio'
    if o.name.startswith('近查茶具'):
        return 'tea'
    if o.name.startswith('铜座台灯'):
        return 'lamp'
    return 'hall'


def tex_for(m):
    if '灰泥' in m.name or '顶灰' in m.name:
        return 'plaster'
    if not m.use_nodes:
        return ''
    for node in m.node_tree.nodes:
        if node.type=='TEX_IMAGE' and node.image and node.image.name in TEXTURES:
            return TEXTURES[node.image.name][0]
    return ''


def special(m):
    name=m.name
    if '窗外风景' in name or '下窗玻璃' in name:return 'view'
    if 'Lampshade' in name:return 'light'
    if '顶灯余色' in name:return 'spot'
    if '玄关镜面' in name or '光学玻璃' in name:return 'mirror'
    if '竖纹门板' in name:return 'door'
    if '旧宅铺板' in name:return 'floor'
    if any(s in name for s in ('Brass','Chrome','Steel','铜','黄铜','金属')):return 'metal'
    return ''


def rgb(m):
    return [round(min(1,max(0,v)),4) for v in m.diffuse_color[:3]]


def prepare(objects):
    # Skip the inverted outline hulls. Most metallic fittings have far more
    # segments than pixels on a phone, so retain their contours at a lower LOD.
    for o in objects:
        for mod in o.modifiers:
            if mod.type=='SOLIDIFY' and 'ToonOutline' in mod.name:mod.show_viewport=False
            if mod.type=='BEVEL':mod.segments=1
        n=len(o.data.polygons)
        ratio=1
        if n>350:
            if ROOMS:
                tag=category(o)
                cap={'sofa':2400, 'shelf':460, 'vase':1120, 'pot':950, 'table':730, 'sideboard':1480}.get(tag,1700)
                ratio=min(1,cap/n)
            elif 'dirt' in o.name:ratio=min(.18,160/n)
            elif 'leaves' in o.name or '_plant' in o.name:ratio=.76
            elif '_pot' in o.name:ratio=.22
            elif '嵌灯' in o.name:ratio=.095
            elif '茶具' in o.name:ratio=.115
            elif '台灯' in o.name:ratio=min(.3,1250/n)
            elif '收音机' in o.name:ratio=min(.38,710/n)
            elif 'Blind' in o.name:ratio=.4
        if ratio<1:
            lod=o.modifiers.new('Mobile LOD','DECIMATE')
            lod.ratio=max(.005,ratio)
            lod.use_collapse_triangulate=True
    bpy.context.view_layer.update()


def baked_meshes(objects):
    dg=bpy.context.evaluated_depsgraph_get()
    pts,faces=[],[]
    pending=[]
    for obj in objects:
        o=obj.evaluated_get(dg)
        geo=o.data
        if not geo.polygons or not geo.materials:continue
        geo.calc_loop_triangles()
        matrix=o.matrix_world.copy()
        start=len(pts)
        pts.extend(matrix @ v.co for v in geo.vertices)
        faces.extend(tuple(start+i for i in tri.vertices) for tri in geo.loop_triangles)
        pending.append((obj,o,geo,start,matrix))
    tree=BVHTree.FromPolygons(pts,faces,all_triangles=True)
    # A cosine-weighted hemisphere in each vertex's normal frame.
    rays=[]
    for j in range(12):
        r=math.sqrt((j+.5)/12)
        angle=j*2.3999632
        rays.append(Vector((r*math.cos(angle),r*math.sin(angle),math.sqrt(1-r*r))))
    seen={}
    def ao(i,n):
        k=(i,round(n.x,1),round(n.y,1),round(n.z,1))
        if k in seen:return seen[k]
        orig=pts[i]+n*.006
        rot=Vector((0,0,1)).rotation_difference(n)
        shade=0
        for ray in rays:
            h=tree.ray_cast(orig,rot@ray,.6)[3]
            if h is not None:shade+=(1-h/.6)**2
        seen[k]=round(255*(1-.84*shade/len(rays)))
        return seen[k]
    materials=[]
    ids={}
    groups=defaultdict(list)
    for obj,o,geo,start,matrix in pending:
        nmat=matrix.to_3x3().inverted_safe().transposed()
        uv=geo.uv_layers.active
        corners=geo.corner_normals
        vcache={}
        tag=category(obj)
        for tri in geo.loop_triangles:
            m=geo.materials[tri.material_index]
            if not m or '线色' in m.name: continue
            if m not in ids:
                assert not re.search('DeepSeek|MToon|VRM|Hair|Skin|Head|eye',m.name),m.name
                ids[m]=len(materials)
                materials.append(dict(map=tex_for(m),color=rgb(m),effect=special(m)))
            mi=ids[m]
            group=groups[(tag,tex_for(m))]
            for ci in (reversed(tri.loops) if matrix.to_3x3().determinant()<0 else tri.loops):
                if ci not in vcache:
                    idx=start+geo.loops[ci].vertex_index
                    p=pts[idx]
                    n=(nmat@corners[ci].vector).normalized()
                    u,v=uv.data[ci].uv if uv else (0,0)
                    vcache[ci]=VERT.pack(round(p.x*2048),round(p.z*2048),-round(p.y*2048),
                        round(n.x*127),round(n.z*127),-round(n.y*127),mi,
                        max(-32767,min(32767,round(u*1024))),max(-32767,min(32767,round(v*1024))),
                        ao(idx,n),0)
                group.append(vcache[ci])
    print(len(pts),'positions',len(faces),'triangles',len(materials),'environment surfaces')
    return groups,materials


def encode(blob):
    return b64encode(blob).decode('ascii')


def batches(groups):
    data=[]
    for (tag,texture),corners in sorted(groups.items()):
        def emit():
            v=b''.join(lookup)
            raw=struct.pack('<%dH'%len(indices),*indices)
            data.append(dict(part=tag,map=texture,n=len(lookup),data=encode(v+raw)))
        lookup={}
        indices=[]
        for i,k in enumerate(corners):
            if i%3==0 and len(lookup)>65000:
                emit()
                lookup={};indices=[]
            indices.append(lookup.setdefault(k,len(lookup)))
        if indices:emit()
    return data


def maps():
    result={}
    # Pack the scene's original, licensed environment maps as textures. An
    # embedded map works on file:// WebViews with external file access disabled.
    with tempfile.TemporaryDirectory() as tmp:
        for name,(key,n) in (EXTRA_MAPS if ROOMS else TEXTURES).items():
            im=bpy.data.images[name]
            assert im.packed_file
            out=Path(tmp)/(key+'.jpg')
            im.scale(n,n)
            im.filepath_raw=str(out)
            im.file_format='JPEG'
            im.save()
            result[key]='data:image/jpeg;base64,'+encode(out.read_bytes())
    return result


def main():
    assert ROOMS or 'PseudoFish_HomeHall' in Path(bpy.data.filepath).name
    if ROOMS:TEXTURES.update(EXTRA_MAPS)
    TARGET.mkdir(exist_ok=True,parents=True)
    objects=[o for o in SCENE.objects if source(o)]
    assert all('NC ONLY' not in c.name for o in objects for c in o.users_collection)
    assert len(objects)>(30 if ROOMS else 400)
    prepare(objects)
    groups,materials=baked_meshes(objects)
    mesh=batches(groups)
    payload=dict(version=1,materials=materials,mesh=mesh,textures=maps())
    if ROOMS:
        bounds={}
        for (tag,_),vertices in groups.items():
            axes=list(zip(*(struct.unpack_from('<3h',v) for v in set(vertices))))
            b=bounds.setdefault(tag,[[40960]*3,[-40960]*3])
            for i,axis in enumerate(axes):
                b[0][i]=min(b[0][i],min(axis))
                b[1][i]=max(b[1][i],max(axis))
        payload['bounds']={tag:[[round(v/2048,4) for v in vec] for vec in b] for tag,b in bounds.items()}
        print('FURNITURE',payload['bounds'])
    out=TARGET/('rooms.js' if ROOMS else 'hall.js')
    out.write_text('// Room meshes and maps. See CREDITS.txt. Generated by tools/export-fish-interior.py.\n'
                   +'window.'+DUTY+'='+json.dumps(payload,separators=(',',':'))+';\n',encoding='ascii')
    print(len(objects),'objects',len(mesh),'batches',out.stat().st_size,'bytes')


if __name__=='__main__':
    main()
