import type { CustomAssetCategory, CustomAssetItem } from '../types/editor';

export type CustomAssetsByCategory = Record<CustomAssetCategory, CustomAssetItem[]>;

const EMPTY_CATEGORIES: CustomAssetsByCategory = {
  sfx: [],
  media: [],
  gifs: [],
  music: [],
};

export async function fetchCustomAssets(): Promise<CustomAssetsByCategory> {
  try {
    const res = await fetch('/api/custom-assets');
    if (!res.ok) return EMPTY_CATEGORIES;
    const data = (await res.json()) as { categories?: Partial<CustomAssetsByCategory> };
    return {
      sfx: data.categories?.sfx ?? [],
      media: data.categories?.media ?? [],
      gifs: data.categories?.gifs ?? [],
      music: data.categories?.music ?? [],
    };
  } catch {
    return EMPTY_CATEGORIES;
  }
}

export async function uploadCustomAsset(
  file: File,
  category: CustomAssetCategory | 'auto' = 'auto'
): Promise<{ ok: boolean; category?: CustomAssetCategory; asset?: CustomAssetItem; error?: string }> {
  try {
    const params = new URLSearchParams({
      category,
      fileName: file.name,
    });
    const res = await fetch(`/api/custom-assets/upload?${params.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    });
    const data = (await res.json()) as {
      ok?: boolean;
      category?: CustomAssetCategory;
      asset?: CustomAssetItem;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Upload failed (${res.status})` };
    }
    return { ok: true, category: data.category, asset: data.asset };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Upload failed',
    };
  }
}

export async function fetchCustomAssetAsFile(item: CustomAssetItem): Promise<File> {
  const res = await fetch(item.url);
  if (!res.ok) {
    throw new Error(`Failed to load ${item.fileName}`);
  }
  const blob = await res.blob();
  return new File([blob], item.fileName, {
    type: item.mimeType || blob.type || 'application/octet-stream',
  });
}
