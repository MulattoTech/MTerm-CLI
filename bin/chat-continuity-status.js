#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-owner-command (OpenAI / GPT-6; self-reported)
import { runOwnerStatus } from '../dist/conversation-retention-owner-command.js';

// Source-only, uninstalled owner utility. Intentionally no env/argv root override.
const root = 'H:\\MTechLabs\\ChatContinuity';
const result = await runOwnerStatus({
  localRoot: root,
  ownerSidFile: root + '\\config\\owner.sid',
  args: process.argv.slice(2),
});
process.stdout.write(result.output + '\n');
process.exitCode = result.exitCode;
