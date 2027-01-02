// SPDX-License-Identifier: MIT
// Development-only observations. Neither tool names nor advertisements grant authority.
const SHA = /^[a-f0-9]{40}$/;
const HASH = /^[a-f0-9]{64}$/;
const NAME = /^[a-z][a-z0-9_]{0,79}$/;
const PATH = /^docs\/engineering-runs\/evidence\/ngm-f40-[a-z0-9-]+\.json$/;
const fail = () => {
  throw new Error('[TOOL_SURFACE] Invalid or inconsistent tool-surface observation');
};
const ensure = (value) => {
  if (!value) fail();
};
const exact = (value, keys) => {
  ensure(value !== null && typeof value === 'object' && !Array.isArray(value));
  ensure(Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)));
};
const time = (value) => {
  ensure(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/.test(value) &&
      Number.isFinite(Date.parse(value)),
  );
  ensure(new Date(value).toISOString().slice(0, 19) === value.slice(0, 19));
};
const pin = (value, pattern) => ensure(typeof value === 'string' && pattern.test(value));
const bounded = (n, min, max) => ensure(Number.isSafeInteger(n) && n >= min && n <= max);

export function toolSurfaceReferences(register) {
  const refs = register.toolSurfaceObservations ?? [];
  ensure(Array.isArray(refs) && refs.length <= 8);
  const ids = new Set(),
    paths = new Set();
  for (const ref of refs) {
    exact(ref, ['id', 'evidencePath', 'observedAt', 'standaloneRevision', 'managedBridgeRevision']);
    pin(ref.id, /^ngm-f40-[a-z0-9-]{1,64}$/);
    pin(ref.evidencePath, PATH);
    time(ref.observedAt);
    pin(ref.standaloneRevision, SHA);
    pin(ref.managedBridgeRevision, SHA);
    ensure(!ids.has(ref.id) && !paths.has(ref.evidencePath));
    ids.add(ref.id);
    paths.add(ref.evidencePath);
  }
  return refs;
}

function source(value, expected) {
  exact(value, [
    'layer',
    'repository',
    'sourceRevision',
    'sourcePath',
    'sourceBlob',
    'workingTreeSha256',
    'observation',
    'names',
    'count',
  ]);
  for (const [key, want] of Object.entries(expected)) ensure(value[key] === want);
  pin(value.sourceRevision, SHA);
  pin(value.sourceBlob, SHA);
  pin(value.workingTreeSha256, HASH);
  bounded(value.count, 1, 256);
  ensure(Array.isArray(value.names) && value.names.length === value.count);
  let previous = '';
  for (const name of value.names) {
    pin(name, NAME);
    ensure(name > previous);
    previous = name;
  }
  return new Set(value.names);
}

/**
 * Validate the supported historical observation type only. The count-only
 * advertisement refers to an owner-private receipt; the published record
 * cannot independently establish membership, current host state or tool access.
 * This is a lexical comparison, not contract/schema/behavioral equivalence.
 */
export function validateToolSurfaceEvidence(value, ref) {
  toolSurfaceReferences({ toolSurfaceObservations: [ref] });
  exact(value, ['schemaVersion', 'kind', 'observedAt', 'standalone', 'managedBridge', 'hostAdvertisement']);
  ensure(value.schemaVersion === 1 && value.kind === 'literal_source_and_count_only_advertisement');
  time(value.observedAt);
  ensure(value.observedAt === ref.observedAt);
  const standalone = source(value.standalone, {
    layer: 'standalone_cli',
    repository: 'MulattoTech/MTerm-CLI',
    sourceRevision: ref.standaloneRevision,
    sourcePath: 'src/mcp.ts',
    observation: 'direct_literal_registrations',
  });
  const managed = source(value.managedBridge, {
    layer: 'managed_bridge',
    repository: 'MulattoTech/MTechLabs-Access',
    sourceRevision: ref.managedBridgeRevision,
    sourcePath: 'integrations/mcp-manager/lib/engineering-tools.mjs',
    observation: 'direct_literal_engineering_registrations',
  });
  const host = value.hostAdvertisement;
  exact(host, [
    'observation',
    'count',
    'matchedStandaloneLiteralCount',
    'matchedManagedLiteralCount',
    'privateReceiptSha256',
  ]);
  ensure(host.observation === 'reported_count_only');
  bounded(host.count, 1, 256);
  bounded(host.matchedStandaloneLiteralCount, 0, Math.min(host.count, standalone.size));
  bounded(host.matchedManagedLiteralCount, 0, Math.min(host.count, managed.size));
  pin(host.privateReceiptSha256, HASH);
  const shared = [...standalone].filter((name) => managed.has(name)).length;
  // Only a shared name can be counted by both overlaps.
  ensure(
    host.matchedStandaloneLiteralCount + host.matchedManagedLiteralCount - shared <= host.count,
  );
  return {
    id: ref.id,
    observedAt: ref.observedAt,
    evidencePath: ref.evidencePath,
    standaloneRevision: ref.standaloneRevision,
    managedBridgeRevision: ref.managedBridgeRevision,
    standaloneLiteralCount: standalone.size,
    managedEngineeringLiteralCount: managed.size,
    sharedLiteralNameCount: shared,
    reportedHostAdvertisedCount: host.count,
    reportedStandaloneAdvertisedOverlap: host.matchedStandaloneLiteralCount,
    reportedManagedAdvertisedOverlap: host.matchedManagedLiteralCount,
    contractParity: 'NOT_COMPARED',
    authorizedInvocation: 'NOT_VERIFIED',
    deployedBehavior: 'NOT_VERIFIED',
    wholeRequirementAcceptance: false,
  };
}
