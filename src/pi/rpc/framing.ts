import { StringDecoder } from "node:string_decoder";
import { FrameTooLargeError } from "../../logging";

export const maxRpcJsonLineBytes = 64 * 1024 * 1024;

/** Local error identity distinguishes framing failures from untrusted runtime error records. */
export class RpcFrameTooLargeError extends FrameTooLargeError {
  public constructor() {
    super(`OMP RPC emitted a JSON line larger than ${maxRpcJsonLineBytes / (1024 * 1024)} MiB.`);
    this.name = "RpcFrameTooLargeError";
  }
}

export class StrictJsonLineDecoder {
  private readonly decoder = new StringDecoder("utf8");
  private buffer = "";
  private bufferedBytes = 0;
  private newlineIndex = -1;
  private failed = false;

  public constructor(private readonly onLine: (line: string) => void) {}

  public push(chunk: Buffer): void {
    if (this.failed) return;
    const decoded = this.decoder.write(chunk);
    // The retained prefix has already been scanned. Do not flatten and rescan it for every chunk.
    if (this.newlineIndex < 0) {
      const newline = decoded.indexOf("\n");
      if (newline >= 0) this.newlineIndex = this.buffer.length + newline;
    }
    this.buffer += decoded;
    this.bufferedBytes += Buffer.byteLength(decoded, "utf8");
    this.drain();
    this.assertLineSize(this.bufferedBytes);
  }

  public end(): void {
    if (this.failed) return;
    this.buffer += this.decoder.end();
    this.bufferedBytes = Buffer.byteLength(this.buffer, "utf8");
    if (this.buffer.length > 0) {
      this.assertLineSize(this.bufferedBytes);
      this.onLine(stripCarriageReturn(this.buffer));
      this.buffer = "";
      this.bufferedBytes = 0;
      this.newlineIndex = -1;
    }
  }

  private assertLineSize(bytes: number): void {
    if (bytes <= maxRpcJsonLineBytes) return;
    this.failed = true;
    this.buffer = "";
    this.bufferedBytes = 0;
    this.newlineIndex = -1;
    throw new RpcFrameTooLargeError();
  }

  private drain(): void {
    while (this.newlineIndex >= 0) {
      const line = this.buffer.slice(0, this.newlineIndex);
      const lineBytes = Buffer.byteLength(line, "utf8");
      this.assertLineSize(lineBytes);
      this.buffer = this.buffer.slice(this.newlineIndex + 1);
      this.bufferedBytes -= lineBytes + 1;
      this.newlineIndex = this.buffer.indexOf("\n");
      this.onLine(stripCarriageReturn(line));
    }
  }
}

function stripCarriageReturn(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

const rpcChunkPayloadBytes = 256 * 1024;
const rpcChunkIntactFrameBytes = 1024 * 1024;

interface PendingRpcChunks {
  readonly chunkId: string;
  readonly count: number;
  readonly byteLength: number;
  nextIndex: number;
  readonly chunks: Buffer[];
  receivedBytes: number;
}

/**
 * Reassembles OMP protocol v2 `rpc_chunk` frames into a complete UTF-8 logical JSON string.
 * Bounds mirror OMP's wire decoder: 256 KiB base64 slices, sequential index, and `maxRpcJsonLineBytes` ceiling.
 */
export class RpcChunkAssembler {
  private pending: PendingRpcChunks | undefined;

  public get active(): boolean {
    return this.pending !== undefined;
  }

  public reset(): void {
    this.pending = undefined;
  }

  /** Feed one parsed `rpc_chunk` record; returns the complete logical JSON text on the final chunk. */
  public push(frame: Record<string, unknown>): string | undefined {
    const { chunkId, index, count, byteLength } = frame;
    const maxCount = Math.ceil(maxRpcJsonLineBytes / rpcChunkPayloadBytes);
    if (
      typeof chunkId !== "string" ||
      chunkId.length === 0 ||
      chunkId.length > 128 ||
      typeof index !== "number" ||
      !Number.isSafeInteger(index) ||
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      typeof byteLength !== "number" ||
      !Number.isSafeInteger(byteLength) ||
      index < 0 ||
      count < 2 ||
      count > maxCount ||
      index >= count ||
      byteLength < rpcChunkIntactFrameBytes ||
      byteLength > maxRpcJsonLineBytes
    ) {
      throw new Error("Invalid OMP RPC chunk metadata.");
    }
    const bytes = decodeChunkData(frame.data);
    if (bytes.byteLength > rpcChunkPayloadBytes) throw new Error("OMP RPC chunk payload exceeds the transport limit.");

    if (!this.pending) {
      if (index !== 0) throw new Error("OMP RPC chunk sequence must start at index 0.");
      this.pending = { chunkId, count, byteLength, nextIndex: 0, chunks: [], receivedBytes: 0 };
    }
    const pending = this.pending;
    if (
      pending.chunkId !== chunkId ||
      pending.count !== count ||
      pending.byteLength !== byteLength ||
      pending.nextIndex !== index
    ) {
      throw new Error("OMP RPC chunk sequence mismatch.");
    }
    pending.chunks.push(bytes);
    pending.receivedBytes += bytes.byteLength;
    pending.nextIndex += 1;
    if (pending.receivedBytes > pending.byteLength) throw new Error("OMP RPC chunk sequence exceeds declared length.");
    if (pending.nextIndex < pending.count) return undefined;

    this.pending = undefined;
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(pending.chunks, pending.byteLength));
  }
}

function decodeChunkData(data: unknown): Buffer {
  if (
    typeof data !== "string" ||
    data.length === 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)
  ) {
    throw new Error("Invalid OMP RPC chunk data.");
  }
  return Buffer.from(data, "base64");
}
