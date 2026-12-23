import { describe, expect, it } from "vitest";
import {
  decodeProtectedCoreManifest,
  parseSafetensorsHeader,
} from "../src/lib/flare-manifest.js";

function encodeVarint(val: number | bigint): number[] {
  let n = BigInt(val);
  const out: number[] = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return out;
}

function fieldVarint(field: number, val: number | bigint): number[] {
  return [...encodeVarint((field << 3) | 0), ...encodeVarint(val)];
}

function fieldBytes(field: number, bytes: Uint8Array | number[]): number[] {
  const arr = bytes instanceof Uint8Array ? Array.from(bytes) : bytes;
  return [...encodeVarint((field << 3) | 2), ...encodeVarint(arr.length), ...arr];
}

function fieldString(field: number, str: string): number[] {
  return fieldBytes(field, new TextEncoder().encode(str));
}

describe("flare-manifest parser", () => {
  it("parses a valid Safetensors header and locates flare.manifest byte range", () => {
    const headerJson = JSON.stringify({
      "flare.manifest": { dtype: "U8", shape: [128], data_offsets: [0, 128] },
      "frontend.tokenizer": { dtype: "U8", shape: [1024], data_offsets: [128, 1152] },
    });
    const headerBytes = new TextEncoder().encode(headerJson);
    const buf = new Uint8Array(8 + headerBytes.length);
    new DataView(buf.buffer).setBigUint64(0, BigInt(headerBytes.length), true);
    buf.set(headerBytes, 8);

    const parsed = parseSafetensorsHeader(buf);
    expect(parsed).not.toBeNull();
    expect(parsed?.headerBytes).toBe(headerBytes.length);
    expect(parsed?.dataBaseOffset).toBe(8 + headerBytes.length);
    expect(parsed?.tensors["flare.manifest"]?.data_offsets).toEqual([0, 128]);
  });

  it("rejects malformed or oversized Safetensors headers cleanly", () => {
    expect(parseSafetensorsHeader(new Uint8Array(4))).toBeNull();

    // Header claiming 99 MiB length
    const huge = new Uint8Array(16);
    new DataView(huge.buffer).setBigUint64(0, BigInt(99 * 1024 * 1024), true);
    expect(parseSafetensorsHeader(huge)).toBeNull();
  });

  it("decodes ProtectedCore protobuf manifest (VRAM/GPU, device pool, deployments, capabilities)", () => {
    // ModelContract: vision(4) = nonempty, frontend(7): tools(1) = {kind:1}, reasoning(2) = {kind:1}
    const frontendMsg = [...fieldBytes(1, fieldVarint(1, 1)), ...fieldBytes(2, fieldVarint(1, 1))];
    const modelContract = [...fieldBytes(4, [0x08, 0x01]), ...fieldBytes(7, frontendMsg)];

    // ServingContract: model_contract(3), max_sequence_tokens(4)=131072, speculative_widths(11)=[3], max_active(16)=16
    const contractMsg = [
      ...fieldBytes(3, modelContract),
      ...fieldVarint(4, 131072),
      ...fieldBytes(11, encodeVarint(3)),
      ...fieldVarint(16, 16),
    ];

    // PreparationManifest (10): recipe(2)="deepseek41", checkpoint_repository(4)="deepseek-ai/DeepSeek-V4.1-Flash"
    const prepMsg = [
      ...fieldString(2, "deepseek41"),
      ...fieldString(4, "deepseek-ai/DeepSeek-V4.1-Flash"),
    ];

    // DeploymentBody: id(1)="gb202-tp2", arch(2)=[12, 0], tp(3)=2, contract(4), preparation(10)
    const archPacked = [...encodeVarint(12), ...encodeVarint(0)];
    const depBody = [
      ...fieldString(1, "gb202-tp2"),
      ...fieldBytes(2, archPacked),
      ...fieldVarint(3, 2),
      ...fieldBytes(4, contractMsg),
      ...fieldBytes(10, prepMsg),
    ];
    const signedDep = [...fieldVarint(1, 0), ...fieldBytes(2, depBody)];

    // RankBody: allocations(5):
    //   1) 20 GiB DEVICE fixed (memory=0 omitted, no sizing)
    //   2) 4 GiB MAPPED_HOST fixed (memory=1, no sizing)
    //   3) dynamic DEVICE_POOL (sizing.capacity = 2)
    const GiB = 1024 ** 3;
    const allocVram = [...fieldVarint(2, 20 * GiB)];
    const allocHost = [...fieldVarint(2, 4 * GiB), ...fieldVarint(5, 1)];
    const allocPool = [...fieldVarint(2, 1 * GiB), ...fieldBytes(6, fieldVarint(1, 2))];
    const rankBody = [
      ...fieldBytes(5, allocVram),
      ...fieldBytes(5, allocHost),
      ...fieldBytes(5, allocPool),
    ];
    const signedRank = [
      ...fieldVarint(1, 0),
      ...fieldVarint(2, 0),
      ...fieldBytes(3, rankBody),
    ];

    // ProtectedCore: version(1)=1, deployments(6), ranks(7)
    const protectedCore = new Uint8Array([
      ...fieldVarint(1, 1),
      ...fieldBytes(6, signedDep),
      ...fieldBytes(7, signedRank),
    ]);

    const decoded = decodeProtectedCoreManifest(protectedCore);
    expect(decoded).not.toBeNull();
    const s = decoded!.summary;
    expect(s.recipe).toBe("deepseek41");
    expect(s.checkpointRepository).toBe("deepseek-ai/DeepSeek-V4.1-Flash");
    expect(s.maxSequenceTokens).toBe(131072);
    expect(s.maxActive).toBe(16);
    expect(s.vision).toBe(true);
    expect(s.speculative).toBe(true);
    expect(s.tools).toBe(true);
    expect(s.reasoning).toBe(true);
    expect(s.hasDevicePool).toBe(true);
    expect(s.staticVramBytes).toBe(20 * GiB);
    expect(s.staticHostBytes).toBe(4 * GiB);
    expect(s.deployments).toEqual([
      {
        id: "gb202-tp2",
        tp: 2,
        architecture: "SM120",
        staticVramBytes: 20 * GiB,
        staticHostBytes: 4 * GiB,
        hasDevicePool: true,
        maxSequenceTokens: 131072,
        maxActive: 16,
      },
    ]);
  });

  it("ignores corrupt/truncated protobuf bytes without throwing", () => {
    expect(decodeProtectedCoreManifest(new Uint8Array([]))).toBeNull();
    expect(decodeProtectedCoreManifest(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff]))).toBeNull();
  });
});
