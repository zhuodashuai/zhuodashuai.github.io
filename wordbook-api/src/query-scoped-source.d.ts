declare module "*query-scoped-senses-data.js" {
  export const QUERY_SCOPED_SENSE_BINDINGS: readonly {
    id: string; term: string; canonicalId: number; canonicalSourceSha256: string;
    canonicalManifestVersion: string; canonicalManifestSha256: string;
    canonicalShard: { bucket: number; file: string; sha256: string; bytes: number };
    canonicalRecordJSON: string; canonicalSourceDescriptorJSON: string; rowSha256: string;
    row: { term: string; partOfSpeech: string; meaning: string; en: string; zh: string;
      dictionarySource: string; exampleSource: string; exampleReviewer: string };
  }[];
}
