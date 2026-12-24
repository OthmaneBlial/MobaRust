import { t } from "./i18n.ts";

/** A part of the remote screen, and the size of the whole one. */
export type RemoteFramebuffer = { width: number; height: number; x: number; y: number; areaWidth: number; areaHeight: number; pixels: Uint8ClampedArray<ArrayBuffer> };

const HEADER = 18;

export function decodeRemoteFramebuffer(data: ArrayBuffer): RemoteFramebuffer {
  const view = new DataView(data);
  const invalid = () => new Error(t("The remote desktop sent an invalid framebuffer."));
  if (data.byteLength < HEADER || view.getUint32(0) !== 0x4d524642 || view.getUint16(4) !== 3) throw invalid();
  const [width, height, x, y, areaWidth, areaHeight] = [6, 8, 10, 12, 14, 16].map((offset) => view.getUint16(offset)) as [number, number, number, number, number, number];
  if (!areaWidth || !areaHeight || x + areaWidth > width || y + areaHeight > height || areaWidth * areaHeight * 4 !== data.byteLength - HEADER) throw invalid();
  // The pixels stay where they are; the header is no multiple of four, which these arrays do not need.
  return { width, height, x, y, areaWidth, areaHeight, pixels: new Uint8ClampedArray(data, HEADER) };
}

/** One fetch and one scheduled paint at a time; stale reconnect replies cannot paint. */
export class RemoteFramebufferQueue {
  private generation: number | null = null;
  private pending = false;
  private fetching = false;
  private animation: number | null = null;
  private epoch = 0;
  private disposed = false;
  private readonly fetch: (generation: number) => Promise<ArrayBuffer>;
  private readonly render: (frame: RemoteFramebuffer) => void;
  private readonly fail: (error: unknown) => void;

  constructor(
    fetch: (generation: number) => Promise<ArrayBuffer>,
    render: (frame: RemoteFramebuffer) => void,
    fail: (error: unknown) => void,
  ) { this.fetch = fetch; this.render = render; this.fail = fail; }

  request(generation: number) {
    if (this.disposed) return;
    if (!Number.isSafeInteger(generation) || generation < 0) {
      this.fail(new Error(t("The remote desktop sent an invalid framebuffer generation.")));
      return;
    }
    this.generation = generation;
    this.refresh();
  }

  refresh() {
    if (this.disposed || this.generation === null) return;
    this.pending = true;
    if (this.fetching || this.animation !== null) return;
    this.animation = requestAnimationFrame(() => { this.animation = null; void this.flush(); });
  }

  reset() {
    this.epoch += 1;
    this.generation = null;
    this.pending = false;
    if (this.animation !== null) cancelAnimationFrame(this.animation);
    this.animation = null;
  }

  dispose() { this.disposed = true; this.reset(); }

  private async flush() {
    if (this.disposed || !this.pending || this.generation === null) return;
    const epoch = this.epoch;
    const generation = this.generation;
    this.pending = false;
    this.fetching = true;
    try {
      const data = await this.fetch(generation);
      if (!this.disposed && epoch === this.epoch && generation === this.generation && data.byteLength) this.render(decodeRemoteFramebuffer(data));
    } catch (error) {
      if (!this.disposed && epoch === this.epoch && generation === this.generation) this.fail(error);
    } finally {
      this.fetching = false;
      if (this.pending) this.refresh();
    }
  }
}
