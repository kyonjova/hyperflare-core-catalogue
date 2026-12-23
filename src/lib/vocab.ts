export type HardwareGeneration = "Blackwell" | "Ada Lovelace" | "Ampere";

export interface HardwareInfo {
  readonly id: HardwareId;
  readonly display: string;
  readonly architecture: string;
  readonly generation: HardwareGeneration;
  readonly aliases: readonly string[];
}

export const HARDWARE_LIST = [
  { id: "gb10", display: "GB10", architecture: "SM121", generation: "Blackwell", aliases: ["DGX Spark", "Spark"] },
  { id: "gb202", display: "GB202", architecture: "SM120", generation: "Blackwell", aliases: ["RTX 5090", "RTX Pro 6000"] },
  { id: "gb300", display: "GB300", architecture: "SM103", generation: "Blackwell", aliases: ["B300"] },
  { id: "ad102", display: "AD102", architecture: "SM89", generation: "Ada Lovelace", aliases: ["RTX 4090", "RTX 6000 Ada", "L40S", "L40"] },
  { id: "ad103", display: "AD103", architecture: "SM89", generation: "Ada Lovelace", aliases: ["RTX 4080 Super", "RTX 4080", "RTX 5000 Ada"] },
  { id: "ad104", display: "AD104", architecture: "SM89", generation: "Ada Lovelace", aliases: ["RTX 4070 Ti", "RTX 4070 Super", "RTX 4070", "RTX 4500 Ada", "RTX 4000 Ada", "L4"] },
  { id: "ad106", display: "AD106", architecture: "SM89", generation: "Ada Lovelace", aliases: ["RTX 4060 Ti", "RTX 2000 Ada"] },
  { id: "ad107", display: "AD107", architecture: "SM89", generation: "Ada Lovelace", aliases: ["RTX 4060"] },
  { id: "ga100", display: "GA100", architecture: "SM80", generation: "Ampere", aliases: ["A100", "A800", "A30"] },
  { id: "ga102", display: "GA102", architecture: "SM86", generation: "Ampere", aliases: ["RTX 3090 Ti", "RTX 3090", "RTX 3080 Ti", "RTX 3080", "RTX A6000", "RTX A5500", "RTX A5000", "RTX A4500", "A40", "A10", "A10G"] },
  { id: "ga103", display: "GA103", architecture: "SM86", generation: "Ampere", aliases: ["RTX 3080 Ti Laptop", "RTX 3060 Ti (GA103)"] },
  { id: "ga104", display: "GA104", architecture: "SM86", generation: "Ampere", aliases: ["RTX 3070 Ti", "RTX 3070", "RTX 3060 Ti", "RTX A4000", "A16"] },
  { id: "ga106", display: "GA106", architecture: "SM86", generation: "Ampere", aliases: ["RTX 3060", "RTX A2000"] },
  { id: "ga107", display: "GA107", architecture: "SM86", generation: "Ampere", aliases: ["RTX 3050", "RTX A1000", "A2"] },
  { id: "ga10b", display: "GA10B", architecture: "SM87", generation: "Ampere", aliases: ["Jetson Orin", "Orin Nano", "AGX Orin"] },
] as const;

export type HardwareId = (typeof HARDWARE_LIST)[number]["id"];

export const HARDWARE_MAP: Record<HardwareId, HardwareInfo> = Object.fromEntries(
  HARDWARE_LIST.map((h) => [h.id, h]),
) as unknown as Record<HardwareId, HardwareInfo>;

export const RELEASE_TYPES = ["llm", "diffusion", "ocr", "tts"] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number];

export const RELEASE_TYPE_LABELS: Record<ReleaseType, string> = {
  llm: "LLM",
  diffusion: "Diffusion",
  ocr: "OCR",
  tts: "TTS",
};

export const PRECISION_METHODS = [
  "fp32",
  "bf16",
  "fp16",
  "bf12",
  "fp8",
  "mxfp8",
  "int8",
  "fp4",
  "mxfp4",
  "nvfp4",
  "int4",
  "exl3",
  "trellismx",
  "prq",
  "bvt",
  "cptc",
  "vlce8",
  "ternary",
  "mixed",
  "other",
  "unknown",
] as const;
export type PrecisionMethod = (typeof PRECISION_METHODS)[number];

export const PRECISION_LABELS: Record<PrecisionMethod, string> = {
  fp32: "FP32",
  bf16: "BF16",
  fp16: "FP16",
  bf12: "BF12",
  fp8: "FP8",
  mxfp8: "MXFP8",
  int8: "INT8",
  fp4: "FP4",
  mxfp4: "MXFP4",
  nvfp4: "NVFP4",
  int4: "INT4",
  exl3: "EXL3",
  trellismx: "TrellisMX",
  prq: "PRQ",
  bvt: "BVT",
  cptc: "CPTC",
  vlce8: "VLC-E8",
  ternary: "Ternary",
  mixed: "Mixed",
  other: "Other",
  unknown: "Unknown",
};

export const UNQUANTIZED_PRECISION_METHODS: ReadonlySet<PrecisionMethod> = new Set([
  "bf16",
  "fp16",
  "fp32",
]);

export const METRICS_SOURCES = ["astrolabe", "publisher"] as const;
export type MetricsSource = (typeof METRICS_SOURCES)[number];

export const COMPONENT_SCOPES = [
  { id: "lm_head", display: "LM head" },
  { id: "embeddings", display: "Embeddings" },
  { id: "mtp_head", display: "MTP head" },
  { id: "vision_tower", display: "Vision tower" },
  { id: "kv_cache", display: "KV cache" },
  { id: "router", display: "MoE router" },
  { id: "shared_experts", display: "Shared experts" },
  { id: "text_encoder", display: "Text encoder" },
  { id: "vae", display: "VAE" },
  { id: "other", display: "Other" },
] as const;
export type ComponentScope = (typeof COMPONENT_SCOPES)[number]["id"];

export const COMPONENT_SCOPE_IDS = COMPONENT_SCOPES.map((s) => s.id) as readonly ComponentScope[];

export const COMPONENT_SCOPE_LABELS: Record<ComponentScope, string> = Object.fromEntries(
  COMPONENT_SCOPES.map((s) => [s.id, s.display]),
) as Record<ComponentScope, string>;

export const TECHNIQUES = [
  { id: "qad", display: "QAD" },
  { id: "qat", display: "QAT" },
  { id: "csf", display: "CSF" },
] as const;
export type TechniqueId = (typeof TECHNIQUES)[number]["id"];

export const TECHNIQUE_IDS = TECHNIQUES.map((t) => t.id) as readonly TechniqueId[];

export const TECHNIQUE_LABELS: Record<TechniqueId, string> = Object.fromEntries(
  TECHNIQUES.map((t) => [t.id, t.display]),
) as Record<TechniqueId, string>;

export const CAPABILITIES = [
  { id: "vision", display: "Vision / Multimodal" },
  { id: "speculative", display: "Speculative Decoding" },
] as const;
export type CapabilityId = (typeof CAPABILITIES)[number]["id"];

export const CAPABILITY_IDS = CAPABILITIES.map((c) => c.id) as readonly CapabilityId[];

export const CAPABILITY_LABELS: Record<CapabilityId, string> = Object.fromEntries(
  CAPABILITIES.map((c) => [c.id, c.display]),
) as Record<CapabilityId, string>;

export const ALLOWED_HOSTS: Record<string, string> = {
  "huggingface.co": "huggingface",
  "modelscope.cn": "modelscope",
  "www.modelscope.cn": "modelscope",
};
