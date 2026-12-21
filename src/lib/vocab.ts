export interface HardwareInfo {
  readonly id: HardwareId;
  readonly display: string;
  readonly architecture: string;
  readonly aliases: readonly string[];
}

export const HARDWARE_LIST = [
  { id: "gb10", display: "GB10", architecture: "SM121", aliases: ["DGX Spark", "Spark"] },
  { id: "gb202", display: "GB202", architecture: "SM120", aliases: ["RTX 5090", "RTX Pro 6000"] },
  { id: "gb300", display: "GB300", architecture: "SM103", aliases: ["B300"] },
  { id: "ga10b", display: "GA10B", architecture: "SM87", aliases: ["Jetson Orin", "Orin Nano", "AGX Orin"] },
] as const;

export type HardwareId = (typeof HARDWARE_LIST)[number]["id"];

export const HARDWARE_MAP: Record<HardwareId, HardwareInfo> = Object.fromEntries(
  HARDWARE_LIST.map((h) => [h.id, h]),
) as unknown as Record<HardwareId, HardwareInfo>;

export const RELEASE_TYPES = ["llm", "diffusion", "ocr"] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number];

export const RELEASE_TYPE_LABELS: Record<ReleaseType, string> = {
  llm: "LLM",
  diffusion: "Diffusion",
  ocr: "OCR",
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

export const ALLOWED_HOSTS: Record<string, string> = {
  "huggingface.co": "huggingface",
};
