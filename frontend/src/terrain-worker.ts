import {
  HeightField,
  loadHeightFieldBuffer,
  type TerrainSettings,
} from "./terrain";
import { createReliefGeometry } from "./terrain-mesh";

export interface TerrainRequest {
  id: number;
  settings: TerrainSettings;
  mobile: boolean;
  near: boolean;
}
export interface TerrainReply {
  id: number;
  settings: TerrainSettings;
  near: boolean;
  error?: string;
  field?: ArrayBuffer;
  mask?: Uint8Array;
  geometry?: {
    position: Float32Array;
    normal: Float32Array;
    uv: Float32Array;
    elevation: Float32Array;
    index: Uint32Array;
    radius: number;
  };
}

let initialization:
  | Promise<{ buffer: ArrayBuffer; field: HeightField }>
  | undefined;
let sentField = false;
self.onmessage = async (event: MessageEvent<TerrainRequest>) => {
  const request = event.data;
  try {
    initialization ??= loadHeightFieldBuffer().then((buffer) => ({
      buffer,
      field: new HeightField(buffer),
    }));
    const { field, buffer } = await initialization;
    const segments =
      request.mobile && !request.near
        ? request.settings.detail === "high"
          ? 512
          : 256
        : undefined;
    const mesh = createReliefGeometry(
      field,
      request.settings.detail,
      request.settings.exaggeration,
      request.mobile,
      segments,
    );
    const reply: TerrainReply = {
      id: request.id,
      settings: request.settings,
      near: request.near,
      geometry: {
        position: mesh.getAttribute("position").array as Float32Array,
        normal: mesh.getAttribute("normal").array as Float32Array,
        uv: mesh.getAttribute("uv").array as Float32Array,
        elevation: mesh.getAttribute("elevation").array as Float32Array,
        index: mesh.getIndex()!.array as Uint32Array,
        radius:
          mesh.boundingSphere!.radius + mesh.boundingSphere!.center.length(),
      },
    };
    const transfer: Transferable[] = Object.values(reply.geometry!)
      .filter((value) => ArrayBuffer.isView(value))
      .map((value) => (value as Float32Array).buffer as ArrayBuffer);
    if (!sentField) {
      reply.field = buffer.slice(0);
      reply.mask = field.oceanMask();
      transfer.push(reply.field, reply.mask.buffer as ArrayBuffer);
      sentField = true;
    }
    (
      self as unknown as {
        postMessage(value: unknown, transfer: Transferable[]): void;
      }
    ).postMessage(reply, transfer);
    mesh.dispose();
  } catch (error) {
    self.postMessage({
      id: request.id,
      settings: request.settings,
      near: request.near,
      error: String(error),
    });
  }
};
