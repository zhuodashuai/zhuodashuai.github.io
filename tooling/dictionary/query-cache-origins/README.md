This directory holds compiler inputs, not a runtime query source.

`registry.json` names exactly the original 941 release. The archived module is
stored byte for byte, protected by the local `* -text` attribute and a fixed
SHA-256/length in the compiler. It is parsed as JSON inside its exact generated
wrapper; it is never evaluated. The compiler separately hashes and checks all
64 original buckets and every original gzip bundle before considering reuse.

The current Pages configuration and package verifier exclude this whole
authoring prefix. Historical releases, source kernels and compiler baselines
remain available in Git/CI; they must never appear in `_site`.

`registry-4497.json` additionally fixes exactly the schema-2 release4497 bytes
captured from commit `cdaf5d4727fa0595c2a1c4549e7d45b29d124f03`. Its archive has
the real24-module906 kernel plus the original release, all compared with that
commit's raw blobs. The old kernel is fingerprinted as source, never executed.
The separately archived old941 compiler is only a finite regression baseline;
it cannot issue a current source or origin capability.

The explicit `--reuse-4497` compiler mode authenticates the original941 closure,
all64 schema-2 indexes, all120 own4497 packet bundles and their complete941
references. It flattens the two fixed packet origins. Current semantic authority
still requires fresh, complete ordinary and related-source replay through a
private process-local proof. Whole bundles with any changed or missing sibling
are excluded; overlapping old bundle partitions are never split.

This mode retains schema-2 runtime output and does not reuse old bucket indexes.
The whole-bucket diagnostic only reports candidates whose full current member
list, packets and original catalogue match; it grants no runtime index authority
and writes no release. Any future format/index-reuse change needs a separate
review. Payload reuse alone is not a proof that the next Pages archive fits.

No old runtime asset is removed. Full current ordinary and related-source replay,
the final namespace-125 module graph, actual full-corpus/browser/offline checks,
capacity measurement and independent release review remain separate gates.
