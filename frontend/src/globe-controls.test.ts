import {test} from "node:test";
import assert from "node:assert/strict";
import {PerspectiveCamera} from "three";
import {GlobeControls} from "./globe-controls.ts";

class Surface extends EventTarget {
  ownerDocument=new EventTarget();
  style={}; clientWidth=400; clientHeight=700;
  getRootNode(){return this.ownerDocument;}
  setPointerCapture(){} releasePointerCapture(){}
  getBoundingClientRect(){return {left:0,top:0,width:400,height:700};}
}
function pointer(type:string,id:number,x:number,y=250){
  return Object.assign(new Event(type),{pointerId:id,pointerType:"touch",pageX:x,pageY:y,clientX:x,clientY:y});
}
function setup(){
  const surface=new Surface();
  const camera=new PerspectiveCamera(40,400/700,.05,100); camera.position.set(0,0,7.5);
  const controls=new GlobeControls(camera,surface as unknown as HTMLElement);
  controls.enablePan=false;controls.enableDamping=false;
  return {surface,camera,controls};
}
test("a finger starting on other UI cannot hijack the active drag",()=>{
  const {surface,camera,controls}=setup();
  surface.dispatchEvent(pointer("pointerdown",1,100));
  const before=camera.position.clone();
  for(let i=0;i<20;i++){
    surface.ownerDocument.dispatchEvent(pointer("pointermove",2,300+i));
    surface.ownerDocument.dispatchEvent(pointer("pointerup",2,300+i));
    assert.ok(before.distanceTo(camera.position)<1e-10);
  }
  surface.ownerDocument.dispatchEvent(pointer("pointermove",1,101));
  assert.ok(before.angleTo(camera.position)<.01);
  controls.dispose();
});
test("two registered fingers zoom without alternating camera directions; release rebases drag",()=>{
  const {surface,camera,controls}=setup();
  surface.dispatchEvent(pointer("pointerdown",1,100));
  surface.dispatchEvent(pointer("pointerdown",2,300));
  const before=camera.position.clone();
  for(let i=0;i<20;i++){
    surface.ownerDocument.dispatchEvent(pointer("pointermove",1,100-i));
    surface.ownerDocument.dispatchEvent(pointer("pointermove",2,300+i));
    assert.ok(before.angleTo(camera.position)<1e-7);
  }
  assert.ok(camera.position.length()<before.length());
  surface.ownerDocument.dispatchEvent(pointer("pointerup",2,319));
  const direction=camera.position.clone();
  surface.ownerDocument.dispatchEvent(pointer("pointermove",1,82));
  assert.ok(direction.angleTo(camera.position)<.02);
  surface.dispatchEvent(pointer("pointercancel",1,82));
  surface.ownerDocument.dispatchEvent(pointer("pointermove",1,350));
  controls.dispose();
});
