import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Camera } from "three";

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
      _onTouchStart: (event: {
        pointerId: number;
        pageX: number;
        pageY: number;
      }) => void;
      _pointerPositions: Record<number, { x: number; y: number }>;
    };
    const move = internal._onPointerMove;
    const up = internal._onPointerUp;
    internal._onPointerMove = (event) => {
      if (internal._pointers.includes(event.pointerId)) move(event);
    };
    internal._onPointerUp = (event) => {
      if (!internal._pointers.includes(event.pointerId)) return;
      const previousCount = internal._pointers.length;
      up(event);
      // Upstream restores 2→1, but not 3→2 (the third touch set state=NONE).
      if (previousCount > 2 && internal._pointers.length === 2) {
        const pointerId = internal._pointers[0];
        const position = internal._pointerPositions[pointerId];
        internal._onTouchStart({
          pointerId,
          pageX: position.x,
          pageY: position.y,
        });
      }
    };
    // super.connect() already attached cancellation before the wrappers existed.
    surface.removeEventListener("pointercancel", up);
    surface.addEventListener("pointercancel", internal._onPointerUp);
  }
}
