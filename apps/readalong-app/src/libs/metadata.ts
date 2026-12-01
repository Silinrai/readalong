import { MetadataService } from '@/services/metadata/service';
import type { MetadataResult, SearchRequest } from '@/services/metadata/types';

const service = new MetadataService();

/** Look a book up on Open Library, straight from the app. */
export const searchMetadata = (request: SearchRequest): Promise<MetadataResult[]> =>
  service.search(request);
