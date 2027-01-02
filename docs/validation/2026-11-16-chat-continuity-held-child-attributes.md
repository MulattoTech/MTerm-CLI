# Conversation retention: held-child native attributes and ABI checks

Date: November 16, 2026 UTC. Change: `2026-11-16-chat-continuity-held-child-attributes`.

## Implementation

The isolated experimental NtCreateFile relative-open diagnostic now checks expected x64 interop structure sizes before issuing native calls: UNICODE_STRING 16 bytes, OBJECT_ATTRIBUTES 48 bytes, IO_STATUS_BLOCK 16 bytes, FILE_ID_INFO 24 bytes, FILE_ATTRIBUTE_TAG_INFO 8 bytes. A size mismatch denies the probe.

After relative opening, the diagnostic asks `GetFileInformationByHandleEx` for `FileAttributeTagInfo` (class 9) on the **held child handle**, requiring the directory attribute and rejecting the reparse-point attribute. It no longer relies on a subsequent pathname-based Get-Item lookup to determine the opened child's type/reparse status. FILE_ID_INFO remains read from the same held handle.

Tests verify positive stable native identity, single-component path/traversal denials, namespace-like aliases, trailing-space names, and parent/leaf junction denial. Four focused Windows tests pass.

## Boundaries

This is stronger observation of the opened child, not proof of path continuity or permission to mutate. The parent path is still inspected by name before obtaining the root handle. Native marshalling signatures and platform behavior remain in need of independent review, and there is no handle-relative traversal of the entire path from a trusted root. The diagnostic is read-only and every output explicitly denies mutation. It is not connected to capture or ACL provisioning.
