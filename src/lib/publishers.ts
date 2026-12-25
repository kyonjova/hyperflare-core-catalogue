import { slugify } from "./slug.js";
import type { NormalizedCore } from "./types.js";
import { HARDWARE_LIST, RELEASE_TYPES, type HardwareId, type ReleaseType } from "./vocab.js";

export interface PublisherSummary {
  publisher: string;
  slug: string;
  coreCount: number;
  releaseCount: number;
  hardwareIds: HardwareId[];
  types: ReleaseType[];
  hosts: string[];
  primaryHost: string;
  profileUrl: string | null;
  totalDownloads: number | undefined;
  totalLikes: number | undefined;
  latestAdded: string;
  cores: NormalizedCore[];
}

const SAFE_PUBLISHER_SEGMENT_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?$/;

export function getPublisherSlug(publisher: string): string {
  return slugify(publisher);
}

export function buildPublisherPageUrl(basePath: string, publisher: string): string {
  const normalizedBase = basePath.endsWith("/") ? basePath : `${basePath}/`;
  const slug = getPublisherSlug(publisher);
  if (!slug) return `${normalizedBase}publishers/`;
  return `${normalizedBase}publishers/${encodeURIComponent(slug)}/`;
}

export function buildPublisherProfileUrl(publisher: string, primaryHost: string): string | null {
  const trimmed = publisher.trim();
  if (!trimmed || trimmed.includes("..") || !SAFE_PUBLISHER_SEGMENT_RE.test(trimmed)) return null;
  if (primaryHost === "huggingface") {
    return `https://huggingface.co/${encodeURIComponent(trimmed)}`;
  }
  if (primaryHost === "modelscope") {
    return `https://modelscope.cn/organization/${encodeURIComponent(trimmed)}`;
  }
  return null;
}

export function buildPublisherSummaries(cores: readonly NormalizedCore[]): PublisherSummary[] {
  interface Acc {
    publisher: string;
    slug: string;
    cores: NormalizedCore[];
    releaseIds: Set<string>;
    hardwareSet: Set<HardwareId>;
    typeSet: Set<ReleaseType>;
    hostCounts: Map<string, number>;
    seenRepos: Set<string>;
    downloadsSum: number;
    hasDownloads: boolean;
    likesSum: number;
    hasLikes: boolean;
    latestAdded: string;
  }

  const bySlug = new Map<string, Acc>();

  for (const core of cores) {
    const slug = getPublisherSlug(core.publisher);
    if (!slug) continue;
    let acc = bySlug.get(slug);
    if (!acc) {
      acc = {
        publisher: core.publisher,
        slug,
        cores: [],
        releaseIds: new Set<string>(),
        hardwareSet: new Set<HardwareId>(),
        typeSet: new Set<ReleaseType>(),
        hostCounts: new Map<string, number>(),
        seenRepos: new Set<string>(),
        downloadsSum: 0,
        hasDownloads: false,
        likesSum: 0,
        hasLikes: false,
        latestAdded: core.added,
      };
      bySlug.set(slug, acc);
    }

    acc.cores.push(core);
    acc.releaseIds.add(core.releaseId);
    acc.hardwareSet.add(core.hardware);
    acc.typeSet.add(core.type);
    acc.hostCounts.set(core.host, (acc.hostCounts.get(core.host) ?? 0) + 1);
    if (core.added > acc.latestAdded) {
      acc.latestAdded = core.added;
    }

    if (!acc.seenRepos.has(core.repoKey)) {
      acc.seenRepos.add(core.repoKey);
      if (core.hub?.downloads !== undefined) {
        acc.downloadsSum += core.hub.downloads;
        acc.hasDownloads = true;
      }
      if (core.hub?.likes !== undefined) {
        acc.likesSum += core.hub.likes;
        acc.hasLikes = true;
      }
    }
  }

  const summaries: PublisherSummary[] = [];
  for (const acc of bySlug.values()) {
    const sortedHosts = Array.from(acc.hostCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([host]) => host);
    const primaryHost = sortedHosts[0] ?? "huggingface";

    const sortedCores = [...acc.cores].sort(
      (a, b) =>
        b.added.localeCompare(a.added) ||
        (b.hub?.downloads ?? -1) - (a.hub?.downloads ?? -1) ||
        a.releaseName.localeCompare(b.releaseName) ||
        a.id.localeCompare(b.id),
    );

    summaries.push({
      publisher: acc.publisher,
      slug: acc.slug,
      coreCount: acc.cores.length,
      releaseCount: acc.releaseIds.size,
      hardwareIds: HARDWARE_LIST.filter((h) => acc.hardwareSet.has(h.id)).map((h) => h.id),
      types: RELEASE_TYPES.filter((t) => acc.typeSet.has(t)),
      hosts: sortedHosts,
      primaryHost,
      profileUrl: buildPublisherProfileUrl(acc.publisher, primaryHost),
      totalDownloads: acc.hasDownloads ? acc.downloadsSum : undefined,
      totalLikes: acc.hasLikes ? acc.likesSum : undefined,
      latestAdded: acc.latestAdded,
      cores: sortedCores,
    });
  }

  return summaries.sort(
    (a, b) =>
      b.coreCount - a.coreCount ||
      (b.totalDownloads ?? -1) - (a.totalDownloads ?? -1) ||
      a.publisher.localeCompare(b.publisher),
  );
}
