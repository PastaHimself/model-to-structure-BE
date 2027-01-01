import { CUSTOM_BLOCK_COLOR_FALLBACK } from './colors.js';
import { selectedPreviewConflicts } from './model.js';
import { escapePreviewXml, renderModelSvg } from './svg.js';
import type { PreviewData, PreviewModel } from './types.js';

const PAGE_STYLE = `
:root{color-scheme:light dark;font-family:system-ui,sans-serif;background:#111827;color:#e5e7eb}
*{box-sizing:border-box}body{margin:0;padding:1rem}#preview-app{max-width:1400px;margin:auto}
#preview-toolbar{display:flex;flex-wrap:wrap;gap:.65rem;align-items:center;margin-bottom:.75rem}
#preview-toolbar label{display:inline-flex;gap:.3rem;align-items:center;font-size:.85rem}
#preview-toolbar select,#preview-toolbar button{background:#1f2937;color:inherit;border:1px solid #4b5563;border-radius:.25rem;padding:.3rem .45rem}
#preview-toolbar button{cursor:pointer}#preview-stage{min-height:320px;overflow:hidden;border:1px solid #4b5563;border-radius:.4rem;background:#1f2937;touch-action:none;cursor:grab}
#preview-stage:active{cursor:grabbing}#preview-stage svg{display:block;max-width:100%;height:auto;min-height:320px;margin:auto;background:#f8fafc}
#preview-help{font-size:.8rem;color:#9ca3af;flex-basis:100%;margin:.1rem 0}
#preview-summary{display:flex;flex-wrap:wrap;gap:1rem;align-items:flex-start;margin-top:.75rem}
#preview-counts{font-variant-numeric:tabular-nums;font-size:.85rem;line-height:1.7}
#preview-legend{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:.3rem;flex:1}
.preview-legend-item{display:flex;align-items:center;gap:.4rem;font-size:.78rem}.preview-swatch{display:inline-block;width:1rem;height:1rem;border:1px solid #6b7280;flex:none}
.preview-legend-name{overflow-wrap:anywhere;flex:1}.preview-legend-count{font-variant-numeric:tabular-nums;color:#9ca3af}
#preview-color-note{font-size:.72rem;color:#9ca3af;max-width:1000px;line-height:1.4}
#preview-data{display:none}
`.trim();

/** Create the serializable, binary-derived data consumed by the offline client. */
export function createPreviewData(model: PreviewModel): PreviewData {
  const selected = selectedPreviewConflicts(model);
  const conflicts = model.options.conflictPositions.length > 0 && selected.length > 0
    ? selected
    : model.conflicts;
  return {
    format: 'm2s-preview-v1',
    size: model.size,
    worldOrigin: model.worldOrigin,
    indexOrder: 'ZYX',
    indexFormula: '(x * sizeY + y) * sizeZ + z',
    palette: model.palette.map((material) => ({
      name: material.name,
      states: material.permutation.states,
      version: material.permutation.version,
      color: material.color,
      fallback: material.fallback,
      count: material.count,
      secondaryCount: material.secondaryCount,
    })),
    primary: Array.from(model.primary),
    secondary: Array.from(model.secondary),
    counts: { ...model.counts },
    layers: model.layers.map((layer) => ({ ...layer })),
    conflicts: conflicts.map((conflict) => ({ index: conflict.index, position: conflict.position })),
    options: {
      view: model.options.view,
      layer: model.options.layer,
      cellSize: model.options.cellSize,
      padding: model.options.padding,
      grid: model.options.grid,
      boundingBox: model.options.boundingBox,
      ground: model.options.ground,
      groundLevel: model.options.groundLevel,
      anchor: model.options.anchor,
      anchorPosition: model.options.anchorPosition,
      conflicts: model.options.conflicts,
      layerFilter: model.options.layerFilter,
      title: model.options.title,
    },
  };
}

function scriptJson(value: PreviewData): string {
  const serialized = JSON.stringify(value);
  return serialized
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function checked(value: boolean): string {
  return value ? ' checked' : '';
}

function selected(value: boolean): string {
  return value ? ' selected' : '';
}

function legendMarkup(model: PreviewModel): string {
  return model.palette.map((material, index) => (
    `<li class="preview-legend-item" data-legend-index="${index}" data-block="${escapePreviewXml(material.name)}">`
    + `<span class="preview-swatch" style="background-color:${escapePreviewXml(material.color)}"></span>`
    + `<span class="preview-legend-name">${escapePreviewXml(material.name)}</span>`
    + `<span class="preview-legend-count" data-legend-count="${index}">${material.count}</span></li>`
  )).join('');
}

function countsMarkup(model: PreviewModel): string {
  const counts = model.counts;
  return `<span>Cells: <strong data-count="cells">${counts.cells}</strong></span>`
    + `<span>Occupied: <strong data-count="occupied">${counts.occupied}</strong></span>`
    + `<span>Written: <strong data-count="written">${counts.written}</strong></span>`
    + `<span>Transparent -1: <strong data-count="empty">${counts.empty}</strong></span>`
    + `<span>Explicit air: <strong data-count="explicitAir">${counts.explicitAir}</strong></span>`
    + `<span>Conflicts: <strong data-count="conflicts">${counts.conflicts}</strong></span>`;
}

function controlsMarkup(model: PreviewModel): string {
  const options = model.options;
  const sizeY = model.size[1];
  const views: readonly { readonly value: string; readonly label: string }[] = [
    { value: 'isometric', label: 'Isometric' },
    { value: 'top', label: 'Top' },
    { value: 'front', label: 'Front' },
    { value: 'side', label: 'Side' },
    { value: 'layer', label: 'Y layer' },
  ];
  const viewOptions = views.map((view) => (
    `<option value="${view.value}"${selected(options.view === view.value)}>${view.label}</option>`
  )).join('');
  return `<div id="preview-toolbar" aria-label="Preview controls">`
    + `<label for="preview-view">View</label><select id="preview-view" data-control="view">${viewOptions}</select>`
    + `<label for="preview-layer">Y layer <output id="preview-layer-value" for="preview-layer">${options.layer}</output></label>`
    + `<input id="preview-layer" data-control="layer" type="range" min="0" max="${sizeY - 1}" step="1" value="${options.layer}">`
    + `<label><input id="preview-layer-filter" data-control="layer-filter" type="checkbox"${checked(options.layerFilter)}> Filter layer</label>`
    + `<label><input id="preview-grid" data-control="grid" type="checkbox"${checked(options.grid)}> Grid</label>`
    + `<label><input id="preview-bounding-box" data-control="bounding-box" type="checkbox"${checked(options.boundingBox)}> Bounding box</label>`
    + `<label><input id="preview-ground" data-control="ground" type="checkbox"${checked(options.ground)}> Ground</label>`
    + `<label><input id="preview-anchor" data-control="anchor" type="checkbox"${checked(options.anchor)}> Anchor</label>`
    + `<label><input id="preview-conflicts" data-control="conflicts" type="checkbox"${checked(options.conflicts)}> Conflicts</label>`
    + `<button id="preview-zoom-out" data-action="zoom-out" type="button">Zoom -</button>`
    + `<button id="preview-zoom-in" data-action="zoom-in" type="button">Zoom +</button>`
    + `<span id="preview-zoom-value" data-control="zoom">100%</span>`
    + `<button id="preview-reset" data-action="reset" type="button">Reset view</button>`
    + `<p id="preview-help" data-control="orbit-pan">Drag to orbit; Shift-drag or right-drag to pan; use the wheel or buttons to zoom. Select Y layer for layer filtering.</p>`
    + `</div>`;
}

// This is intentionally plain browser JavaScript: no imports, network, CDN, or Node APIs.
// The projection mirrors svg.ts at the default orbit and adds local orbit/zoom/pan state.
const CLIENT_SCRIPT = String.raw`
(function(){
'use strict';
var byId=function(id){var value=document.getElementById(id);if(!value){throw new Error('Missing preview control: '+id);}return value;};
var data=JSON.parse(byId('preview-data').textContent);
var stage=byId('preview-stage');
var viewControl=byId('preview-view');
var layerControl=byId('preview-layer');
var layerValue=byId('preview-layer-value');
var layerFilter=byId('preview-layer-filter');
var gridControl=byId('preview-grid');
var boundsControl=byId('preview-bounding-box');
var groundControl=byId('preview-ground');
var anchorControl=byId('preview-anchor');
var conflictsControl=byId('preview-conflicts');
var zoomValue=byId('preview-zoom-value');
var state={view:data.options.view,layer:data.options.layer,zoom:1,panX:0,panY:0,orbitX:0,orbitY:0};
var unit=data.options.cellSize;
var padding=data.options.padding;
var COS=Math.sqrt(3)/2;
var STYLE='.preview-cell{stroke:none}.preview-grid-line{stroke:#64748b;stroke-width:.55;opacity:.38;fill:none}.preview-bounding-box{stroke:#0f172a;stroke-width:1.25;fill:none;stroke-dasharray:5 3}.preview-ground{stroke:#16803c;stroke-width:1.5;fill:none;stroke-dasharray:7 3}.preview-anchor{stroke:#dc2626;stroke-width:1.5;fill:#fff7ed;fill-opacity:.9}.preview-anchor-line{stroke:#dc2626;stroke-width:1;fill:none}.preview-conflict{stroke:#c026d3;stroke-width:2;fill:#fae8ff;fill-opacity:.35}';
function esc(value){return String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');}
function fmt(value){return String(Number(value.toFixed(4)));}
function coords(index){var sz=data.size[2],sy=data.size[1];return{x:Math.floor(index/(sy*sz)),y:Math.floor(index/sz)%sy,z:index%sz};}
function material(cell){var index=cell.p>=0?cell.p:cell.s;var value=index>=0?data.palette[index]:null;return{index:index,value:value,color:value?value.color:'transparent',transparent:!value,air:!!value&&value.name==='minecraft:air'};}
function rawPoint(x,y,z,view){
 var sx=data.size[0],sy=data.size[1],sz=data.size[2];
 if(view==='top'||view==='layer'){return{x:x*unit,y:z*unit,depth:y};}
 if(view==='front'){return{x:x*unit,y:(sy-y)*unit,depth:z};}
 if(view==='side'){return{x:z*unit,y:(sy-y)*unit,depth:x};}
 var dx=x-sx/2,dy=y-sy/2,dz=z-sz/2;
 var cy=Math.cos(state.orbitY),sy2=Math.sin(state.orbitY);
 var rx=dx*cy-dz*sy2,rz=dx*sy2+dz*cy;
 var cx=Math.cos(state.orbitX),sx2=Math.sin(state.orbitX);
 var ry=dy*cx-rz*sx2;
 return{x:(rx-rz)*COS*unit,y:(rx+rz)*0.5*unit-ry*unit,depth:rx+rz+ry};
}
function projection(view){
 var sx=data.size[0],sy=data.size[1],sz=data.size[2],points=[];
 [0,sx].forEach(function(x){[0,sy].forEach(function(y){[0,sz].forEach(function(z){points.push(rawPoint(x,y,z,view));});});});
 var minX=Math.min.apply(null,points.map(function(p){return p.x;}));
 var maxX=Math.max.apply(null,points.map(function(p){return p.x;}));
 var minY=Math.min.apply(null,points.map(function(p){return p.y;}));
 var maxY=Math.max.apply(null,points.map(function(p){return p.y;}));
 var ox=padding-minX,oy=padding-minY;
 return{width:maxX-minX+padding*2,height:maxY-minY+padding*2,point:function(x,y,z){var p=rawPoint(x,y,z,view);return{x:p.x+ox,y:p.y+oy,depth:p.depth};}};
}
function pointString(p){return fmt(p.x)+','+fmt(p.y);}
function pointsString(points){return points.map(pointString).join(' ');}
function line(a,b,className,attrs){return'<line class="'+className+'" x1="'+fmt(a.x)+'" y1="'+fmt(a.y)+'" x2="'+fmt(b.x)+'" y2="'+fmt(b.y)+'"'+(attrs||'')+'/>';}
function shade(color,factor){var match=/^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(color);if(!match){return color;}var rgb=match[1],alpha=match[2]||'';var out='';for(var i=0;i<3;i+=1){var value=parseInt(rgb.slice(i*2,i*2+2),16);out+=Math.max(0,Math.min(255,Math.round(value*factor))).toString(16).padStart(2,'0');}return'#'+out+alpha;}
function fill(cell,color){return'fill="'+esc(color)+'" fill-opacity="'+(cell.transparent?'0':cell.air?'0.24':'1')+'"';}
function cellAttributes(cell,info){var layer=cell.p<0&&cell.s<0?'none':cell.p>=0?cell.s>=0?'primary+secondary':'primary':'secondary';var conflict=data.conflicts.some(function(item){return item.index===cell.index;});return' data-cell-index="'+cell.index+'" data-index="'+cell.index+'" data-zyx-index="'+cell.index+'" data-position="'+cell.x+','+cell.y+','+cell.z+'" data-x="'+cell.x+'" data-y="'+cell.y+'" data-z="'+cell.z+'" data-primary-index="'+cell.p+'" data-secondary-index="'+cell.s+'" data-palette-index="'+info.index+'" data-block="'+esc(info.value?info.value.name:'')+'" data-color="'+esc(info.color)+'" data-transparent="'+info.transparent+'" data-air="'+info.air+'" data-conflict="'+conflict+'" data-block-layer="'+layer+'"';}
function cellClass(cell,info){return'preview-cell'+(info.transparent?' preview-cell--transparent':info.air?' preview-cell--air':' preview-cell--occupied');}
function renderCell(cell,proj,view){
 var info=material(cell),attrs=cellAttributes(cell,info),cls=cellClass(cell,info);
 if(view!=='isometric'){
  var p=view==='front'||view==='side'?proj.point(cell.x,cell.y+1,cell.z):proj.point(cell.x,cell.y,cell.z);
  return'<rect class="'+cls+'"'+attrs+' x="'+fmt(p.x)+'" y="'+fmt(p.y)+'" width="'+fmt(unit)+'" height="'+fmt(unit)+'" data-screen-x="'+fmt(p.x)+'" data-screen-y="'+fmt(p.y)+'" '+fill(info,info.color)+'/>';
 }
 var top=[proj.point(cell.x,cell.y+1,cell.z),proj.point(cell.x+1,cell.y+1,cell.z),proj.point(cell.x+1,cell.y+1,cell.z+1),proj.point(cell.x,cell.y+1,cell.z+1)];
 var left=[proj.point(cell.x,cell.y+1,cell.z+1),proj.point(cell.x+1,cell.y+1,cell.z+1),proj.point(cell.x+1,cell.y,cell.z+1),proj.point(cell.x,cell.y,cell.z+1)];
 var right=[proj.point(cell.x+1,cell.y+1,cell.z),proj.point(cell.x+1,cell.y+1,cell.z+1),proj.point(cell.x+1,cell.y,cell.z+1),proj.point(cell.x+1,cell.y,cell.z)];
 function face(name,points,color){return'<polygon class="preview-face preview-face--'+name+'" data-face="'+name+'" points="'+pointsString(points)+'" '+fill(info,color)+'/>';}
 var faces=info.transparent?face('top',top,'transparent'):face('left',left,shade(info.color,0.68))+face('right',right,shade(info.color,0.82))+face('top',top,info.color);
 var center=proj.point(cell.x+0.5,cell.y+0.5,cell.z+0.5);
 return'<g class="'+cls+'"'+attrs+' data-screen-x="'+fmt(center.x)+'" data-screen-y="'+fmt(center.y)+'">'+faces+'</g>';
}
function grid(proj,view){
 if(!gridControl.checked){return'';}
 var sx=data.size[0],sy=data.size[1],sz=data.size[2],out=[];
 function add(a,b,axis,value){out.push(line(a,b,'preview-grid-line',' data-grid-axis="'+axis+'" data-grid-value="'+value+'"'));}
 var x,z,y;
 if(view==='top'||view==='layer'){for(x=0;x<=sx;x+=1){add(proj.point(x,state.layer,0),proj.point(x,state.layer,sz),'x',x);}for(z=0;z<=sz;z+=1){add(proj.point(0,state.layer,z),proj.point(sx,state.layer,z),'z',z);}}
 else if(view==='front'){for(x=0;x<=sx;x+=1){add(proj.point(x,0,0),proj.point(x,sy,0),'x',x);}for(y=0;y<=sy;y+=1){add(proj.point(0,y,0),proj.point(sx,y,0),'y',y);}}
 else if(view==='side'){for(z=0;z<=sz;z+=1){add(proj.point(0,0,z),proj.point(0,sy,z),'z',z);}for(y=0;y<=sy;y+=1){add(proj.point(0,y,0),proj.point(0,y,sz),'y',y);}}
 else{for(x=0;x<=sx;x+=1){add(proj.point(x,0,0),proj.point(x,0,sz),'x',x);}for(z=0;z<=sz;z+=1){add(proj.point(0,0,z),proj.point(sx,0,z),'z',z);}}
 return'<g id="preview-grid" data-overlay="grid">'+out.join('')+'</g>';
}
function bounds(proj,view){
 if(!boundsControl.checked){return'';}
 var sx=data.size[0],sy=data.size[1],sz=data.size[2],attrs='data-min="0,0,0" data-max="'+sx+','+sy+','+sz+'"';
 if(view!=='isometric'){
  var p=view==='front'||view==='side'?proj.point(0,sy,0):proj.point(0,state.layer,0);
  var w=(view==='side'?sz:sx)*unit,h=(view==='top'||view==='layer'?sz:sy)*unit;
  return'<g id="preview-bounding-box" data-overlay="bounding-box" '+attrs+'><rect class="preview-bounding-box" data-bounding-box="true" x="'+fmt(p.x)+'" y="'+fmt(p.y)+'" width="'+fmt(w)+'" height="'+fmt(h)+'"/></g>';
 }
 var corners=[[0,0,0],[sx,0,0],[0,sy,0],[0,0,sz],[sx,sy,0],[sx,0,sz],[0,sy,sz],[sx,sy,sz]];
 var edges=[[0,1],[0,2],[0,3],[4,1],[4,2],[4,7],[6,3],[6,2],[6,7],[5,3],[5,7],[5,1]],out=[];
 edges.forEach(function(edge,index){var a=corners[edge[0]],b=corners[edge[1]];out.push(line(proj.point(a[0],a[1],a[2]),proj.point(b[0],b[1],b[2]),'preview-bounding-box',' data-bounding-box-edge="'+index+'"'));});
 return'<g id="preview-bounding-box" data-overlay="bounding-box" '+attrs+'>'+out.join('')+'</g>';
}
function ground(proj,view){
 if(!groundControl.checked){return'';}
 var sx=data.size[0],sz=data.size[2],level=data.options.groundLevel,attrs='data-ground-level="'+level+'"';
 if(view==='isometric'){var points=[proj.point(0,level,0),proj.point(sx,level,0),proj.point(sx,level,sz),proj.point(0,level,sz)];return'<g id="preview-ground" data-overlay="ground" '+attrs+'><polygon class="preview-ground" data-ground="'+level+'" points="'+pointsString(points)+'"/></g>';}
 if(view==='top'||view==='layer'){var p=proj.point(0,state.layer,0);return'<g id="preview-ground" data-overlay="ground" '+attrs+'><rect class="preview-ground" data-ground="'+level+'" x="'+fmt(p.x)+'" y="'+fmt(p.y)+'" width="'+fmt(sx*unit)+'" height="'+fmt(sz*unit)+'"/></g>';}
 var end=view==='front'?proj.point(sx,level,0):proj.point(0,level,sz);
 return'<g id="preview-ground" data-overlay="ground" '+attrs+'>'+line(proj.point(0,level,0),end,'preview-ground',' data-ground="'+level+'"')+'</g>';
}
function anchor(proj){
 if(!anchorControl.checked){return'';}
 var a=data.options.anchorPosition,p=proj.point(a[0],a[1],a[2]),r=Math.max(3,unit*0.18),attrs='data-anchor="'+a.join(',')+'"';
 return'<g id="preview-anchor" data-overlay="anchor" '+attrs+'><circle class="preview-anchor" cx="'+fmt(p.x)+'" cy="'+fmt(p.y)+'" r="'+fmt(r)+'" '+attrs+'/>'+line({x:p.x-r*1.5,y:p.y},{x:p.x+r*1.5,y:p.y},'preview-anchor-line')+line({x:p.x,y:p.y-r*1.5},{x:p.x,y:p.y+r*1.5},'preview-anchor-line')+'</g>';
}
function conflicts(proj){
 if(!conflictsControl.checked){return'';}
 var out=data.conflicts.map(function(conflict){var c=coords(conflict.index),p=proj.point(c.x+0.5,c.y+0.5,c.z+0.5),r=Math.max(4,unit*0.22);return'<circle class="preview-conflict" data-conflict-index="'+conflict.index+'" data-position="'+c.x+','+c.y+','+c.z+'" cx="'+fmt(p.x)+'" cy="'+fmt(p.y)+'" r="'+fmt(r)+'"><title>Conflict at '+c.x+','+c.y+','+c.z+'</title></circle>';});
 return out.length?'<g id="preview-conflicts" data-overlay="conflicts" data-conflict-count="'+out.length+'">'+out.join('')+'</g>':'';
}
function updateCounts(cells){
 var counts={cells:cells.length,occupied:0,written:0,empty:0,explicitAir:0,conflicts:0},legend={};
 cells.forEach(function(cell){var info=material(cell);if(info.transparent){counts.empty+=1;}else{counts.written+=1;if(info.air){counts.explicitAir+=1;}else{counts.occupied+=1;}legend[info.index]=(legend[info.index]||0)+1;}});
 counts.conflicts=data.conflicts.length;
 Object.keys(counts).forEach(function(key){document.querySelectorAll('[data-count="'+key+'"]').forEach(function(node){node.textContent=String(counts[key]);});});
 data.palette.forEach(function(_,index){document.querySelectorAll('[data-legend-count="'+index+'"]').forEach(function(node){node.textContent=String(legend[index]||0);});});
}
function render(){
 var view=state.view,proj=projection(view),cells=[];
 for(var index=0;index<data.primary.length;index+=1){var c=coords(index);c.index=index;c.p=data.primary[index];c.s=data.secondary[index];if((view==='layer'||layerFilter.checked)&&c.y!==state.layer){continue;}c.depth=rawPoint(c.x,c.y,c.z,view).depth;cells.push(c);}
 cells.sort(function(a,b){return a.depth-b.depth||a.index-b.index;});
 var out=['<svg xmlns="http://www.w3.org/2000/svg" width="'+fmt(proj.width)+'" height="'+fmt(proj.height)+'" viewBox="0 0 '+fmt(proj.width)+' '+fmt(proj.height)+'" role="img" data-preview-view="'+view+'" data-view="'+view+'" data-layer="'+state.layer+'" data-size="'+data.size.join(',')+'" data-index-order="ZYX" data-cell-count="'+cells.length+'" data-structure-cells="'+data.primary.length+'">','<style>'+STYLE+'</style>','<g id="preview-scene" transform="translate('+fmt(state.panX)+' '+fmt(state.panY)+') scale('+fmt(state.zoom)+')">',grid(proj,view),'<g id="preview-cells" data-view="'+view+'" data-cell-count="'+cells.length+'">'];
 cells.forEach(function(cell){out.push(renderCell(cell,proj,view));});
 out.push('</g>',bounds(proj,view),ground(proj,view),anchor(proj),conflicts(proj),'</g></svg>');
 stage.innerHTML=out.join('');
 zoomValue.textContent=Math.round(state.zoom*100)+'%';
 updateCounts(cells);
}
function setView(view){state.view=view;viewControl.value=view;render();}
viewControl.addEventListener('change',function(){state.view=viewControl.value;render();});
layerControl.addEventListener('input',function(){state.layer=Number(layerControl.value);layerValue.textContent=String(state.layer);render();});
[layerFilter,gridControl,boundsControl,groundControl,anchorControl,conflictsControl].forEach(function(control){control.addEventListener('change',render);});
byId('preview-zoom-in').addEventListener('click',function(){state.zoom=Math.min(8,state.zoom*1.25);render();});
byId('preview-zoom-out').addEventListener('click',function(){state.zoom=Math.max(0.25,state.zoom/1.25);render();});
byId('preview-reset').addEventListener('click',function(){state.zoom=1;state.panX=0;state.panY=0;state.orbitX=0;state.orbitY=0;state.layer=data.options.layer;layerControl.value=String(state.layer);layerValue.textContent=String(state.layer);setView(data.options.view);});
var drag=null;
stage.addEventListener('pointerdown',function(event){drag={x:event.clientX,y:event.clientY,pan:event.shiftKey||event.button===1||event.button===2};stage.setPointerCapture(event.pointerId);});
stage.addEventListener('pointermove',function(event){if(!drag){return;}var dx=event.clientX-drag.x,dy=event.clientY-drag.y;drag.x=event.clientX;drag.y=event.clientY;if(drag.pan){state.panX+=dx;state.panY+=dy;}else{state.orbitY+=dx*0.01;state.orbitX+=dy*0.01;state.view='isometric';viewControl.value='isometric';}render();});
function endDrag(){drag=null;}
stage.addEventListener('pointerup',endDrag);stage.addEventListener('pointercancel',endDrag);stage.addEventListener('contextmenu',function(event){event.preventDefault();});
stage.addEventListener('wheel',function(event){event.preventDefault();state.zoom=Math.max(0.25,Math.min(8,state.zoom*Math.exp(-event.deltaY*0.001)));render();},{passive:false});
render();
})();
`;

/** Return a complete offline HTML document with embedded data, CSS, and JavaScript. */
export function renderModelHtml(model: PreviewModel): string {
  const data = createPreviewData(model);
  const title = escapePreviewXml(model.options.title);
  const initialSvg = renderModelSvg(model);
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + `<title>${title}</title><style>${PAGE_STYLE}</style></head><body>`
    + `<main id="preview-app" data-preview-format="m2s-preview-v1" data-size="${model.size.join(',')}">`
    + `<h1>${title}</h1>${controlsMarkup(model)}`
    + `<div id="preview-stage" data-control="orbit" tabindex="0" aria-label="Interactive orbit, zoom, and pan preview">${initialSvg}</div>`
    + `<section id="preview-summary" aria-label="Preview legend and counts"><div id="preview-counts">${countsMarkup(model)}</div>`
    + `<ul id="preview-legend" aria-label="Block color legend">${legendMarkup(model)}</ul></section>`
    + `<p id="preview-color-note">${escapePreviewXml(CUSTOM_BLOCK_COLOR_FALLBACK)}</p>`
    + `<script id="preview-data" type="application/json">${scriptJson(data)}</script>`
    + `<script>${CLIENT_SCRIPT}</script>`
    + '</main></body></html>';
}
