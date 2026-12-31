import * as THREE from "three";
import { writeLabelQuad, type LabelRect } from "./label-layout.ts";

interface TextStyle {
  font: string;
  size: number;
  x: number;
  y: number;
  height: number;
  spacing: string;
}
interface Card {
  w: number;
  h: number;
  name: TextStyle;
  time: TextStyle;
}

// The cards share the Earth's framebuffer: no separately composited HTML text.
// A single atlas and one draw call cover the entire city catalogue. The atlas
// changes only for new text, selection/focus/hover, font loading or layout.
export class GlobeLabels {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private canvas = document.createElement("canvas");
  private context = this.canvas.getContext("2d")!;
  private texture = new THREE.CanvasTexture(this.canvas);
  private positions: THREE.BufferAttribute;
  private uv: THREE.BufferAttribute;
  private cards: Card[] = [];
  private layoutDirty = true;
  private dirty = true;
  private hovered = -1;
  private readonly ratio = Math.min(window.devicePixelRatio || 1, 2);
  private cellWidth = 1;
  private cellHeight = 1;
  private columns = 4;
  private buttons: HTMLButtonElement[];

  constructor(buttons: HTMLButtonElement[]) {
    this.buttons = buttons;
    const geometry = new THREE.BufferGeometry();
    this.positions = new THREE.BufferAttribute(
      new Float32Array(buttons.length * 12),
      3,
    ).setUsage(THREE.DynamicDrawUsage);
    this.uv = new THREE.BufferAttribute(
      new Float32Array(buttons.length * 8),
      2,
    );
    geometry.setAttribute("position", this.positions);
    geometry.setAttribute("uv", this.uv);
    geometry.setIndex(
      buttons.flatMap((_, i) => {
        const v = i * 4;
        return [v, v + 2, v + 1, v + 2, v + 3, v + 1];
      }),
    );
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: { atlas: { value: this.texture } },
        vertexShader: `varying vec2 cardUV;void main(){cardUV=uv;gl_Position=vec4(position,1.0);}`,
        fragmentShader: `
        uniform sampler2D atlas;
        varying vec2 cardUV;
        void main(){
          gl_FragColor=texture2D(atlas,cardUV);
          #include <colorspace_fragment>
        }
      `,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.mesh.name = "city-labels";
    this.mesh.renderOrder = 10000;
    this.mesh.frustumCulled = false;
    for (const [i, button] of buttons.entries()) {
      button.addEventListener("pointerenter", (event) => {
        if (event.pointerType === "mouse") {
          this.hovered = i;
          this.invalidate();
        }
      });
      button.addEventListener("pointerleave", () => {
        if (this.hovered === i) {
          this.hovered = -1;
          this.invalidate();
        }
      });
      button.addEventListener("focus", () => this.invalidate());
      button.addEventListener("blur", () => this.invalidate());
    }
  }
  get bytes(): number {
    return this.canvas.width * this.canvas.height * 4;
  }
  invalidate(layout = false): void {
    this.dirty = true;
    this.layoutDirty ||= layout;
  }
  begin(visible: boolean): void {
    this.mesh.visible = visible;
    if (!visible) return;
    if (this.layoutDirty) this.measure();
    if (this.dirty) this.paint();
    (this.positions.array as Float32Array).fill(2); // Hidden cards become clipped, degenerate triangles.
  }
  size(index: number): Card {
    return this.cards[index];
  }
  place(index: number, rect: LabelRect, width: number, height: number): void {
    writeLabelQuad(
      this.positions.array as Float32Array,
      index,
      rect,
      width,
      height,
    );
  }
  end(): void {
    if (this.mesh.visible) this.positions.needsUpdate = true;
  }
  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }

  private measure(): void {
    const hidden = this.buttons.map((button) => button.hidden);
    for (const button of this.buttons) button.hidden = false;
    this.cards = this.buttons.map((button) => {
      const box = button.getBoundingClientRect();
      const text = (element: HTMLElement): TextStyle => {
        const style = getComputedStyle(element),
          rect = element.getBoundingClientRect();
        return {
          font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
          size: parseFloat(style.fontSize),
          x: rect.left - box.left,
          y: rect.top - box.top,
          height: rect.height,
          spacing: style.letterSpacing,
        };
      };
      return {
        w: box.width,
        h: box.height,
        name: text(button.children[0] as HTMLElement),
        time: text(button.children[1] as HTMLElement),
      };
    });
    this.buttons.forEach((button, i) => (button.hidden = hidden[i]));
    this.cellWidth =
      Math.ceil(Math.max(1, ...this.cards.map((card) => card.w)) * this.ratio) +
      4;
    this.cellHeight =
      Math.ceil(Math.max(1, ...this.cards.map((card) => card.h)) * this.ratio) +
      4;
    const width = this.columns * this.cellWidth,
      height =
        Math.max(1, Math.ceil(this.buttons.length / this.columns)) *
        this.cellHeight;
    if (width !== this.canvas.width || height !== this.canvas.height) {
      this.texture.dispose();
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.cards.forEach((card, i) => {
      const x = (i % this.columns) * this.cellWidth + 2,
        y = Math.floor(i / this.columns) * this.cellHeight + 2;
      const u = x / this.canvas.width,
        v = 1 - y / this.canvas.height;
      const right = (x + card.w * this.ratio) / this.canvas.width,
        bottom = 1 - (y + card.h * this.ratio) / this.canvas.height;
      (this.uv.array as Float32Array).set(
        [u, v, right, v, u, bottom, right, bottom],
        i * 8,
      );
    });
    this.uv.needsUpdate = true;
    this.layoutDirty = false;
    this.dirty = true;
  }
  private paint(): void {
    const ctx = this.context;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.cards.forEach((card, i) => {
      const button = this.buttons[i],
        selected = button.classList.contains("selected");
      ctx.save();
      ctx.translate(
        (i % this.columns) * this.cellWidth + 2,
        Math.floor(i / this.columns) * this.cellHeight + 2,
      );
      ctx.scale(this.ratio, this.ratio);
      ctx.beginPath();
      ctx.rect(0, 0, card.w, card.h);
      ctx.clip();
      const gradient = ctx.createLinearGradient(0, 0, card.w, 0);
      gradient.addColorStop(0, selected ? "#2c2821eb" : "#07121cd9");
      gradient.addColorStop(1, selected ? "#15191c66" : "#07121c33");
      ctx.fillStyle = this.hovered === i ? "#183945" : gradient;
      ctx.fillRect(0, 0, card.w, card.h);
      ctx.fillStyle = selected ? "#ffcf8a" : "#85c9c884";
      ctx.fillRect(0, 0, 1, card.h);
      if (document.activeElement === button) {
        ctx.strokeStyle = "#86dfcf";
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, card.w - 2, card.h - 2);
      }
      const draw = (
        value: string,
        style: TextStyle,
        color: string,
        ellipsis = false,
      ) => {
        ctx.font = style.font;
        ctx.letterSpacing = style.spacing === "normal" ? "0px" : style.spacing;
        if (ellipsis) {
          const max = card.w - style.x - 8;
          if (ctx.measureText(value).width > max) {
            while (value.length && ctx.measureText(value + "…").width > max)
              value = value.slice(0, -1);
            value += "…";
          }
        }
        const metrics = ctx.measureText("Mg");
        const ascent = metrics.fontBoundingBoxAscent ?? style.size * 0.8,
          descent = metrics.fontBoundingBoxDescent ?? style.size * 0.2;
        ctx.fillStyle = color;
        ctx.shadowColor = "#000";
        ctx.shadowBlur = 5 * this.ratio;
        ctx.shadowOffsetY = this.ratio;
        ctx.fillText(
          value,
          style.x,
          style.y + (style.height - ascent - descent) / 2 + ascent,
        );
      };
      draw(
        button.children[0].textContent ?? "",
        card.name,
        selected ? "#efd4aa" : "#a6bdcd",
        true,
      );
      draw(
        button.children[1].textContent ?? "",
        card.time,
        selected ? "#ffe1af" : "#e8f7f7",
      );
      ctx.restore();
    });
    this.texture.needsUpdate = true;
    this.dirty = false;
  }
}
