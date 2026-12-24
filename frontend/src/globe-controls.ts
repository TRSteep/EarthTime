import {OrbitControls} from "three/addons/controls/OrbitControls.js";
import type {Camera} from "three";

// Three 0.186.1 listens for moves/up on ownerDocument without checking that
// pointerdown was received by this control. A second finger on other UI can
// therefore be mistaken for the first finger and produce alternating rotations.
export class GlobeControls extends OrbitControls {
  constructor(camera: Camera, surface: HTMLElement) {
    super(camera, surface);
    // These pinned-version callbacks are looked up when pointerdown registers
    // the document listeners. Keep the guard local to this controller.
    const internal = this as unknown as {
      _pointers: number[];
      _onPointerMove: (event: PointerEvent) => void;
      _onPointerUp: (event: PointerEvent) => void;
    };
    const move=internal._onPointerMove;
    const up=internal._onPointerUp;
    internal._onPointerMove=event=>{
      if(internal._pointers.includes(event.pointerId)) move(event);
    };
    internal._onPointerUp=event=>{
      if(internal._pointers.includes(event.pointerId)) up(event);
    };
    // super.connect() already attached cancellation before the wrappers existed.
    surface.removeEventListener("pointercancel", up);
    surface.addEventListener("pointercancel", internal._onPointerUp);
  }
}
