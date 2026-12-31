import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GlobeControls } from "./globe-controls";
import type { CityTime } from "./backend";
import { sunPosition, toXYZ } from "./geo";
import { HeightField, reliefRadius, type TerrainSettings } from "./terrain";
import { EarthImagery, detailShader } from "./imagery";
import type { TerrainReply } from "./terrain-worker";
import { TERRAIN_ENABLED } from "./build";
import { rotationSpeed } from "./interaction";
import { DEFAULT_REACTION_SPEED } from "./preferences";
import { GlobeLabels } from "./globe-labels";
import { anchoredLabel, overlaps, type LabelRect } from "./label-layout";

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
  transform?: string;
}

export class Globe {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
  private readonly controls: OrbitControls;
  private readonly earthMaterial: THREE.ShaderMaterial;
  private readonly earth: THREE.Mesh<
    THREE.BufferGeometry,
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
  private imagery: EarthImagery;
  private terrainWorker?: Worker;
  private terrainBusy = false;
  private terrainRequest = 0;
  private renderedScale = 20;
  private nearTerrain = false;
  private disposed = false;
  private contextLost = false;
  private restoringContext = false;
  private lastMetricsAt = 0;
  private startedAt = performance.now();
  private readonly mobile = matchMedia("(pointer: coarse)").matches;
  private lastMotionAt = performance.now();
  private lastRasterChange = 0;
  private rasterCeiling = 2;
  private slowIdleFrames = 0;
  private readonly clouds: THREE.Mesh<
    THREE.SphereGeometry,
    THREE.MeshPhongMaterial
  >;
  private readonly sunlight = new THREE.DirectionalLight(0xffffff, 2);
  private readonly ambientLight = new THREE.AmbientLight(0xffffff, 1.2);
  private readonly labelLayer = document.createElement("div");
  private readonly markers: Marker[] = [];
  private readonly labelCandidates: {
    marker: Marker;
    index: number;
    p: THREE.Vector3;
    d: number;
  }[] = [];
  private readonly labelRenderer: GlobeLabels;
  private readonly obstacleObserver: ResizeObserver;
  private obstaclesDirty = true;
  private obstacles: LabelRect[] = [];
  private readonly obstacleElements = [
    ...document.querySelectorAll<HTMLElement>(
      ".masthead,.selected-city,.tools,.intro",
    ),
  ];
  private readonly observer: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();
  private readonly screen = new THREE.Vector3();
  private readonly towardCamera = new THREE.Vector3();
  private readonly animationClock = new THREE.Clock();
  private readonly reducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  private selectedID = "istanbul";
  private reactionSpeed = DEFAULT_REACTION_SPEED;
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
    this.renderer.setPixelRatio(
      Math.min(
        window.devicePixelRatio,
        matchMedia("(pointer: coarse)").matches ? 1.5 : 2,
      ),
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      this.host.dataset.shaderError = [
        gl.getProgramInfoLog(program),
        gl.getShaderInfoLog(vertex),
        gl.getShaderInfoLog(fragment),
      ].join("\n");
      this.host.dispatchEvent(
        new CustomEvent("globe-error", {
          detail: "Не удалось отобразить Землю на этом устройстве",
        }),
      );
    };
    this.renderer.setClearColor(0x050b13, 0);
    this.renderer.domElement.setAttribute(
      "aria-label",
      "Трёхмерная Земля. Перетащите для вращения, используйте колесо для приближения.",
    );
    this.renderer.domElement.setAttribute("role", "img");
    this.host.append(this.renderer.domElement);
    this.labelLayer.className = "globe-labels";
    this.host.append(this.labelLayer);
    this.camera.position.set(
      ...toXYZ(25, 25, matchMedia("(pointer: coarse)").matches ? 7.5 : 4.3),
    );
    // The shared surface receives touches starting on labels as well as canvas.
    this.controls = new GlobeControls(this.camera, this.host);
    // Run before OrbitControls' bubbling pointerdown: an interrupted flight
    // must re-enable input before this same touch is processed.
    this.host.addEventListener(
      "pointerdown",
      () => {
        if (this.focusAnimation) {
          this.focusAnimation = undefined;
          this.controls.enabled = true;
        }
      },
      { capture: true },
    );
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.65;
    this.controls.maxDistance = matchMedia("(pointer: coarse)").matches
      ? 10
      : 6;
    this.controls.minPolarAngle = 0.1;
    this.controls.maxPolarAngle = Math.PI - 0.1;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.rotateSpeed = DEFAULT_REACTION_SPEED;
    this.controls.addEventListener("start", () => {
      this.focusAnimation = undefined;
    });
    this.controls.addEventListener("change", () => {
      this.lastMotionAt = performance.now();
    });

    const placeholder = new THREE.DataTexture(
      new Uint8Array([30, 70, 95, 255]),
      1,
      1,
    );
    placeholder.needsUpdate = true;
    this.imagery = new EarthImagery(this.renderer);
    const nightPlaceholder = new THREE.DataTexture(
      new Uint8Array([0, 0, 0, 255]),
      1,
      1,
    );
    nightPlaceholder.needsUpdate = true;
    this.earthMaterial = new THREE.ShaderMaterial({
      uniforms: {
        ...this.imagery.uniforms,
        dayMap: { value: placeholder },
        nightMap: { value: nightPlaceholder },
        sunDirection: { value: new THREE.Vector3(...sunPosition(new Date())) },
        lightingEnabled: { value: 0 },
        bathymetry: { value: 0 },
      },
      vertexShader,
      fragmentShader: `
        ${detailShader}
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
          vec3 surface = detailedSurface(vUv, texture2D(dayMap, vUv).rgb);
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
          ...this.imagery.uniforms,
          dayMap: { value: placeholder },
          oceanMask: { value: placeholder },
          oceanUVOffset: { value: new THREE.Vector2() },
          sunDirection: this.earthMaterial.uniforms.sunDirection,
          lightingEnabled: this.earthMaterial.uniforms.lightingEnabled,
        },
        vertexShader,
        fragmentShader: `
        ${detailShader}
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
          vec3 color = detailedSurface(vUv, texture2D(dayMap, vUv).rgb);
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
      label.addEventListener("click", (event) => {
        if (event.detail === 0) onSelect(city.id);
      });
      this.labelLayer.append(label);
      this.markers.push({ city, position, dot, ring, label });
    }
    this.labelRenderer = new GlobeLabels(
      this.markers.map((marker) => marker.label),
    );
    this.markers.forEach((marker, index) =>
      this.labelCandidates.push({
        marker,
        index,
        p: new THREE.Vector3(),
        d: 0,
      }),
    );
    this.scene.add(this.labelRenderer.mesh);
    this.host.dataset.labelRenderer = "webgl";
    this.obstacleObserver = new ResizeObserver(
      () => (this.obstaclesDirty = true),
    );
    for (const element of this.obstacleElements)
      this.obstacleObserver.observe(element);
    void document.fonts.ready.then(() => {
      if (!this.disposed) this.labelRenderer.invalidate(true);
    });

    const pointers = new Map<number, { x: number; y: number; city?: string }>();
    let gesture = false;
    let multiTouch = false;
    this.host.addEventListener("pointerdown", (e) => {
      if (!pointers.size) {
        gesture = false;
        multiTouch = false;
      }
      const label = (e.target as Element).closest<HTMLElement>(".city-label");
      pointers.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        city: label?.dataset.city,
      });
      this.host.setPointerCapture(e.pointerId);
      if (pointers.size > 1) {
        gesture = true;
        multiTouch = true;
      }
    });
    this.host.addEventListener("pointermove", (e) => {
      const p = pointers.get(e.pointerId);
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) {
        gesture = true;
        if (
          !multiTouch &&
          pointers.size === 1 &&
          (e.pointerType === "touch" || e.buttons === 1) &&
          this.controls.autoRotate
        )
          this.setAutoRotate(false);
      }
    });
    this.host.addEventListener("pointercancel", (e) => {
      pointers.delete(e.pointerId);
      gesture = true;
    });
    this.host.addEventListener("pointerup", (e) => {
      const start = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (!start || gesture || pointers.size) return;
      if (start.city) {
        onSelect(start.city);
        return;
      }
      const r = this.renderer.domElement.getBoundingClientRect();
      const hits = this.markers
        .map((marker) => {
          const p = marker.position.clone().project(this.camera);
          return {
            marker,
            p,
            d: Math.hypot(
              (p.x * 0.5 + 0.5) * this.width - e.clientX + r.left,
              (-p.y * 0.5 + 0.5) * this.height - e.clientY + r.top,
            ),
            front:
              marker.position.dot(
                this.camera.position.clone().sub(marker.position),
              ) > 0,
          };
        })
        .filter((h) => h.front && h.p.z < 1 && h.d < 24)
        .sort((a, b) => a.d - b.d);
      if (hits[0]) onSelect(hits[0].marker.city.id);
    });
    this.renderer.domElement.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.contextLost = true;
      this.restoringContext = false;
      this.host.dataset.contextState = "lost";
      this.imagery.setActive(false);
      this.host.dispatchEvent(
        new CustomEvent("globe-context-lost", {
          detail: "Восстанавливаем изображение Земли…",
        }),
      );
    });
    this.renderer.domElement.addEventListener("webglcontextrestored", () => {
      this.contextLost = false;
      this.restoringContext = true;
      this.host.dataset.contextState = "restoring";
      this.animationClock.getDelta();
      this.imagery.setActive(this.active);
    });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.select(this.selectedID, false);
    this.resize();
    this.animate();
  }

  async loadAssets(): Promise<void> {
    const preview = await new THREE.TextureLoader().loadAsync(
      "/imagery/preview.jpg",
    );
    preview.colorSpace = THREE.SRGBColorSpace;
    preview.wrapS = THREE.RepeatWrapping;
    if (this.disposed) {
      preview.dispose();
      return;
    }
    this.earthMaterial.uniforms.dayMap.value.dispose();
    this.earthMaterial.uniforms.dayMap.value = preview;
    this.ocean.material.uniforms.dayMap.value = preview;
    performance.mark("earth-preview-ready");
    this.host.dataset.previewMs = String(
      Math.round(performance.now() - this.startedAt),
    );
    void this.loadBackground().catch(() => {
      if (!this.disposed)
        this.host.dispatchEvent(
          new CustomEvent("globe-warning", {
            detail: "Уточнение изображения пока недоступно",
          }),
        );
    });
  }

  private async loadBackground(): Promise<void> {
    const warn = (message: string) => {
      if (!this.disposed)
        this.host.dispatchEvent(
          new CustomEvent("globe-warning", { detail: message }),
        );
    };
    void this.imagery
      .prepare()
      .catch(() => warn("Подробные изображения пока недоступны"));
    void this.imagery.loader
      .loadAsync("/imagery/base.ktx2")
      .then((texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.wrapS = THREE.RepeatWrapping;
        texture.anisotropy = Math.min(
          8,
          this.renderer.capabilities.getMaxAnisotropy(),
        );
        if (!this.contextLost) this.renderer.initTexture(texture);
        this.earthMaterial.uniforms.dayMap.value.dispose();
        this.earthMaterial.uniforms.dayMap.value = texture;
        this.ocean.material.uniforms.dayMap.value = texture;
        performance.mark("earth-base-ready");
        this.host.dataset.baseReady = "true";
        this.host.dataset.gpuCompression = String(
          Number(texture.format) !== THREE.RGBAFormat &&
            Number(texture.format) !== THREE.RGBFormat,
        );
      })
      .catch(() => warn("Используется обзорное изображение Земли"));
    void this.imagery.loader
      .loadAsync("/imagery/night.ktx2")
      .then((texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.wrapS = THREE.RepeatWrapping;
        this.earthMaterial.uniforms.nightMap.value.dispose();
        this.earthMaterial.uniforms.nightMap.value = texture;
        this.host.dataset.nightReady = "true";
      })
      .catch(() => warn("Ночное изображение пока недоступно"));
    void this.imagery.loader
      .loadAsync("/imagery/clouds.ktx2")
      .then((texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.wrapS = THREE.RepeatWrapping;
        this.clouds.material.alphaMap = texture;
        this.clouds.material.needsUpdate = true;
        this.clouds.visible =
          !TERRAIN_ENABLED || !this.terrainSettings.bathymetry;
        this.host.dataset.cloudsReady = "true";
      })
      .catch(() => warn("Облака пока недоступны"));
    if (!TERRAIN_ENABLED) {
      this.host.dispatchEvent(new CustomEvent("terrain-ready"));
      return;
    }
    this.terrainWorker = new Worker(
      new URL("./terrain-worker.ts", import.meta.url),
      { type: "module" },
    );
    this.terrainWorker.onerror = () => {
      this.terrainBusy = false;
      warn("Рельеф пока недоступен");
    };
    this.terrainWorker.onmessage = (event: MessageEvent<TerrainReply>) => {
      if (this.disposed) return;
      this.terrainBusy = false;
      const result = event.data;
      if (result.error) {
        warn("Рельеф пока недоступен");
        return;
      }
      if (result.field) {
        this.heightField = new HeightField(result.field);
        const mask = new THREE.DataTexture(
          result.mask!,
          this.heightField.width,
          this.heightField.height,
          THREE.RedFormat,
          THREE.UnsignedByteType,
        );
        mask.wrapS = THREE.RepeatWrapping;
        mask.magFilter = THREE.LinearFilter;
        mask.minFilter = THREE.LinearFilter;
        mask.needsUpdate = true;
        this.ocean.material.uniforms.oceanMask.value = mask;
        this.ocean.material.uniforms.oceanUVOffset.value.set(
          ...this.heightField.oceanUVOffset(),
        );
      }
      if (
        result.settings.detail !== this.terrainSettings.detail ||
        result.settings.exaggeration !== this.terrainSettings.exaggeration ||
        result.near !== this.nearTerrain
      ) {
        this.requestTerrain();
        return;
      }
      const data = result.geometry!;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(data.position, 3),
      );
      geometry.setAttribute(
        "normal",
        new THREE.BufferAttribute(data.normal, 3),
      );
      geometry.setAttribute("uv", new THREE.BufferAttribute(data.uv, 2));
      geometry.setAttribute(
        "elevation",
        new THREE.BufferAttribute(data.elevation, 1),
      );
      geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
      geometry.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(),
        data.radius,
      );
      this.earth.geometry.dispose();
      this.earth.geometry = geometry;
      this.host.dataset.terrainVertices = String(data.position.length / 3);
      this.renderedScale = result.settings.exaggeration;
      const first = !this.terrainReady;
      this.terrainReady = true;
      this.applyTerrainAppearance();
      if (first) {
        performance.mark("earth-terrain-ready");
        this.host.dataset.terrainMs = String(
          Math.round(performance.now() - this.startedAt),
        );
        this.host.dispatchEvent(new CustomEvent("terrain-ready"));
      }
    };
    this.requestTerrain();
  }

  private requestTerrain(): void {
    if (!this.terrainWorker || this.terrainBusy) return;
    this.terrainBusy = true;
    this.terrainWorker.postMessage({
      id: ++this.terrainRequest,
      settings: { ...this.terrainSettings },
      mobile: matchMedia("(pointer: coarse)").matches,
      near: this.nearTerrain,
    });
  }

  elevationAt(lat: number, lon: number): number | null {
    return this.heightField?.elevationAt(lat, lon) ?? null;
  }

  setTerrain(settings: TerrainSettings): void {
    const previous = this.terrainSettings;
    this.terrainSettings = { ...settings };
    if (
      !this.terrainReady ||
      settings.detail !== previous.detail ||
      settings.exaggeration !== previous.exaggeration
    )
      this.requestTerrain();
    if (this.heightField) this.applyTerrainAppearance();
  }

  private applyTerrainAppearance(): void {
    const settings = {
      ...this.terrainSettings,
      exaggeration: this.renderedScale,
    };
    this.earthMaterial.uniforms.bathymetry.value = settings.bathymetry ? 1 : 0;
    this.ocean.visible = !settings.bathymetry;
    this.clouds.visible =
      !settings.bathymetry &&
      !!this.clouds.material.alphaMap &&
      this.clouds.material.opacity > 0.005;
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
        this.heightField!.elevationAt(marker.city.lat, marker.city.lon),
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
        const time = city.time.slice(0, 5);
        if (marker.label.children[1].textContent !== time) {
          marker.label.children[1].textContent = time;
          this.labelRenderer.invalidate();
        }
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
    this.labelRenderer?.invalidate();
  }

  setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = enabled;
    this.onRotateChange(enabled);
  }

  toggleAutoRotate(): void {
    this.setAutoRotate(!this.controls.autoRotate);
  }

  setReactionSpeed(speed: number): void {
    this.reactionSpeed = speed;
    this.controls.zoomSpeed = Math.max(0.3, speed);
  }

  setLabels(visible: boolean): void {
    this.labelsVisible = visible;
    if (!visible) for (const marker of this.markers) marker.label.hidden = true;
  }

  reset(): void {
    this.select(this.selectedID);
  }

  focusLocation(lat: number, lon: number): void {
    this.focus(lat, lon, 2.3);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.imagery.setActive(active && !this.contextLost);
    this.animationClock.getDelta();
    if (active) this.animate();
    else cancelAnimationFrame(this.frame);
  }

  dispose(): void {
    this.disposed = true;
    this.terrainWorker?.terminate();
    this.imagery.dispose();
    this.active = false;
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.obstacleObserver.disconnect();
    this.controls.dispose();
    this.scene.remove(this.labelRenderer.mesh);
    this.labelRenderer.dispose();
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

  private focus(
    lat: number,
    lon: number,
    targetDistance = this.camera.position.length(),
  ): void {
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
    this.labelRenderer.invalidate(true);
    this.obstaclesDirty = true;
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
    if (this.contextLost) return;
    const elapsed = this.animationClock.getDelta();
    const delta = Math.min(elapsed, 0.05);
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
    this.controls.rotateSpeed = rotationSpeed(
      this.reactionSpeed,
      this.camera.position.length(),
      this.controls.maxDistance,
    );
    this.controls.update(delta);
    this.clouds.material.opacity =
      0.78 *
      THREE.MathUtils.smoothstep(this.camera.position.length(), 1.65, 3.4);
    this.clouds.visible =
      !!this.clouds.material.alphaMap &&
      this.clouds.material.opacity > 0.005 &&
      (!TERRAIN_ENABLED || !this.terrainSettings.bathymetry);
    const near =
      this.mobile &&
      (this.nearTerrain
        ? this.camera.position.length() < 4
        : this.camera.position.length() < 3);
    if (near !== this.nearTerrain) {
      this.nearTerrain = near;
      this.requestTerrain();
    }
    if (!this.reducedMotion) this.clouds.rotation.y += delta * 0.003;
    const now = performance.now();
    if (this.mobile) {
      const idle = now - this.lastMotionAt > 500;
      this.slowIdleFrames =
        idle && elapsed > 0.04
          ? this.slowIdleFrames + 1
          : Math.max(0, this.slowIdleFrames - 1);
      if (this.slowIdleFrames > 45) {
        this.rasterCeiling = Math.max(1.5, this.rasterCeiling - 0.25);
        this.slowIdleFrames = 0;
      }
      const ratio = Math.min(
        window.devicePixelRatio,
        idle ? this.rasterCeiling : 1.5,
      );
      if (
        Math.abs(this.renderer.getPixelRatio() - ratio) > 0.01 &&
        now - this.lastRasterChange > 500
      ) {
        this.renderer.setPixelRatio(ratio);
        this.lastRasterChange = now;
      }
    }
    this.imagery.update(this.camera, this.height, now);
    if (now - this.lastMetricsAt > 500) {
      this.lastMetricsAt = now;
      this.host.dataset.tileCount = String(this.imagery.metrics.readyTiles);
      this.host.dataset.tileBytes = String(this.imagery.metrics.tileBytes);
      this.host.dataset.tileUploads = String(this.imagery.metrics.uploads);
      this.host.dataset.rasterRatio = String(this.renderer.getPixelRatio());
      this.host.dataset.cameraDistance = this.camera.position
        .length()
        .toFixed(4);
      this.host.dataset.labelAtlasBytes = String(this.labelRenderer.bytes);
    }
    // Freeze the frame's camera before projection. Both cards and globe are
    // submitted by this single render(), to the same canvas/framebuffer.
    this.camera.updateMatrixWorld();
    this.positionLabels();
    this.renderer.render(this.scene, this.camera);
    if (this.restoringContext) {
      this.restoringContext = false;
      this.host.dataset.contextState = "ready";
      this.host.dispatchEvent(new CustomEvent("globe-context-restored"));
    }
    const pulse = this.reducedMotion
      ? 1
      : 1 + Math.sin(performance.now() / 600) * 0.18;
    for (const marker of this.markers)
      marker.ring.scale.setScalar(
        marker.city.id === this.selectedID ? pulse * 1.4 : 1,
      );
  };

  private positionLabels(): void {
    const enabled = this.labelsVisible && this.width > 0 && this.height > 0;
    this.labelRenderer.begin(enabled);
    if (!enabled) return;
    const occupied: LabelRect[] = [];
    const candidates = this.labelCandidates;
    for (const candidate of candidates) {
      candidate.p.copy(candidate.marker.position).project(this.camera);
      candidate.d =
        candidate.p.x * candidate.p.x + candidate.p.y * candidate.p.y;
    }
    candidates.sort((a, b) => a.d - b.d || a.index - b.index);
    if (this.obstaclesDirty) {
      const host = this.host.getBoundingClientRect();
      this.obstacles = this.obstacleElements
        .filter(
          (el) =>
            el.getClientRects().length &&
            getComputedStyle(el).display !== "none",
        )
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            x: r.left - host.left,
            y: r.top - host.top,
            w: r.width,
            h: r.height,
          };
        });
      this.obstaclesDirty = false;
    }
    for (const { marker, index, p } of candidates) {
      const { w, h } = this.labelRenderer.size(index);
      const rect = anchoredLabel(p.x, p.y, this.width, this.height, w, h);
      const { x, y } = rect;
      const visible =
        this.labelsVisible &&
        marker.position.dot(this.camera.position) >
          marker.position.lengthSq() &&
        p.z < 1 &&
        Math.abs(p.x) <= 1 &&
        Math.abs(p.y) <= 1 &&
        !occupied.some((other) => overlaps(rect, other)) &&
        !this.obstacles.some((other) => overlaps(rect, other));
      if (marker.label.hidden === visible) marker.label.hidden = !visible;
      if (visible) {
        this.labelRenderer.place(index, rect, this.width, this.height);
        const transform = `translate3d(${x}px, ${y}px, 0px)`;
        if (marker.transform !== transform) {
          marker.label.style.transform = transform;
          marker.transform = transform;
        }
        occupied.push(rect);
      }
    }
    this.labelRenderer.end();
  }
}
