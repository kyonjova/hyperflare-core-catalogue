import zlib from "node:zlib";
import type { FetchLike } from "./hub.js";
import type { HubRefDeployment, HubRefMetadata } from "./types.js";

export const MAX_SAFETENSORS_HEADER_BYTES = 1024 * 1024; // 1 MiB
export const MAX_MANIFEST_BYTES = 24 * 1024 * 1024; // 24 MiB (multi-deployment TP4+ manifests can be ~12-16 MiB)
export const MAX_EXTERNAL_BODY_BYTES = 4 * 1024 * 1024; // 4 MiB compressed
export const MAX_DECOMPRESSED_BODY_BYTES = 24 * 1024 * 1024; // 24 MiB
const MIN_SIGNIFICANT_HOST_BYTES = 64 * 1024 * 1024; // Ignore small mapped-host control/mailbox rings (< 64 MiB)
const INITIAL_RANGE_BYTES = 64 * 1024; // 64 KiB
const MAX_EXTERNAL_BODIES_TO_FETCH = 8;
const MAX_TREE_RESPONSE_BYTES = 4 * 1024 * 1024;
const USER_AGENT = "hyperflare-core-catalogue/10.0";

export interface SafetensorsTensorEntry {
  dtype: string;
  shape: number[];
  data_offsets: [number, number];
}

export interface ParsedSafetensorsHeader {
  headerBytes: number;
  dataBaseOffset: number;
  tensors: Record<string, SafetensorsTensorEntry>;
}

export function parseSafetensorsHeader(buf: Uint8Array): ParsedSafetensorsHeader | null {
  if (buf.byteLength < 8) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const lo = view.getUint32(0, true);
  const hi = view.getUint32(4, true);
  if (hi !== 0 || lo === 0 || lo > MAX_SAFETENSORS_HEADER_BYTES) return null;
  const headerLen = lo;
  if (buf.byteLength < 8 + headerLen) return null;

  const headerText = new TextDecoder("utf-8", { fatal: false }).decode(
    buf.subarray(8, 8 + headerLen),
  );
  let raw: unknown;
  try {
    raw = JSON.parse(headerText);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const tensors = Object.create(null) as Record<string, SafetensorsTensorEntry>;
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (name === "__metadata__") continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const rec = value as Record<string, unknown>;
    if (typeof rec.dtype !== "string" || !Array.isArray(rec.data_offsets)) continue;
    if (rec.data_offsets.length !== 2) continue;
    const start = rec.data_offsets[0];
    const end = rec.data_offsets[1];
    if (
      typeof start !== "number" ||
      typeof end !== "number" ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start
    ) {
      continue;
    }
    const shape = Array.isArray(rec.shape)
      ? rec.shape.filter((n): n is number => typeof n === "number" && Number.isSafeInteger(n))
      : [];
    tensors[name] = {
      dtype: rec.dtype,
      shape,
      data_offsets: [start, end],
    };
  }

  return {
    headerBytes: headerLen,
    dataBaseOffset: 8 + headerLen,
    tensors,
  };
}

// ---------------------------------------------------------------------------
// Minimal, bounds-checked Protobuf wire reader (zero dependencies)
// ---------------------------------------------------------------------------

interface WireField {
  fieldNumber: number;
  wireType: number;
  varint?: bigint;
  bytes?: Uint8Array;
}

function readVarint(buf: Uint8Array, pos: number): { value: bigint; next: number } | null {
  let result = 0n;
  let shift = 0n;
  let i = pos;
  while (i < buf.byteLength && shift <= 63n) {
    const byte = buf[i++]!;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, next: i };
    }
    shift += 7n;
  }
  return null;
}

function iterateProtoFields(buf: Uint8Array, onField: (field: WireField) => void): boolean {
  let pos = 0;
  let count = 0;
  const maxFields = 2_000_000;
  while (pos < buf.byteLength) {
    if (++count > maxFields) return false;
    const tagRes = readVarint(buf, pos);
    if (!tagRes) return false;
    pos = tagRes.next;
    const tag = tagRes.value;
    const wireType = Number(tag & 0x7n);
    const fieldNumber = Number(tag >> 3n);
    if (!Number.isSafeInteger(fieldNumber) || fieldNumber <= 0) return false;

    if (wireType === 0) {
      const valRes = readVarint(buf, pos);
      if (!valRes) return false;
      pos = valRes.next;
      onField({ fieldNumber, wireType, varint: valRes.value });
    } else if (wireType === 1) {
      if (pos + 8 > buf.byteLength) return false;
      onField({ fieldNumber, wireType, bytes: buf.subarray(pos, pos + 8) });
      pos += 8;
    } else if (wireType === 2) {
      const lenRes = readVarint(buf, pos);
      if (!lenRes) return false;
      const len = Number(lenRes.value);
      if (!Number.isSafeInteger(len) || len < 0 || lenRes.next + len > buf.byteLength) {
        return false;
      }
      pos = lenRes.next;
      onField({ fieldNumber, wireType, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wireType === 5) {
      if (pos + 4 > buf.byteLength) return false;
      onField({ fieldNumber, wireType, bytes: buf.subarray(pos, pos + 4) });
      pos += 4;
    } else {
      return false;
    }
  }
  return true;
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function bytesToString(bytes: Uint8Array | undefined): string {
  return bytes ? utf8Decoder.decode(bytes) : "";
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function readPackedVarints(bytes: Uint8Array): number[] {
  const out: number[] = [];
  let pos = 0;
  while (pos < bytes.byteLength) {
    const res = readVarint(bytes, pos);
    if (!res) break;
    pos = res.next;
    out.push(Number(res.value));
  }
  return out;
}

function formatSmArchitecture(arch: readonly number[]): string | undefined {
  if (arch.length >= 2 && arch[0]! > 0 && arch[1]! >= 0) {
    return `SM${arch[0]}${arch[1]}`;
  }
  return undefined;
}

function safeBigIntToNumber(v: bigint | undefined): number | undefined {
  if (v === undefined || v < 0n) return undefined;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : undefined;
}

// ---------------------------------------------------------------------------
// Proto decoders aligned with NVIDIA/hyperflare-inference:
//   - helios/proto/core.proto (ProtectedCore, CoreBody, DeploymentBody, RankBody)
//   - helios/proto/runtime_core.proto (ServingContract, ModelContract, Allocation, etc.)
// ---------------------------------------------------------------------------

interface DecodedContract {
  maxSequenceTokens?: number;
  maxActive?: number;
  vision?: boolean;
  speculative?: boolean;
  tools?: boolean;
  reasoning?: boolean;
}

function decodeFrontendContract(bytes: Uint8Array): { tools?: boolean; reasoning?: boolean } {
  let tools = false;
  let reasoning = false;
  iterateProtoFields(bytes, (f) => {
    if (f.fieldNumber === 1 && f.wireType === 2 && f.bytes) {
      // ToolParser: kind = 1 (nonzero enum)
      iterateProtoFields(f.bytes, (tf) => {
        if (tf.fieldNumber === 1 && tf.wireType === 0 && (tf.varint ?? 0n) !== 0n) {
          tools = true;
        }
      });
    } else if (f.fieldNumber === 2 && f.wireType === 2 && f.bytes) {
      // ReasoningParser: kind = 1 (nonzero enum)
      iterateProtoFields(f.bytes, (rf) => {
        if (rf.fieldNumber === 1 && rf.wireType === 0 && (rf.varint ?? 0n) !== 0n) {
          reasoning = true;
        }
      });
    }
  });
  return {
    ...(tools ? { tools: true } : {}),
    ...(reasoning ? { reasoning: true } : {}),
  };
}

function decodeModelContract(bytes: Uint8Array): {
  vision?: boolean;
  tools?: boolean;
  reasoning?: boolean;
} {
  let vision = false;
  let tools = false;
  let reasoning = false;
  iterateProtoFields(bytes, (f) => {
    if (f.fieldNumber === 4 && f.wireType === 2 && f.bytes) {
      // VisionCapacity present
      vision = true;
    } else if (f.fieldNumber === 7 && f.wireType === 2 && f.bytes) {
      const fe = decodeFrontendContract(f.bytes);
      if (fe.tools) tools = true;
      if (fe.reasoning) reasoning = true;
    }
  });
  return {
    ...(vision ? { vision: true } : {}),
    ...(tools ? { tools: true } : {}),
    ...(reasoning ? { reasoning: true } : {}),
  };
}

function decodeServingContract(bytes: Uint8Array): DecodedContract {
  const out: DecodedContract = {};
  iterateProtoFields(bytes, (f) => {
    if (f.fieldNumber === 3 && f.wireType === 2 && f.bytes) {
      const mc = decodeModelContract(f.bytes);
      if (mc.vision) out.vision = true;
      if (mc.tools) out.tools = true;
      if (mc.reasoning) out.reasoning = true;
    } else if (f.fieldNumber === 4 && f.wireType === 0) {
      const v = safeBigIntToNumber(f.varint);
      if (v && v > 0) out.maxSequenceTokens = v;
    } else if (f.fieldNumber === 11) {
      // repeated uint64 speculative_widths (packed or unpacked)
      if (f.wireType === 0 && (f.varint ?? 0n) > 0n) {
        out.speculative = true;
      } else if (f.wireType === 2 && f.bytes) {
        if (readPackedVarints(f.bytes).some((w) => w > 0)) {
          out.speculative = true;
        }
      }
    } else if (f.fieldNumber === 12 && f.wireType === 0 && (f.varint ?? 0n) > 0n) {
      out.speculative = true;
    } else if (f.fieldNumber === 16 && f.wireType === 0) {
      const v = safeBigIntToNumber(f.varint);
      if (v && v > 0) out.maxActive = v;
    }
  });
  return out;
}

function decodePreparationOrRebuild(bytes: Uint8Array): {
  recipe?: string;
  checkpointRepository?: string;
  roce?: boolean;
  speculative?: boolean;
} {
  let recipe: string | undefined;
  let checkpointRepository: string | undefined;
  let roce = false;
  let speculative = false;
  iterateProtoFields(bytes, (f) => {
    if (f.fieldNumber === 2 && f.wireType === 2 && f.bytes) {
      const s = bytesToString(f.bytes).trim();
      if (s) recipe = s;
    } else if (f.fieldNumber === 4 && f.wireType === 2 && f.bytes) {
      const s = bytesToString(f.bytes).trim();
      if (s) checkpointRepository = s;
    } else if ((f.fieldNumber === 15 || f.fieldNumber === 22) && f.wireType === 0 && (f.varint ?? 0n) !== 0n) {
      roce = true;
    } else if (f.fieldNumber === 18 && f.wireType === 2 && f.bytes) {
      // RebuildSpeculation: draft_tokens = 1
      iterateProtoFields(f.bytes, (sf) => {
        if (sf.fieldNumber === 1 && sf.wireType === 0 && (sf.varint ?? 0n) > 0n) {
          speculative = true;
        }
      });
    }
  });
  return {
    ...(recipe ? { recipe } : {}),
    ...(checkpointRepository ? { checkpointRepository } : {}),
    ...(roce ? { roce: true } : {}),
    ...(speculative ? { speculative: true } : {}),
  };
}

interface DecodedRankMemory {
  rank: number;
  deploymentId?: string;
  staticVramBytes: number;
  staticHostBytes: number;
  hasDevicePool: boolean;
  roce: boolean;
}

function decodeAllocation(
  bytes: Uint8Array,
  memoryFieldNum: number,
  sizingFieldNum: number,
): { nbytes: number; memory: number; hasSizing: boolean; isDevicePool: boolean } {
  let nbytes = 0;
  let memory = 0; // DEVICE = 0 (proto3 default)
  let hasSizing = false;
  let isDevicePool = false;

  iterateProtoFields(bytes, (f) => {
    if (f.fieldNumber === 2 && f.wireType === 0) {
      nbytes = safeBigIntToNumber(f.varint) ?? 0;
    } else if (f.fieldNumber === memoryFieldNum && f.wireType === 0) {
      memory = Number(f.varint ?? 0n);
    } else if (f.fieldNumber === sizingFieldNum && f.wireType === 2 && f.bytes) {
      hasSizing = true;
      iterateProtoFields(f.bytes, (sf) => {
        // Sizing.capacity = 1, DEVICE_POOL = 2
        if (sf.fieldNumber === 1 && sf.wireType === 0 && sf.varint === 2n) {
          isDevicePool = true;
        }
      });
    }
  });

  return { nbytes, memory, hasSizing, isDevicePool };
}

function decodeExecutionHasAsyncTransfers(bytes: Uint8Array): boolean {
  let hasTransfers = false;
  iterateProtoFields(bytes, (f) => {
    // Execution.async_transfers = 9
    if (f.fieldNumber === 9 && f.wireType === 2 && f.bytes && f.bytes.byteLength > 0) {
      hasTransfers = true;
    }
  });
  return hasTransfers;
}

function addBoundedBytes(current: number, delta: number): number {
  if (!Number.isFinite(delta) || delta <= 0) return current;
  const next = current + delta;
  return next > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : next;
}

function decodeRankBody(bytes: Uint8Array): DecodedRankMemory {
  let rank = 0;
  let deploymentId: string | undefined;
  let staticVramBytes = 0;
  let staticHostBytes = 0;
  let hasDevicePool = false;
  let roce = false;

  iterateProtoFields(bytes, (f) => {
    if (f.fieldNumber === 1 && f.wireType === 0) {
      rank = Number(f.varint ?? 0n);
    } else if (f.fieldNumber === 2 && f.wireType === 2 && f.bytes) {
      deploymentId = bytesToString(f.bytes).trim() || undefined;
    } else if (f.fieldNumber === 5 && f.wireType === 2 && f.bytes) {
      // core.proto Allocation: memory = 5, sizing = 6
      const alloc = decodeAllocation(f.bytes, 5, 6);
      if (alloc.isDevicePool) hasDevicePool = true;
      if (!alloc.hasSizing && alloc.nbytes > 0) {
        if (alloc.memory === 0) staticVramBytes = addBoundedBytes(staticVramBytes, alloc.nbytes);
        else if (alloc.memory === 1) staticHostBytes = addBoundedBytes(staticHostBytes, alloc.nbytes);
      }
    } else if (f.fieldNumber === 14 && f.wireType === 2 && f.bytes) {
      if (decodeExecutionHasAsyncTransfers(f.bytes)) {
        hasDevicePool = true;
      }
    } else if (f.fieldNumber === 15 && f.wireType === 2 && f.bytes) {
      roce = true;
    }
  });

  return { rank, deploymentId, staticVramBytes, staticHostBytes, hasDevicePool, roce };
}

function decodeLegacyBundleIndex(bytes: Uint8Array): {
  architecture?: string;
  staticVramBytes: number;
  staticHostBytes: number;
  hasDevicePool: boolean;
  roce: boolean;
} {
  const arch: number[] = [];
  let staticVramBytes = 0;
  let staticHostBytes = 0;
  let hasDevicePool = false;
  let roce = false;

  iterateProtoFields(bytes, (f) => {
    if (f.fieldNumber === 1) {
      if (f.wireType === 0) arch.push(Number(f.varint ?? 0n));
      else if (f.wireType === 2 && f.bytes) arch.push(...readPackedVarints(f.bytes));
    } else if (f.fieldNumber === 2 && f.wireType === 2 && f.bytes) {
      // runtime_core.proto Allocation: memory = 8, sizing = 9
      const alloc = decodeAllocation(f.bytes, 8, 9);
      if (alloc.isDevicePool) hasDevicePool = true;
      if (!alloc.hasSizing && alloc.nbytes > 0) {
        if (alloc.memory === 0) staticVramBytes = addBoundedBytes(staticVramBytes, alloc.nbytes);
        else if (alloc.memory === 1) staticHostBytes = addBoundedBytes(staticHostBytes, alloc.nbytes);
      }
    } else if (f.fieldNumber === 7 && f.wireType === 2 && f.bytes) {
      if (decodeExecutionHasAsyncTransfers(f.bytes)) {
        hasDevicePool = true;
      }
    } else if (f.fieldNumber === 11 && f.wireType === 2 && f.bytes) {
      roce = true;
    }
  });

  return {
    architecture: formatSmArchitecture(arch),
    staticVramBytes,
    staticHostBytes,
    hasDevicePool,
    roce,
  };
}

interface DecodedDeployment {
  id: string;
  architecture?: string;
  tp?: number;
  contract: DecodedContract;
  recipe?: string;
  checkpointRepository?: string;
  roce?: boolean;
  speculative?: boolean;
}

function decodeDeploymentBody(bytes: Uint8Array): DecodedDeployment {
  let id = "";
  const arch: number[] = [];
  let tp: number | undefined;
  let contract: DecodedContract = {};
  let recipe: string | undefined;
  let checkpointRepository: string | undefined;
  let roce = false;
  let speculative = false;

  iterateProtoFields(bytes, (f) => {
    if (f.fieldNumber === 1 && f.wireType === 2 && f.bytes) {
      id = bytesToString(f.bytes).trim();
    } else if (f.fieldNumber === 2) {
      if (f.wireType === 0) arch.push(Number(f.varint ?? 0n));
      else if (f.wireType === 2 && f.bytes) arch.push(...readPackedVarints(f.bytes));
    } else if (f.fieldNumber === 3 && f.wireType === 0) {
      const v = safeBigIntToNumber(f.varint);
      if (v && v > 0) tp = v;
    } else if (f.fieldNumber === 4 && f.wireType === 2 && f.bytes) {
      contract = decodeServingContract(f.bytes);
    } else if (f.fieldNumber === 6 && f.wireType === 2 && f.bytes) {
      // Deprecated RebuildManifest
      const r = decodePreparationOrRebuild(f.bytes);
      if (r.recipe && !recipe) recipe = r.recipe;
      if (r.checkpointRepository && !checkpointRepository) {
        checkpointRepository = r.checkpointRepository;
      }
      if (r.roce) roce = true;
      if (r.speculative) speculative = true;
    } else if (f.fieldNumber === 10 && f.wireType === 2 && f.bytes) {
      // PreparationManifest (takes precedence for recipe/checkpoint)
      const p = decodePreparationOrRebuild(f.bytes);
      if (p.recipe) recipe = p.recipe;
      if (p.checkpointRepository) checkpointRepository = p.checkpointRepository;
    }
  });

  return {
    id,
    architecture: formatSmArchitecture(arch),
    tp,
    contract,
    ...(recipe ? { recipe } : {}),
    ...(checkpointRepository ? { checkpointRepository } : {}),
    ...(roce ? { roce: true } : {}),
    ...(speculative ? { speculative: true } : {}),
  };
}

interface ExternalBodyRef {
  sha256Hex: string;
  storedBytes: number;
  decodedBytes: number;
}

function decodeExternalBody(bytes: Uint8Array): ExternalBodyRef | null {
  let sha256Hex = "";
  let storedBytes = 0;
  let decodedBytes = 0;
  iterateProtoFields(bytes, (f) => {
    if (f.fieldNumber === 1 && f.wireType === 2 && f.bytes) {
      sha256Hex = bytesToHex(f.bytes);
    } else if (f.fieldNumber === 2 && f.wireType === 0) {
      storedBytes = safeBigIntToNumber(f.varint) ?? 0;
    } else if (f.fieldNumber === 3 && f.wireType === 0) {
      decodedBytes = safeBigIntToNumber(f.varint) ?? 0;
    }
  });
  if (!sha256Hex || sha256Hex.length !== 64) return null;
  return { sha256Hex, storedBytes, decodedBytes };
}

export interface DecodedCoreManifest {
  summary: HubRefMetadata;
  /** External body SHA-256 hashes (for deployments and rank-0 bodies) not inline in flare.manifest */
  neededExternalBodies: ExternalBodyRef[];
}

function decompressZstdBounded(raw: Uint8Array): Uint8Array | null {
  const zstdFn = (zlib as unknown as { zstdDecompressSync?: (buf: Uint8Array, opts?: { maxOutputLength?: number }) => Buffer }).zstdDecompressSync;
  if (typeof zstdFn !== "function") return null;
  try {
    const out = zstdFn(raw, { maxOutputLength: MAX_DECOMPRESSED_BODY_BYTES });
    if (out.byteLength > MAX_DECOMPRESSED_BODY_BYTES) return null;
    return out;
  } catch {
    return null;
  }
}

export function decodeProtectedCoreManifest(
  manifestBytes: Uint8Array,
  externalBodies?: ReadonlyMap<string, Uint8Array>,
): DecodedCoreManifest | null {
  let version = 0;
  let coreBodyBytes: Uint8Array | undefined;
  const signedDeployments: Array<{
    index: number;
    body?: Uint8Array;
    external?: ExternalBodyRef;
  }> = [];
  const signedRanks: Array<{
    deployment: number;
    rank: number;
    body?: Uint8Array;
    external?: ExternalBodyRef;
  }> = [];
  // Legacy ProtectedIndex support (groups = 4, ranks = 5 where SignedGroup has kind=1, body=2)
  const legacyGroups: Array<{ kind: number; body?: Uint8Array }> = [];
  const legacyRanks: Array<{ kind: number; body?: Uint8Array }> = [];

  const ok = iterateProtoFields(manifestBytes, (f) => {
    if (f.fieldNumber === 1 && f.wireType === 0) {
      version = Number(f.varint ?? 0n);
    } else if (f.fieldNumber === 4 && f.wireType === 2 && f.bytes) {
      // Field 4 is core_body (bytes) in ProtectedCore v2, or repeated SignedGroup in legacy ProtectedIndex
      if (coreBodyBytes === undefined) coreBodyBytes = f.bytes;
      let kind = 0;
      let body: Uint8Array | undefined;
      if (
        iterateProtoFields(f.bytes, (gf) => {
          if (gf.fieldNumber === 1 && gf.wireType === 0) kind = Number(gf.varint ?? 0n);
          else if (gf.fieldNumber === 2 && gf.wireType === 2 && gf.bytes) body = gf.bytes;
        }) &&
        kind >= 1 &&
        kind <= 4 &&
        body
      ) {
        legacyGroups.push({ kind, body });
      }
    } else if (f.fieldNumber === 5 && f.wireType === 2 && f.bytes) {
      // Legacy ProtectedIndex.ranks (SignedGroup) vs ProtectedCore.core_signature (64 bytes raw Ed25519)
      if (f.bytes.byteLength !== 64) {
        let kind = 0;
        let body: Uint8Array | undefined;
        if (
          iterateProtoFields(f.bytes, (rf) => {
            if (rf.fieldNumber === 1 && rf.wireType === 0) kind = Number(rf.varint ?? 0n);
            else if (rf.fieldNumber === 2 && rf.wireType === 2 && rf.bytes) body = rf.bytes;
          }) &&
          kind === 4 &&
          body
        ) {
          legacyRanks.push({ kind, body });
        }
      }
    } else if (f.fieldNumber === 6 && f.wireType === 2 && f.bytes) {
      // ProtectedCore.deployments (SignedDeployment)
      let index = 0;
      let body: Uint8Array | undefined;
      let external: ExternalBodyRef | undefined;
      iterateProtoFields(f.bytes, (df) => {
        if (df.fieldNumber === 1 && df.wireType === 0) index = Number(df.varint ?? 0n);
        else if (df.fieldNumber === 2 && df.wireType === 2 && df.bytes) body = df.bytes;
        else if (df.fieldNumber === 4 && df.wireType === 2 && df.bytes) {
          external = decodeExternalBody(df.bytes) ?? undefined;
        }
      });
      signedDeployments.push({ index, body, external });
    } else if (f.fieldNumber === 7 && f.wireType === 2 && f.bytes) {
      // ProtectedCore.ranks (SignedRank)
      let deployment = 0;
      let rank = 0;
      let body: Uint8Array | undefined;
      let external: ExternalBodyRef | undefined;
      iterateProtoFields(f.bytes, (rf) => {
        if (rf.fieldNumber === 1 && rf.wireType === 0) deployment = Number(rf.varint ?? 0n);
        else if (rf.fieldNumber === 2 && rf.wireType === 0) rank = Number(rf.varint ?? 0n);
        else if (rf.fieldNumber === 3 && rf.wireType === 2 && rf.bytes) body = rf.bytes;
        else if (rf.fieldNumber === 5 && rf.wireType === 2 && rf.bytes) {
          external = decodeExternalBody(rf.bytes) ?? undefined;
        }
      });
      signedRanks.push({ deployment, rank, body, external });
    }
  });

  if (!ok || version === 0) return null;

  const neededExternalBodies: ExternalBodyRef[] = [];

  // Path A: Modern ProtectedCore (has signedDeployments)
  if (signedDeployments.length > 0) {
    const rank0ByDeploymentIdx = new Map<number, DecodedRankMemory>();
    for (const sr of signedRanks) {
      if (sr.rank !== 0) continue;
      let bodyBytes = sr.body;
      if ((!bodyBytes || bodyBytes.byteLength === 0) && sr.external) {
        const compressed = externalBodies?.get(sr.external.sha256Hex);
        if (compressed) {
          bodyBytes = decompressZstdBounded(compressed) ?? undefined;
        } else {
          neededExternalBodies.push(sr.external);
        }
      }
      if (bodyBytes && bodyBytes.byteLength > 0) {
        rank0ByDeploymentIdx.set(sr.deployment, decodeRankBody(bodyBytes));
      }
    }

    const deployments: HubRefDeployment[] = [];
    let vision = false;
    let speculative = false;
    let tools = false;
    let reasoning = false;
    let recipe: string | undefined;
    let checkpointRepository: string | undefined;
    let maxSequenceTokens: number | undefined;
    let maxActive: number | undefined;

    for (let depPos = 0; depPos < signedDeployments.length; depPos += 1) {
      const sd = signedDeployments[depPos]!;
      let depBodyBytes = sd.body;
      if ((!depBodyBytes || depBodyBytes.byteLength === 0) && sd.external) {
        const compressed = externalBodies?.get(sd.external.sha256Hex);
        if (compressed) {
          depBodyBytes = decompressZstdBounded(compressed) ?? undefined;
        } else {
          neededExternalBodies.push(sd.external);
        }
      }
      if (!depBodyBytes || depBodyBytes.byteLength === 0) continue;

      const dep = decodeDeploymentBody(depBodyBytes);
      const r0 = rank0ByDeploymentIdx.get(depPos) ?? rank0ByDeploymentIdx.get(sd.index);

      if (dep.contract.vision) vision = true;
      if (dep.contract.speculative || dep.speculative) speculative = true;
      if (dep.contract.tools) tools = true;
      if (dep.contract.reasoning) reasoning = true;
      if (dep.recipe && !recipe) recipe = dep.recipe;
      if (dep.checkpointRepository && !checkpointRepository) {
        checkpointRepository = dep.checkpointRepository;
      }
      if (
        dep.contract.maxSequenceTokens !== undefined &&
        (maxSequenceTokens === undefined || dep.contract.maxSequenceTokens > maxSequenceTokens)
      ) {
        maxSequenceTokens = dep.contract.maxSequenceTokens;
      }
      if (
        dep.contract.maxActive !== undefined &&
        (maxActive === undefined || dep.contract.maxActive > maxActive)
      ) {
        maxActive = dep.contract.maxActive;
      }

      const depHasPool =
        r0?.hasDevicePool === true || /-pool(?:$|[-_])/i.test(dep.id);

      deployments.push({
        id: dep.id || `deployment-${depPos}`,
        ...(dep.tp !== undefined ? { tp: dep.tp } : {}),
        ...(dep.architecture ? { architecture: dep.architecture } : {}),
        ...(r0 && r0.staticVramBytes > 0 ? { staticVramBytes: r0.staticVramBytes } : {}),
        ...(r0 && r0.staticHostBytes >= MIN_SIGNIFICANT_HOST_BYTES
          ? { staticHostBytes: r0.staticHostBytes }
          : {}),
        ...(depHasPool ? { hasDevicePool: true } : {}),
        ...(dep.contract.maxSequenceTokens !== undefined
          ? { maxSequenceTokens: dep.contract.maxSequenceTokens }
          : {}),
        ...(dep.contract.maxActive !== undefined ? { maxActive: dep.contract.maxActive } : {}),
        ...(dep.roce || r0?.roce ? { roce: true } : {}),
      });
    }

    // Aggregate VRAM: prefer minimum resident VRAM among non-pool deployments if any, else min across all
    const vramValues = deployments
      .map((d) => d.staticVramBytes)
      .filter((v): v is number => typeof v === "number" && v > 0);
    const residentVramValues = deployments
      .filter((d) => !d.hasDevicePool)
      .map((d) => d.staticVramBytes)
      .filter((v): v is number => typeof v === "number" && v > 0);
    const staticVramBytes =
      residentVramValues.length > 0
        ? Math.min(...residentVramValues)
        : vramValues.length > 0
          ? Math.min(...vramValues)
          : undefined;

    const hostValues = deployments
      .map((d) => d.staticHostBytes)
      .filter((v): v is number => typeof v === "number" && v > 0);
    const staticHostBytes = hostValues.length > 0 ? Math.max(...hostValues) : undefined;
    const hasDevicePool = deployments.length > 0 && deployments.every((d) => d.hasDevicePool === true)
      ? true
      : deployments.some((d) => d.hasDevicePool === true) && residentVramValues.length === 0
        ? true
        : undefined;

    return {
      summary: {
        ...(staticVramBytes !== undefined ? { staticVramBytes } : {}),
        ...(staticHostBytes !== undefined ? { staticHostBytes } : {}),
        ...(hasDevicePool !== undefined ? { hasDevicePool } : {}),
        ...(maxSequenceTokens !== undefined ? { maxSequenceTokens } : {}),
        ...(maxActive !== undefined ? { maxActive } : {}),
        ...(vision ? { vision: true } : {}),
        ...(speculative ? { speculative: true } : {}),
        ...(tools ? { tools: true } : {}),
        ...(reasoning ? { reasoning: true } : {}),
        ...(recipe ? { recipe } : {}),
        ...(checkpointRepository ? { checkpointRepository } : {}),
        ...(deployments.length > 0 ? { deployments } : {}),
      },
      neededExternalBodies,
    };
  }

  // Path B: Legacy ProtectedIndex (runtime_core.proto)
  const pubGroup = legacyGroups.find((g) => g.kind === 1 && g.body);
  if (pubGroup?.body) {
    let modelIndexBytes: Uint8Array | undefined;
    let rankCount = 0;
    iterateProtoFields(pubGroup.body, (pf) => {
      if (pf.fieldNumber === 1 && pf.wireType === 2 && pf.bytes) modelIndexBytes = pf.bytes;
      else if (pf.fieldNumber === 6 && pf.wireType === 0) rankCount = Number(pf.varint ?? 0n);
    });

    if (modelIndexBytes) {
      let contract: DecodedContract = {};
      let recipe: string | undefined;
      let checkpointRepository: string | undefined;
      let roce = false;
      let speculative = false;
      iterateProtoFields(modelIndexBytes, (mf) => {
        if (mf.fieldNumber === 10 && mf.wireType === 2 && mf.bytes) {
          contract = decodeServingContract(mf.bytes);
        } else if (mf.fieldNumber === 11 && mf.wireType === 2 && mf.bytes) {
          const r = decodePreparationOrRebuild(mf.bytes);
          if (r.recipe && !recipe) recipe = r.recipe;
          if (r.checkpointRepository && !checkpointRepository) {
            checkpointRepository = r.checkpointRepository;
          }
          if (r.roce) roce = true;
          if (r.speculative) speculative = true;
        } else if (mf.fieldNumber === 12 && mf.wireType === 2 && mf.bytes) {
          const p = decodePreparationOrRebuild(mf.bytes);
          if (p.recipe) recipe = p.recipe;
          if (p.checkpointRepository) checkpointRepository = p.checkpointRepository;
        }
      });

      let r0Bundle: ReturnType<typeof decodeLegacyBundleIndex> | undefined;
      if (legacyRanks[0]?.body) {
        iterateProtoFields(legacyRanks[0].body, (rf) => {
          // RankProtection.bundle = 2
          if (rf.fieldNumber === 2 && rf.wireType === 2 && rf.bytes) {
            r0Bundle = decodeLegacyBundleIndex(rf.bytes);
          }
        });
      }

      const deployment: HubRefDeployment = {
        id: "default",
        ...(rankCount > 0 ? { tp: rankCount } : {}),
        ...(r0Bundle?.architecture ? { architecture: r0Bundle.architecture } : {}),
        ...(r0Bundle && r0Bundle.staticVramBytes > 0
          ? { staticVramBytes: r0Bundle.staticVramBytes }
          : {}),
        ...(r0Bundle && r0Bundle.staticHostBytes >= MIN_SIGNIFICANT_HOST_BYTES
          ? { staticHostBytes: r0Bundle.staticHostBytes }
          : {}),
        ...(r0Bundle?.hasDevicePool ? { hasDevicePool: true } : {}),
        ...(contract.maxSequenceTokens !== undefined
          ? { maxSequenceTokens: contract.maxSequenceTokens }
          : {}),
        ...(contract.maxActive !== undefined ? { maxActive: contract.maxActive } : {}),
        ...(roce || r0Bundle?.roce ? { roce: true } : {}),
      };

      return {
        summary: {
          ...(deployment.staticVramBytes !== undefined
            ? { staticVramBytes: deployment.staticVramBytes }
            : {}),
          ...(deployment.staticHostBytes !== undefined
            ? { staticHostBytes: deployment.staticHostBytes }
            : {}),
          ...(deployment.hasDevicePool ? { hasDevicePool: true } : {}),
          ...(contract.maxSequenceTokens !== undefined
            ? { maxSequenceTokens: contract.maxSequenceTokens }
            : {}),
          ...(contract.maxActive !== undefined ? { maxActive: contract.maxActive } : {}),
          ...(contract.vision ? { vision: true } : {}),
          ...(contract.speculative || speculative ? { speculative: true } : {}),
          ...(contract.tools ? { tools: true } : {}),
          ...(contract.reasoning ? { reasoning: true } : {}),
          ...(recipe ? { recipe } : {}),
          ...(checkpointRepository ? { checkpointRepository } : {}),
          deployments: [deployment],
        },
        neededExternalBodies: [],
      };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Bounded HTTP Range fetcher for Hugging Face model.safetensors & /tree/{ref}
// ---------------------------------------------------------------------------

function encodeRefPathSegments(ref: string): string | null {
  const segments = ref.split("/");
  const encoded: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") return null;
    encoded.push(encodeURIComponent(seg));
  }
  return encoded.join("/");
}

async function fetchRangeBytes(
  fetchImpl: FetchLike,
  url: string,
  start: number,
  endInclusive: number,
  maxBytes: number,
  timeoutMs: number,
): Promise<Uint8Array | null> {
  const expectedMax = Math.min(endInclusive - start + 1, maxBytes);
  if (expectedMax <= 0) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Range: `bytes=${start}-${endInclusive}`,
      },
      signal: controller.signal,
    });
    if (res.status !== 206 && res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    // Reject full 200 OK responses when requesting a non-zero offset BEFORE reading any body
    if (res.status === 200 && start > 0) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    // On 206 Partial Content, validate Content-Range start offset if present
    if (res.status === 206) {
      const contentRange = res.headers?.get?.("content-range");
      if (contentRange) {
        const match = contentRange.trim().match(/^bytes\s+(\d+)-(\d+)\/(?:\d+|\*)$/i);
        if (!match || Number(match[1]) !== start) {
          await res.body?.cancel().catch(() => {});
          return null;
        }
      }
    }

    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (total < expectedMax) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          const remaining = expectedMax - total;
          const piece = value.byteLength > remaining ? value.subarray(0, remaining) : value;
          chunks.push(piece);
          total += piece.byteLength;
          if (total >= expectedMax) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
      } finally {
        reader.releaseLock();
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
      }
      return out;
    }

    // Non-stream fallback: guard Content-Length against multi-GiB buffering
    const contentLengthHeader = res.headers?.get?.("content-length");
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        return null;
      }
    }

    const full = new Uint8Array(await res.arrayBuffer());
    return full.subarray(0, Math.min(full.byteLength, expectedMax));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchHfCoreManifest(
  publisher: string,
  repo: string,
  ref: string,
  fetchImpl: FetchLike = fetch,
  timeoutMs = 15_000,
): Promise<HubRefMetadata | null> {
  const encodedRef = encodeRefPathSegments(ref);
  if (!encodedRef) return null;

  const url = `https://huggingface.co/${encodeURIComponent(publisher)}/${encodeURIComponent(repo)}/resolve/${encodedRef}/model.safetensors`;

  let prefix = await fetchRangeBytes(
    fetchImpl,
    url,
    0,
    INITIAL_RANGE_BYTES - 1,
    INITIAL_RANGE_BYTES,
    timeoutMs,
  );
  if (!prefix || prefix.byteLength < 8) return null;

  const view = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength);
  const headerLenLo = view.getUint32(0, true);
  const headerLenHi = view.getUint32(4, true);
  if (headerLenHi !== 0 || headerLenLo === 0 || headerLenLo > MAX_SAFETENSORS_HEADER_BYTES) {
    return null;
  }

  if (prefix.byteLength < 8 + headerLenLo) {
    const fullHeader = await fetchRangeBytes(
      fetchImpl,
      url,
      0,
      8 + headerLenLo - 1,
      8 + MAX_SAFETENSORS_HEADER_BYTES,
      timeoutMs,
    );
    if (!fullHeader) return null;
    prefix = fullHeader;
  }

  const header = parseSafetensorsHeader(prefix);
  if (!header) return null;

  const manifestTensor = header.tensors["flare.manifest"];
  if (!manifestTensor) return null;

  const [mStart, mEnd] = manifestTensor.data_offsets;
  const manifestLen = mEnd - mStart;
  if (manifestLen <= 0 || manifestLen > MAX_MANIFEST_BYTES) return null;

  const absStart = header.dataBaseOffset + mStart;
  const absEnd = header.dataBaseOffset + mEnd;

  let manifestBytes: Uint8Array | null;
  if (absEnd <= prefix.byteLength) {
    manifestBytes = prefix.subarray(absStart, absEnd);
  } else {
    manifestBytes = await fetchRangeBytes(
      fetchImpl,
      url,
      absStart,
      absEnd - 1,
      MAX_MANIFEST_BYTES,
      timeoutMs,
    );
  }
  if (!manifestBytes || manifestBytes.byteLength !== manifestLen) return null;

  let decoded = decodeProtectedCoreManifest(manifestBytes);
  if (!decoded) return null;

  // If deployments or rank-0 bodies were stored externally as zstd tensors, fetch them bounded
  if (decoded.neededExternalBodies.length > 0) {
    const extMap = new Map<string, Uint8Array>();
    const uniqueRefs = new Map<string, ExternalBodyRef>();
    for (const refItem of decoded.neededExternalBodies) {
      if (!uniqueRefs.has(refItem.sha256Hex)) {
        uniqueRefs.set(refItem.sha256Hex, refItem);
      }
    }

    let fetchedCount = 0;
    for (const ext of uniqueRefs.values()) {
      if (fetchedCount >= MAX_EXTERNAL_BODIES_TO_FETCH) break;
      const tensor = header.tensors[`flare.body.${ext.sha256Hex}`];
      if (!tensor) continue;
      const [eStart, eEnd] = tensor.data_offsets;
      const eLen = eEnd - eStart;
      if (eLen <= 0 || eLen > MAX_EXTERNAL_BODY_BYTES) continue;
      fetchedCount += 1;
      const absEStart = header.dataBaseOffset + eStart;
      const absEEnd = header.dataBaseOffset + eEnd;
      const bytes =
        absEEnd <= prefix.byteLength
          ? prefix.subarray(absEStart, absEEnd)
          : await fetchRangeBytes(
              fetchImpl,
              url,
              absEStart,
              absEEnd - 1,
              MAX_EXTERNAL_BODY_BYTES,
              timeoutMs,
            );
      if (bytes && bytes.byteLength === eLen) {
        extMap.set(ext.sha256Hex, bytes);
      }
    }

    if (extMap.size > 0) {
      decoded = decodeProtectedCoreManifest(manifestBytes, extMap) ?? decoded;
    }
  }

  return decoded.summary;
}

export interface HfTreeRefStats {
  packageBytes?: number;
  deploymentNames: string[];
  hasPoolDeployment: boolean;
  hasAstrolabeJson: boolean;
  hasCatalogueJson: boolean;
}

interface HfTreeItem {
  type?: string;
  path?: string;
  size?: number;
  lfs?: { size?: number };
}

export async function fetchHfTreeRefStats(
  publisher: string,
  repo: string,
  ref: string,
  fetchImpl: FetchLike = fetch,
  timeoutMs = 15_000,
): Promise<HfTreeRefStats | null> {
  const encodedRef = encodeRefPathSegments(ref);
  if (!encodedRef) return null;

  const url = `https://huggingface.co/api/models/${encodeURIComponent(publisher)}/${encodeURIComponent(repo)}/tree/${encodedRef}?recursive=true`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    let text: string;
    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: false });
      let totalBytes = 0;
      let overflowed = false;
      let out = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          totalBytes += value.byteLength;
          if (totalBytes > MAX_TREE_RESPONSE_BYTES) {
            overflowed = true;
            await reader.cancel().catch(() => {});
            break;
          }
          out += decoder.decode(value, { stream: true });
        }
        if (!overflowed) out += decoder.decode();
      } finally {
        reader.releaseLock();
      }
      if (overflowed) return null;
      text = out;
    } else {
      const contentLengthHeader = res.headers?.get?.("content-length");
      if (contentLengthHeader) {
        const cl = Number(contentLengthHeader);
        if (Number.isFinite(cl) && cl > MAX_TREE_RESPONSE_BYTES) return null;
      }
      text = await res.text();
      if (Buffer.byteLength(text, "utf8") > MAX_TREE_RESPONSE_BYTES) return null;
    }

    const raw: unknown = JSON.parse(text);
    if (!Array.isArray(raw)) return null;

    let packageBytes = 0;
    let countedFiles = 0;
    const deployments = new Set<string>();
    let hasAstrolabeJson = false;
    let hasCatalogueJson = false;

    for (const item of raw as HfTreeItem[]) {
      if (!item || typeof item !== "object" || typeof item.path !== "string") continue;
      const p = item.path;
      if (item.type === "file") {
        const size =
          typeof item.lfs?.size === "number" && item.lfs.size > 0
            ? item.lfs.size
            : typeof item.size === "number" && item.size > 0
              ? item.size
              : 0;
        if (size > 0) {
          packageBytes += size;
          countedFiles += 1;
        }
        if (p === "astrolabe.json") hasAstrolabeJson = true;
        if (p === "flare-catalogue.json") hasCatalogueJson = true;
      }
      const depMatch = p.match(/^deployments\/([^/]+)(?:\/|$)/);
      if (depMatch?.[1]) {
        deployments.add(depMatch[1]);
      }
    }

    const deploymentNames = Array.from(deployments).sort((a, b) => a.localeCompare(b));
    const hasPoolDeployment = deploymentNames.some((name) => /-pool(?:$|[-_])/i.test(name));

    return {
      ...(countedFiles > 0 ? { packageBytes } : {}),
      deploymentNames,
      hasPoolDeployment,
      hasAstrolabeJson,
      hasCatalogueJson,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
