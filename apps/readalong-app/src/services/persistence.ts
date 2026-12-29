import { FileSystem, BaseDir } from '@/types/system';

type TextFiles = Pick<FileSystem, 'readFile' | 'writeFile'>;

async function loadJSONFile(
  fs: TextFiles,
  path: string,
  base: BaseDir,
): Promise<{ success: boolean; data?: unknown; error?: unknown }> {
  try {
    const txt = await fs.readFile(path, base, 'text');
    if (!txt || typeof txt !== 'string' || txt.trim().length === 0) {
      return { success: false, error: 'File is empty or invalid' };
    }
    try {
      const data = JSON.parse(txt as string);
      return { success: true, data };
    } catch (parseError) {
      return { success: false, error: `JSON parse error: ${parseError}` };
    }
  } catch (error) {
    return { success: false, error };
  }
}

/**
 * Safely loads a JSON file with automatic backup fallback.
 * If the main file is corrupted, attempts to load from backup.
 */
export async function safeLoadJSON<T>(
  fs: TextFiles,
  filename: string,
  base: BaseDir,
  defaultValue: T,
): Promise<T> {
  const backupFilename = `${filename}.bak`;

  const mainResult = await loadJSONFile(fs, filename, base);
  if (mainResult.success) {
    return mainResult.data as T;
  }

  const backupResult = await loadJSONFile(fs, backupFilename, base);
  if (backupResult.success) {
    try {
      const backupData = JSON.stringify(backupResult.data, null, 2);
      await fs.writeFile(filename, base, backupData);
    } catch (error) {
      console.info(`Failed to restore ${filename} from backup:`, error);
    }
    return backupResult.data as T;
  }

  return defaultValue;
}

/** The last save queued for each file. */
const saves = new Map<string, Promise<void>>();

/**
 * Safely saves a JSON file with atomic write using backup strategy.
 * Strategy: write to backup first, then to main file.
 * This ensures at least one valid copy exists at all times.
 */
export async function safeSaveJSON(
  fs: TextFiles,
  filename: string,
  base: BaseDir,
  data: unknown,
): Promise<void> {
  await safeSaveJSONText(fs, filename, base, JSON.stringify(data));
}

/** `safeSaveJSON` for data that is already serialized. */
export async function safeSaveJSONText(
  fs: TextFiles,
  filename: string,
  base: BaseDir,
  jsonData: string,
): Promise<void> {
  const write = async () => {
    try {
      await fs.writeFile(`${filename}.bak`, base, jsonData);
      await fs.writeFile(filename, base, jsonData);
    } catch (error) {
      console.error(`Failed to save ${filename}:`, error);
      throw new Error(`Failed to save ${filename}: ${error}`);
    }
  };
  // One save of a file at a time: overlapping ones could leave both copies cut
  // short, or the older data on disk.
  const key = `${base}/${filename}`;
  const save = (saves.get(key) ?? Promise.resolve()).catch(() => {}).then(write);
  saves.set(key, save);
  try {
    await save;
  } finally {
    if (saves.get(key) === save) saves.delete(key);
  }
}
