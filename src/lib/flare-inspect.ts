import { HARDWARE_LIST, type HardwareId } from "./vocab.js";

export const MAX_FLARE_INSPECT_BYTES = 256 * 1024;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const HARDWARE_IDS: readonly HardwareId[] = HARDWARE_LIST.map((h) => h.id);
const HW_TOKEN_RE = new RegExp(`(?:^|[^a-z0-9])(${HARDWARE_IDS.join("|")})(?:$|[^a-z0-9])`, "i");

const ARCH_TO_SINGLE_HARDWARE: Record<string, HardwareId> = {
  SM121: "gb10",
  SM120: "gb202",
  SM103: "gb300",
  SM80: "ga100",
  SM87: "ga10b",
};

export interface ParsedFlareInspect {
  hardware: HardwareId | null;
  architecture: string | null;
  tp: number[];
  maxSequenceTokens: number | null;
  maxActive: number | null;
  staticVramBytes: number | null;
  hasDevicePool: boolean;
  vision: boolean;
  speculative: boolean;
  tools: boolean;
  reasoning: boolean;
  recipe: string | null;
  checkpointRepository: string | null;
  deployments: string[];
}

export type ParseFlareInspectResult =
  | { ok: true; data: ParsedFlareInspect; extractedFields: string[] }
  | { ok: false; error: string };

const utf8Encoder = new TextEncoder();

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasForbiddenKeys(v: unknown, depth = 0): boolean {
  if (depth > 16 || v === null || typeof v !== "object") return false;
  if (Array.isArray(v)) return v.some((x) => hasForbiddenKeys(x, depth + 1));
  for (const k of Object.getOwnPropertyNames(v)) {
    if (FORBIDDEN_KEYS.has(k)) return true;
    if (hasForbiddenKeys((v as Record<string, unknown>)[k], depth + 1)) return true;
  }
  return false;
}

function inferHardwareFromDeploymentId(name: string): HardwareId | null {
  const m = name.match(HW_TOKEN_RE);
  if (!m?.[1]) return null;
  const lower = m[1].toLowerCase() as HardwareId;
  return HARDWARE_IDS.includes(lower) ? lower : null;
}

function normalizeArch(raw: unknown): string | null {
  if (typeof raw === "string" && /^sm\d{2,3}$/i.test(raw.trim())) {
    return raw.trim().toUpperCase();
  }
  if (Array.isArray(raw) && raw.length >= 2) {
    const maj = raw[0];
    const min = raw[1];
    if (typeof maj === "number" && typeof min === "number" && maj > 0 && min >= 0) {
      return `SM${maj}${min}`;
    }
  }
  return null;
}

function sumRankStaticVramBytes(memoryMap: unknown): {
  staticVramBytes: number | null;
  hasDevicePool: boolean;
} {
  let staticVram = 0;
  let hasDevicePool = false;

  const inspectAllocList = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!isRecord(item)) continue;
      const mem =
        typeof item.memory === "string"
          ? item.memory.toLowerCase()
          : typeof item.memory === "number"
            ? item.memory === 0
              ? "device"
              : "other"
            : "device";
      const sizing = isRecord(item.sizing) ? item.sizing : null;
      const cap = sizing && typeof sizing.capacity === "string" ? sizing.capacity.toLowerCase() : "";
      if (cap === "device_pool" || sizing?.capacity === 2) {
        hasDevicePool = true;
      }
      if (!sizing && (mem === "device" || mem === "0")) {
        const bytes =
          typeof item.nbytes === "number"
            ? item.nbytes
            : typeof item.bytes === "number"
              ? item.bytes
              : 0;
        if (Number.isFinite(bytes) && bytes > 0) {
          staticVram += bytes;
        }
      }
    }
  };

  if (Array.isArray(memoryMap)) {
    // Either array of allocations or array of rank objects
    if (memoryMap.length > 0 && isRecord(memoryMap[0]) && Array.isArray(memoryMap[0].allocations)) {
      inspectAllocList(memoryMap[0].allocations);
    } else {
      inspectAllocList(memoryMap);
    }
  } else if (isRecord(memoryMap)) {
    if (Array.isArray(memoryMap.allocations)) {
      inspectAllocList(memoryMap.allocations);
    } else if (Array.isArray(memoryMap.ranks) && isRecord(memoryMap.ranks[0])) {
      inspectAllocList(memoryMap.ranks[0].allocations);
    }
    if (typeof memoryMap.static_vram_bytes === "number" && memoryMap.static_vram_bytes > 0) {
      staticVram = memoryMap.static_vram_bytes;
    }
    if (memoryMap.has_device_pool === true || memoryMap.tiered_moe_offload === true) {
      hasDevicePool = true;
    }
  }

  return {
    staticVramBytes: staticVram > 0 ? staticVram : null,
    hasDevicePool,
  };
}

/**
 * Parse JSON emitted by `flare inspect --unverified --memory-map --frontend --json model.safetensors`.
 */
export function parseFlareInspectJson(rawInput: string): ParseFlareInspectResult {
  if (typeof rawInput !== "string" || rawInput.trim().length === 0) {
    return { ok: false, error: "Paste JSON output from `flare inspect --unverified --memory-map --frontend --json model.safetensors`." };
  }
  if (utf8Encoder.encode(rawInput).byteLength > MAX_FLARE_INSPECT_BYTES) {
    return { ok: false, error: `Input exceeds maximum allowed size (${MAX_FLARE_INSPECT_BYTES} bytes).` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawInput.trim());
  } catch {
    return { ok: false, error: "Input is not valid JSON." };
  }

  if (!isRecord(parsed) || hasForbiddenKeys(parsed)) {
    return { ok: false, error: "Expected a JSON object from `flare inspect --json`." };
  }

  const hwSet = new Set<HardwareId>();
  const tpSet = new Set<number>();
  const depNames: string[] = [];
  let architecture: string | null = normalizeArch(parsed.architecture);
  let maxSequenceTokens: number | null = null;
  let maxActive: number | null = null;
  let staticVramBytes: number | null = null;
  let hasDevicePool = false;
  let vision = false;
  let speculative = false;
  let tools = false;
  let reasoning = false;
  let recipe: string | null = null;
  let checkpointRepository: string | null = null;

  const inspectDeploymentRecord = (rec: Record<string, unknown>) => {
    const depId =
      typeof rec.deployment_id === "string"
        ? rec.deployment_id
        : typeof rec.id === "string"
          ? rec.id
          : typeof rec.name === "string"
            ? rec.name
            : "";
    if (depId) {
      depNames.push(depId);
      const inferred = inferHardwareFromDeploymentId(depId);
      if (inferred) hwSet.add(inferred);
      if (/-pool(?:$|[-_])/i.test(depId)) hasDevicePool = true;
    }

    const depArch = normalizeArch(rec.architecture);
    if (depArch && !architecture) architecture = depArch;

    const tp =
      typeof rec.tensor_parallel === "number"
        ? rec.tensor_parallel
        : typeof rec.tp === "number"
          ? rec.tp
          : null;
    if (tp !== null && Number.isSafeInteger(tp) && tp > 0 && tp <= 128) {
      tpSet.add(tp);
    }

    const contract = isRecord(rec.contract) ? rec.contract : rec;
    if (typeof contract.max_sequence_tokens === "number" && contract.max_sequence_tokens > 0) {
      maxSequenceTokens = Math.max(maxSequenceTokens ?? 0, Math.round(contract.max_sequence_tokens));
    }
    if (typeof contract.max_active === "number" && contract.max_active > 0) {
      maxActive = Math.max(maxActive ?? 0, Math.round(contract.max_active));
    }

    if (Array.isArray(contract.speculative_widths) && contract.speculative_widths.length > 0) {
      speculative = true;
    }
    if (typeof contract.speculative_fixed_width === "number" && contract.speculative_fixed_width > 0) {
      speculative = true;
    }
    if (isRecord(rec.speculation) && rec.speculation.has_draft === true) {
      speculative = true;
    }

    if (rec.vision !== undefined && rec.vision !== null && rec.vision !== false) {
      vision = true;
    }
    if (isRecord(contract.model_contract)) {
      const mc = contract.model_contract;
      if (mc.vision !== undefined && mc.vision !== null && mc.vision !== false) vision = true;
      if (isRecord(mc.frontend)) {
        if (mc.frontend.tools) tools = true;
        if (mc.frontend.reasoning) reasoning = true;
      }
    }
    if (isRecord(rec.frontend)) {
      if (rec.frontend.tools) tools = true;
      if (rec.frontend.reasoning) reasoning = true;
    }

    const prep = isRecord(rec.preparation)
      ? rec.preparation
      : isRecord(rec.rebuild)
        ? rec.rebuild
        : null;
    if (prep) {
      if (typeof prep.recipe === "string" && prep.recipe.trim() && !recipe) {
        recipe = prep.recipe.trim();
      }
      if (
        typeof prep.checkpoint_repository === "string" &&
        prep.checkpoint_repository.trim() &&
        !checkpointRepository
      ) {
        checkpointRepository = prep.checkpoint_repository.trim();
      }
    }

    if (rec.has_device_pool === true || rec.tiered_moe_offload === true) {
      hasDevicePool = true;
    }

    const memInfo = sumRankStaticVramBytes(rec.memory_map ?? rec.memory ?? rec.ranks ?? rec.allocations);
    if (memInfo.hasDevicePool) hasDevicePool = true;
    if (memInfo.staticVramBytes !== null) {
      staticVramBytes =
        staticVramBytes === null
          ? memInfo.staticVramBytes
          : Math.min(staticVramBytes, memInfo.staticVramBytes);
    }
  };

  if (typeof parsed.hardware_identity === "string") {
    const inferred = inferHardwareFromDeploymentId(parsed.hardware_identity);
    if (inferred) hwSet.add(inferred);
  }
  if (typeof parsed.hardware === "string") {
    const inferred = inferHardwareFromDeploymentId(parsed.hardware);
    if (inferred) hwSet.add(inferred);
  }

  inspectDeploymentRecord(parsed);

  if (Array.isArray(parsed.deployments)) {
    for (const dep of parsed.deployments) {
      if (isRecord(dep)) {
        inspectDeploymentRecord(dep);
      } else if (typeof dep === "string" && dep.trim()) {
        depNames.push(dep.trim());
        const inferred = inferHardwareFromDeploymentId(dep);
        if (inferred) hwSet.add(inferred);
        const tpMatch = dep.match(/(?:^|[-_])tp(\d+)(?:$|[-_])/i);
        if (tpMatch?.[1]) {
          const n = Number(tpMatch[1]);
          if (Number.isSafeInteger(n) && n > 0 && n <= 128) tpSet.add(n);
        }
        if (/-pool(?:$|[-_])/i.test(dep)) hasDevicePool = true;
      }
    }
  }

  let hardware: HardwareId | null = hwSet.size === 1 ? Array.from(hwSet)[0]! : null;
  if (!hardware && architecture && Object.hasOwn(ARCH_TO_SINGLE_HARDWARE, architecture)) {
    hardware = ARCH_TO_SINGLE_HARDWARE[architecture]!;
  }

  const tp = Array.from(tpSet).sort((a, b) => a - b);

  const extractedFields: string[] = [];
  if (hardware) extractedFields.push("hardware");
  if (tp.length > 0) extractedFields.push("tp");
  if (maxSequenceTokens !== null) extractedFields.push("context_tokens");
  if (staticVramBytes !== null) extractedFields.push("static_vram");
  if (hasDevicePool) extractedFields.push("ram_offload");
  if (vision) extractedFields.push("vision");
  if (speculative) extractedFields.push("speculative");
  if (checkpointRepository) extractedFields.push("checkpoint_repository");

  if (extractedFields.length === 0) {
    return {
      ok: false,
      error:
        "No recognizable `flare inspect --json` fields found (expected deployments, tensor_parallel, architecture, contract, or memory_map).",
    };
  }

  return {
    ok: true,
    data: {
      hardware,
      architecture,
      tp,
      maxSequenceTokens,
      maxActive,
      staticVramBytes,
      hasDevicePool,
      vision,
      speculative,
      tools,
      reasoning,
      recipe,
      checkpointRepository,
      deployments: Array.from(new Set(depNames)),
    },
    extractedFields,
  };
}
