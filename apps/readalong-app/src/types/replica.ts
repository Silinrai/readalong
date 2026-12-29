/**
 * Branded HLC string. Lexicographic comparison matches temporal order.
 * Format: `${physicalMs:13-hex}-${counter:8-hex}-${deviceId}`
 */
export type Hlc = string & { readonly __brand: 'Hlc' };

export interface FieldEnvelope<V = unknown> {
  v: V;
  t: Hlc;
  s: string;
}

export type FieldsObject = Record<string, FieldEnvelope>;

export interface ManifestFile {
  filename: string;
  byteSize: number;
  partialMd5: string;
  /** Full source integrity hash for plugin-backed archives. */
  sha256?: string;
  mtime?: number;
}

export interface Manifest {
  files: ManifestFile[];
  schemaVersion: number;
}

export interface ReplicaRow {
  user_id: string;
  kind: string;
  replica_id: string;
  fields_jsonb: FieldsObject;
  manifest_jsonb: Manifest | null;
  deleted_at_ts: Hlc | null;
  reincarnation: string | null;
  updated_at_ts: Hlc;
  schema_version: number;
}
