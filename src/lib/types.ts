import type {
  ComponentScope,
  HardwareId,
  KldOrigin,
  MetricsSource,
  PrecisionMethod,
  ReleaseType,
  TechniqueId,
} from "./vocab.js";

export type { KldOrigin, MetricsSource };

export interface VariantEntry {
  name: string;
  base_model?: string;
}

export interface QuantComponent {
  scope: ComponentScope;
  method: PrecisionMethod;
  bpw?: number;
}

export interface QuantInfo {
  method: PrecisionMethod;
  bpw?: number;
  components?: QuantComponent[];
  details?: string;
}

export interface CoreMetrics {
  decode_c1_tps?: number;
  decode_peak_tps?: number;
  decode_peak_concurrency?: number;
  prefill_tps?: number;
  kld?: number;
  kld_origin?: KldOrigin;
  context_tokens?: number;
  kv_cache_tokens?: number;
  source?: MetricsSource;
  notes?: string;
}

export interface CoreEntry {
  url: string;
  hardware: HardwareId;
  build?: string;
  variant?: string;
  tp: number[];
  added: string;
  quant: QuantInfo;
  techniques?: TechniqueId[];
  metrics?: CoreMetrics;
  notes?: string;
}

export interface ReleaseFile {
  name: string;
  company: string;
  family: string;
  type: ReleaseType;
  base_model: string;
  variants?: Record<string, VariantEntry>;
  cores: CoreEntry[];
}

export type LinkHealthStatus = "ok" | "missing" | "restricted" | "error";

export interface HubRefDeployment {
  id: string;
  tp?: number;
  architecture?: string;
  staticVramBytes?: number;
  staticHostBytes?: number;
  hasDevicePool?: boolean;
  maxSequenceTokens?: number;
  maxActive?: number;
  roce?: boolean;
}

export interface HubRefMetadata {
  packageBytes?: number;
  staticVramBytes?: number;
  staticHostBytes?: number;
  hasDevicePool?: boolean;
  maxSequenceTokens?: number;
  maxActive?: number;
  vision?: boolean;
  speculative?: boolean;
  tools?: boolean;
  reasoning?: boolean;
  recipe?: string;
  checkpointRepository?: string;
  deployments?: HubRefDeployment[];
  hasAstrolabeJson?: boolean;
  hasCatalogueJson?: boolean;
}

export interface HubRepoMetadata {
  downloads?: number;
  likes?: number;
  lastModified?: string;
  gated?: boolean;
  license?: string;
  pipelineTag?: string;
  vision?: boolean;
  speculative?: boolean;
  health: LinkHealthStatus;
  errorCount: number;
  checkedAt: string;
  refs?: string[];
  /** Per-branch / revision structural metadata extracted from model.safetensors & /tree/{ref} */
  byRef?: Record<string, HubRefMetadata>;
  /** Resolved per-core fields merged from byRef[ref] by resolveCoreHubMetadata */
  packageBytes?: number;
  staticVramBytes?: number;
  staticHostBytes?: number;
  hasDevicePool?: boolean;
  maxSequenceTokens?: number;
  maxActive?: number;
  tools?: boolean;
  reasoning?: boolean;
  recipe?: string;
  checkpointRepository?: string;
  deployments?: HubRefDeployment[];
  hasAstrolabeJson?: boolean;
  hasCatalogueJson?: boolean;
}

export interface HubBaseModelMetadata {
  downloads?: number;
  likes?: number;
  createdAt?: string;
  lastModified?: string;
  license?: string;
  pipelineTag?: string;
  parameterCount?: number;
  nativeDtype?: string;
  modelType?: string;
  architectureClass?: string;
  arxivId?: string;
  gated?: boolean;
  checkedAt: string;
}

export interface HubMetadataFile {
  refreshedAt: string;
  repos: Record<string, HubRepoMetadata>;
  /** Upstream parent model metadata keyed by canonical base-model repoKey (e.g. "huggingface:org/model") */
  baseModels?: Record<string, HubBaseModelMetadata>;
}

export interface NormalizedCore {
  id: string;
  repoKey: string;
  releaseId: string;
  releaseName: string;
  company: string;
  companySlug: string;
  family: string;
  type: ReleaseType;
  baseModel: string;
  variantId: string;
  variantName: string | null;
  variantBaseModel: string | null;
  isDerivative: boolean;
  url: string;
  host: string;
  publisher: string;
  repo: string;
  repoFullName: string;
  explicitRefPath: string | null;
  hardware: HardwareId;
  hardwareDisplay: string;
  architecture: string;
  hardwareAliases: readonly string[];
  build: string | null;
  tp: number[];
  added: string;
  quant: QuantInfo;
  techniques: TechniqueId[];
  metrics?: CoreMetrics;
  notes: string | null;
  searchText: string;
  hub?: HubRepoMetadata;
}

export interface NormalizedRelease {
  releaseId: string;
  name: string;
  company: string;
  companySlug: string;
  family: string;
  type: ReleaseType;
  baseModel: string;
  variants: Record<string, VariantEntry>;
  filePath: string;
  coreCount: number;
  baseModelHub?: HubBaseModelMetadata;
}

export interface CatalogueData {
  generatedAt: string;
  hubRefreshedAt: string | null;
  releases: NormalizedRelease[];
  cores: NormalizedCore[];
}

export interface ValidationIssue {
  file: string;
  field: string;
  message: string;
}
