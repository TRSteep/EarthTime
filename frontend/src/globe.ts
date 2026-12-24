import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {GlobeControls} from "./globe-controls";
import type { CityTime } from "./backend";
import { sunPosition, toXYZ } from "./geo";
import {
  HeightField,
  loadHeightField,
  reliefRadius,
  type TerrainSettings,
} from "./terrain";
import { applyReliefScale, createReliefGeometry } from "./terrain-mesh";
import { TERRAIN_ENABLED } from "./build";
import {rotationSpeed} from "./interaction";

const vertexShader = `
  attribute float elevation;
  varying float vElevation;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vPosition;
  void main() {
    vElevation = elevation;
    vUv = uv;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

interface Marker {
  city: CityTime;
  position: THREE.Vector3;
  dot: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  label: HTMLButtonElement;
}

export class Globe {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
  private readonly controls: OrbitControls;
  private readonly earthMaterial: THREE.ShaderMaterial;
  private readonly earth: THREE.Mesh<
    THREE.SphereGeometry,
    THREE.ShaderMaterial
  >;
  private readonly ocean: THREE.Mesh<
    THREE.SphereGeometry,
    THREE.ShaderMaterial
  >;
  private readonly atmosphere: THREE.Mesh<
    THREE.SphereGeometry,
    THREE.ShaderMaterial
  >;
  private heightField?: HeightField;
  private terrainSettings: TerrainSettings = {
    exaggeration: 20,
    bathymetry: false,
    detail: "standard",
  };
  private terrainReady = false;
  private readonly clouds: THREE.Mesh<
    THREE.SphereGeometry,
    THREE.MeshPhongMaterial
  >;
  private readonly sunlight = new THREE.DirectionalLight(0xffffff, 2);
  private readonly ambientLight = new THREE.AmbientLight(0xffffff, 1.2);
  private readonly labelLayer = document.createElement("div");
  private readonly markers: Marker[] = [];
  private labelSizes = new WeakMap<HTMLElement, {w:number; h:number}>();
  private readonly observer: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();
  private readonly screen = new THREE.Vector3();
  private readonly towardCamera = new THREE.Vector3();
  private readonly animationClock = new THREE.Clock();
  private readonly reducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  private selectedID = "istanbul";
  private reactionSpeed = 0.55;
  private labelsVisible = true;
  private active = true;
  private frame = 0;
  private width = 1;
  private height = 1;
  private focusAnimation?: {
    start: number;
    direction: THREE.Vector3;
    rotation: THREE.Quaternion;
    distance: number;
    targetDistance: number;
  };
  private onRotateChange: (rotating: boolean) => void;

  constructor(
    private host: HTMLElement,
    cities: CityTime[],
    onSelect: (id: string) => void,
    onRotateChange: (rotating: boolean) => void,
  ) {
    this.onRotateChange = onRotateChange;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, matchMedia("(pointer: coarse)").matches ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x050b13, 0);
    this.renderer.domElement.setAttribute(
      "aria-label",
      "Трёхмерная Земля. Перетащите для вращения, используйте колесо для приближения.",
    );
    this.renderer.domElement.setAttribute("role", "img");
    this.host.append(this.renderer.domElement);
    this.labelLayer.className = "globe-labels";
    this.host.append(this.labelLayer);
    this.camera.position.set(...toXYZ(25, 25, matchMedia("(pointer: coarse)").matches ? 7.5 : 4.3));
    // The shared surface receives touches starting on labels as well as canvas.
    this.controls = new GlobeControls(this.camera, this.host);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.65;
    this.controls.maxDistance = matchMedia("(pointer: coarse)").matches ? 10 : 6;
    this.controls.minPolarAngle = 0.1;
    this.controls.maxPolarAngle = Math.PI - 0.1;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.rotateSpeed = 0.55;
    this.controls.addEventListener("start", () => { this.focusAnimation=undefined; });

    const placeholder = new THREE.DataTexture(
      new Uint8Array([30, 70, 95, 255]),
      1,
      1,
    );
    placeholder.needsUpdate = true;
    this.earthMaterial = new THREE.ShaderMaterial({
      uniforms: {
        dayMap: { value: placeholder },
        nightMap: { value: placeholder },
        sunDirection: { value: new THREE.Vector3(...sunPosition(new Date())) },
        lightingEnabled: { value: 0 },
        bathymetry: { value: 0 },
      },
      vertexShader,
      fragmentShader: `
        uniform sampler2D dayMap;
        uniform sampler2D nightMap;
        uniform vec3 sunDirection;
        uniform float lightingEnabled;
        uniform float bathymetry;
        varying float vElevation;
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vPosition;
        void main() {
          vec3 normal = normalize(vNormal);
          vec3 radial = normalize(vPosition);
          float sunlight = dot(radial, sunDirection);
          float night = 1.0 - smoothstep(-0.1045, 0.0523, sunlight);
          vec3 surface = texture2D(dayMap, vUv).rgb;
          if (bathymetry > 0.5) {
            if (vElevation < 0.0) {
              float depth = clamp(-vElevation / 11000.0, 0.0, 1.0);
              surface = mix(vec3(0.08, 0.5, 0.57), vec3(0.005, 0.012, 0.07), pow(depth, 0.65));
            } else {
              float height = clamp(vElevation / 6500.0, 0.0, 1.0);
              surface = mix(vec3(0.16, 0.32, 0.21), vec3(0.65, 0.49, 0.3), min(height * 2.0, 1.0));
              surface = mix(surface, vec3(0.9, 0.94, 0.95), smoothstep(0.65, 1.0, height));
            }
          }
          vec3 lights = texture2D(nightMap, vUv).rgb;
          vec3 shaded = surface * (0.018 + 0.982 * max(dot(normal, sunDirection), 0.0));
          shaded += lights * night * 1.5 * (1.0 - bathymetry);
          float fill = 0.5 + 0.5 * max(dot(normal, normalize(cameraPosition - vPosition)), 0.0);
          vec3 color = mix(surface * fill, shaded, lightingEnabled);
          float rim = pow(1.0 - max(dot(normal, normalize(cameraPosition - vPosition)), 0.0), 4.0);
          color += vec3(0.08, 0.31, 0.46) * rim * 0.45;
          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const geometry = new THREE.SphereGeometry(1, 128, 64);
    this.earth = new THREE.Mesh(geometry, this.earthMaterial);
    this.scene.add(this.earth);

    this.ocean = new THREE.Mesh(
      new THREE.SphereGeometry(1, 512, 256),
      new THREE.ShaderMaterial({
        uniforms: {
          dayMap: { value: placeholder },
          oceanMask: { value: placeholder },
          oceanUVOffset: { value: new THREE.Vector2() },
          sunDirection: this.earthMaterial.uniforms.sunDirection,
          lightingEnabled: this.earthMaterial.uniforms.lightingEnabled,
        },
        vertexShader,
        fragmentShader: `
        uniform sampler2D dayMap;
        uniform sampler2D oceanMask;
        uniform vec2 oceanUVOffset;
        uniform vec3 sunDirection;
        uniform float lightingEnabled;
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vPosition;
        void main() {
          if (texture2D(oceanMask, vUv + oceanUVOffset).r < 0.5) discard;
          vec3 normal = normalize(vNormal);
          vec3 color = texture2D(dayMap, vUv).rgb;
          float diffuse = mix(0.85, 0.018 + 0.982 * max(dot(normal, sunDirection), 0.0), lightingEnabled);
          gl_FragColor = vec4(color * diffuse, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      }),
    );
    this.ocean.visible = false;
    this.scene.add(this.ocean);

    this.clouds = new THREE.Mesh(
      new THREE.SphereGeometry(1.009, 96, 48),
      new THREE.MeshPhongMaterial({
        color: 0xe5f6ff,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      }),
    );
    this.clouds.visible = false;
    this.scene.add(this.clouds, this.sunlight, this.ambientLight);

    this.atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(1.055, 64, 48),
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader: `
        varying vec3 vNormal;
        varying vec3 vPosition;
        void main() {
          vec3 view = normalize(cameraPosition - vPosition);
          float rim = pow(1.0 - abs(dot(normalize(vNormal), view)), 4.5);
          gl_FragColor = vec4(0.12, 0.48, 0.85, rim * 0.4);
          #include <colorspace_fragment>
        }
      `,
        side: THREE.BackSide,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.scene.add(this.atmosphere);
    this.addStars();

    for (const city of cities) {
      const position = new THREE.Vector3(...toXYZ(city.lat, city.lon, 1.018));
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.006, 12, 8),
        new THREE.MeshBasicMaterial({ color: 0x87efdf }),
      );
      dot.position.copy(position);
      dot.userData.cityID = city.id;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.011, 0.013, 32),
        new THREE.MeshBasicMaterial({
          color: 0x87efdf,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.position.copy(position);
      ring.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        position.clone().normalize(),
      );
      this.scene.add(dot, ring);
      const label = document.createElement("button");
      label.type = "button";
      label.className = "city-label";
      label.dataset.city = city.id;
      label.innerHTML = "<span></span><strong></strong>";
      label.children[0].textContent = city.name;
      label.children[1].textContent = city.time.slice(0, 5);
      label.setAttribute(
        "aria-label",
        `Показать ${city.kind === "reference" ? "опорную точку" : "город"} ${city.name}`,
      );
      // Pointer taps are selected by the shared gesture handler below. Keep
      // native click for keyboard/accessibility activation only.
      label.addEventListener("click", event => {if(event.detail===0) onSelect(city.id);});
      this.labelLayer.append(label);
      this.markers.push({ city, position, dot, ring, label });
    }

    const pointers=new Map<number,{x:number;y:number;city?:string}>();
    let gesture=false;
    this.host.addEventListener("pointerdown",e=>{if(!pointers.size)gesture=false;const label=(e.target as Element).closest<HTMLElement>(".city-label");pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,city:label?.dataset.city});this.host.setPointerCapture(e.pointerId);if(pointers.size>1)gesture=true;});
    this.host.addEventListener("pointermove",e=>{const p=pointers.get(e.pointerId);if(p&&Math.hypot(e.clientX-p.x,e.clientY-p.y)>8)gesture=true;});
    this.host.addEventListener("pointercancel",e=>{pointers.delete(e.pointerId);gesture=true;});
    this.host.addEventListener("pointerup",e=>{
      const start=pointers.get(e.pointerId);pointers.delete(e.pointerId);
      if(!start||gesture||pointers.size)return;
      if(start.city){onSelect(start.city);return;}
      const r=this.renderer.domElement.getBoundingClientRect();
      const hits=this.markers.map(marker=>{const p=marker.position.clone().project(this.camera);return {marker,p,d:Math.hypot((p.x*.5+.5)*this.width-e.clientX+r.left,(-p.y*.5+.5)*this.height-e.clientY+r.top),front:marker.position.dot(this.camera.position.clone().sub(marker.position))>0};}).filter(h=>h.front&&h.p.z<1&&h.d<24).sort((a,b)=>a.d-b.d);
      if(hits[0])onSelect(hits[0].marker.city.id);
    });
    this.renderer.domElement.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.host.dispatchEvent(
        new CustomEvent("globe-error", {
          detail: "Графический контекст потерян. Перезапустите приложение.",
        }),
      );
    });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.select(this.selectedID, false);
    this.resize();
    this.animate();
  }

  async loadAssets(): Promise<void> {
    const loader = new THREE.TextureLoader();
    const [day, night, clouds, field] = await Promise.all([
      loader.loadAsync("/textures/earth-day-8k.png"),
      loader.loadAsync("/textures/earth-night-8k.jpg"),
      loader.loadAsync("/textures/earth-clouds-8k.jpg"),
      TERRAIN_ENABLED ? loadHeightField() : Promise.resolve(undefined),
    ]);
    for (const texture of [day, night, clouds]) {
      // Keep decoded 8K sources out of the phone GPU: three mipmapped layers
      // otherwise consume hundreds of MB and can trigger WebView context loss.
      if (matchMedia("(pointer: coarse)").matches && texture.image.width > 4096) {
        const canvas = document.createElement("canvas");
        canvas.width = 4096;
        canvas.height = Math.round(texture.image.height * 4096 / texture.image.width);
        canvas.getContext("2d")!.drawImage(texture.image, 0, 0, canvas.width, canvas.height);
        (texture.source as {data: CanvasImageSource}).data = canvas;
        texture.needsUpdate = true;
      }
      texture.colorSpace =
        texture === clouds ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(
        8,
        this.renderer.capabilities.getMaxAnisotropy(),
      );
    }
    this.earthMaterial.uniforms.dayMap.value.dispose();
    this.earthMaterial.uniforms.dayMap.value = day;
    this.earthMaterial.uniforms.nightMap.value = night;
    this.ocean.material.uniforms.dayMap.value = day;
    this.clouds.material.alphaMap = clouds;
    this.clouds.material.needsUpdate = true;
    this.clouds.visible = true;
    if (!field) return;
    this.heightField = field;
    const mask = new THREE.DataTexture(
      field.oceanMask(),
      field.width,
      field.height,
      THREE.RedFormat,
      THREE.UnsignedByteType,
    );
    mask.wrapS = THREE.RepeatWrapping;
    mask.magFilter = THREE.LinearFilter;
    mask.minFilter = THREE.LinearFilter;
    mask.needsUpdate = true;
    this.ocean.material.uniforms.oceanMask.value = mask;
    this.ocean.material.uniforms.oceanUVOffset.value.set(
      ...field.oceanUVOffset(),
    );
    this.clouds.material.alphaMap = clouds;
    this.clouds.material.needsUpdate = true;
    this.setTerrain(this.terrainSettings);
  }

  elevationAt(lat: number, lon: number): number | null {
    return this.heightField?.elevationAt(lat, lon) ?? null;
  }

  setTerrain(settings: TerrainSettings): void {
    const previous = this.terrainSettings;
    this.terrainSettings = { ...settings };
    if (!this.heightField) return;
    if (!this.terrainReady || settings.detail !== previous.detail) {
      const old = this.earth.geometry;
      this.earth.geometry = createReliefGeometry(
        this.heightField,
        settings.detail,
        settings.exaggeration,
      );
      old.dispose();
      this.terrainReady = true;
    } else if (settings.exaggeration !== previous.exaggeration) {
      applyReliefScale(this.earth.geometry, settings.exaggeration);
    }
    this.earthMaterial.uniforms.bathymetry.value = settings.bathymetry ? 1 : 0;
    this.ocean.visible = !settings.bathymetry;
    this.clouds.visible = !settings.bathymetry;
    this.clouds.scale.setScalar(
      reliefRadius(12000, settings.exaggeration) / 1.009,
    );
    this.atmosphere.scale.setScalar(
      Math.max(1.055, reliefRadius(12000, settings.exaggeration) + 0.025) /
        1.055,
    );
    for (const marker of this.markers) {
      const height = Math.max(
        0,
        this.heightField.elevationAt(marker.city.lat, marker.city.lon),
      );
      marker.position.set(
        ...toXYZ(
          marker.city.lat,
          marker.city.lon,
          reliefRadius(height, settings.exaggeration) + 0.008,
        ),
      );
      marker.dot.position.copy(marker.position);
      marker.ring.position.copy(marker.position);
    }
  }

  update(cities: CityTime[]): void {
    const byID = new Map(cities.map((city) => [city.id, city]));
    for (const marker of this.markers) {
      const city = byID.get(marker.city.id);
      if (city) {
        marker.city = city;
        marker.label.children[1].textContent = city.time.slice(0, 5);
      }
    }
  }

  setSunlight(enabled: boolean, date: Date): void {
    const sun = new THREE.Vector3(...sunPosition(date));
    this.earthMaterial.uniforms.sunDirection.value.copy(sun);
    this.earthMaterial.uniforms.lightingEnabled.value = enabled ? 1 : 0;
    this.sunlight.position.copy(sun).multiplyScalar(5);
    this.sunlight.intensity = enabled ? 2 : 0;
    this.ambientLight.intensity = enabled ? 0.08 : 1.2;
  }

  select(id: string, move = true): void {
    this.selectedID = id;
    for (const marker of this.markers) {
      const selected = marker.city.id === id;
      marker.label.classList.toggle("selected", selected);
      marker.label.setAttribute("aria-pressed", String(selected));
      marker.dot.material.color.set(selected ? 0xffcf8a : 0x87efdf);
      marker.ring.material.color.copy(marker.dot.material.color);
      marker.dot.scale.setScalar(selected ? 1.5 : 1);
      if (selected && move) this.focus(marker.city.lat, marker.city.lon);
    }
  }

  setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = enabled;
    this.onRotateChange(enabled);
  }

  setReactionSpeed(speed:number):void { this.reactionSpeed=speed;this.controls.zoomSpeed=Math.max(.3,speed); }

  setLabels(visible: boolean): void {
    this.labelsVisible = visible;
  }

  reset(): void {
    this.select(this.selectedID);
  }

  focusLocation(lat: number, lon: number): void {
    this.focus(lat, lon, 2.3);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.animationClock.getDelta();
    if (active) this.animate();
    else cancelAnimationFrame(this.frame);
  }

  dispose(): void {
    this.active = false;
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material)
          ? object.material
          : [object.material];
        for (const material of materials) material.dispose();
      }
    });
    this.earthMaterial.uniforms.dayMap.value.dispose();
    this.earthMaterial.uniforms.nightMap.value.dispose();
    this.clouds.material.alphaMap?.dispose();
    if (this.heightField)
      this.ocean.material.uniforms.oceanMask.value.dispose();
    this.renderer.dispose();
    this.labelLayer.remove();
    this.renderer.domElement.remove();
  }

  private focus(lat: number, lon: number, targetDistance = this.camera.position.length()): void {
    this.setAutoRotate(false);
    this.controls.enabled = false;
    const direction = this.camera.position.clone().normalize();
    this.focusAnimation = {
      start: performance.now(),
      direction,
      rotation: new THREE.Quaternion().setFromUnitVectors(
        direction,
        new THREE.Vector3(...toXYZ(lat, lon)),
      ),
      distance: this.camera.position.length(),
      targetDistance,
    };
  }

  private resize(): void {
    this.labelSizes = new WeakMap();
    this.width = this.host.clientWidth;
    this.height = this.host.clientHeight;
    if (!this.width || !this.height) return;
    this.camera.aspect = this.width / this.height;
    // Leave space for the title and selected clock without moving the Earth's origin.
    this.camera.setViewOffset(
      this.width,
      this.height,
      this.width > 650 ? -this.width * 0.07 : 0,
      -this.height * 0.025,
      this.width,
      this.height,
    );
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height);
  }

  private addStars(): void {
    let seed = 42;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const positions: number[] = [];
    for (let i = 0; i < 1100; i++) {
      const z = random() * 2 - 1;
      const theta = random() * Math.PI * 2;
      const radius = 30;
      positions.push(
        radius * Math.sqrt(1 - z * z) * Math.cos(theta),
        radius * z,
        radius * Math.sqrt(1 - z * z) * Math.sin(theta),
      );
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    this.scene.add(
      new THREE.Points(
        geometry,
        new THREE.PointsMaterial({
          color: 0x93afc3,
          size: 0.035,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
        }),
      ),
    );
  }

  private animate = (): void => {
    if (!this.active) return;
    this.frame = requestAnimationFrame(this.animate);
    const delta = Math.min(this.animationClock.getDelta(), 0.05);
    if (this.focusAnimation) {
      const animation = this.focusAnimation;
      const progress = this.reducedMotion
        ? 1
        : Math.min((performance.now() - animation.start) / 1100, 1);
      const eased = progress * progress * (3 - 2 * progress);
      const rotation = new THREE.Quaternion().slerp(animation.rotation, eased);
      this.camera.position
        .copy(animation.direction)
        .applyQuaternion(rotation)
        .multiplyScalar(
          THREE.MathUtils.lerp(
            animation.distance,
            animation.targetDistance,
            eased,
          ),
        );
      this.camera.lookAt(0, 0, 0);
      if (progress === 1) {
        this.focusAnimation = undefined;
        this.controls.enabled = true;
      }
    }
    this.controls.rotateSpeed = rotationSpeed(this.reactionSpeed, this.camera.position.length(), this.controls.maxDistance);
    this.controls.update(delta);
    if (!this.reducedMotion) this.clouds.rotation.y += delta * 0.003;
    this.renderer.render(this.scene, this.camera);
    this.positionLabels();
    const pulse = this.reducedMotion
      ? 1
      : 1 + Math.sin(performance.now() / 600) * 0.18;
    for (const marker of this.markers)
      marker.ring.scale.setScalar(
        marker.city.id === this.selectedID ? pulse * 1.4 : 1,
      );
  };

  private positionLabels(): void {
    type Rect={x:number;y:number;w:number;h:number};
    const occupied:Rect[]=[];
    const candidates=this.markers.map(marker=>{const p=marker.position.clone().project(this.camera);return {marker,p,d:p.x*p.x+p.y*p.y};}).sort((a,b)=>a.d-b.d);
    const host=this.host.getBoundingClientRect();
    const obstacles=[...document.querySelectorAll<HTMLElement>(".masthead,.selected-city,.tools,.intro")].filter(el=>el.getClientRects().length&&getComputedStyle(el).display!=="none").map(el=>{const r=el.getBoundingClientRect();return {x:r.left-host.left,y:r.top-host.top,w:r.width,h:r.height};});
    const overlaps=(a:Rect,b:Rect)=>a.x<b.x+b.w+4&&a.x+a.w+4>b.x&&a.y<b.y+b.h+4&&a.y+a.h+4>b.y;
    for(const {marker,p} of candidates){
      let size=this.labelSizes.get(marker.label);
      if(!size){marker.label.hidden=false;size={w:marker.label.offsetWidth,h:marker.label.offsetHeight};this.labelSizes.set(marker.label,size);}
      const {w,h}=size;
      const x=Math.max(0,Math.min(this.width-w,(p.x*.5+.5)*this.width+10)),y=Math.max(0,Math.min(this.height-h,(-p.y*.5+.5)*this.height-h/2));
      const rect={x,y,w,h};
      const visible=this.labelsVisible&&marker.position.dot(this.camera.position.clone().sub(marker.position))>0&&p.z<1&&Math.abs(p.x)<=1&&Math.abs(p.y)<=1&&![...occupied,...obstacles].some(other=>overlaps(rect,other));
      marker.label.hidden=!visible;
      if(visible){marker.label.style.transform=`translate(${x}px, ${y}px)`;occupied.push(rect);}
    }
  }
}
