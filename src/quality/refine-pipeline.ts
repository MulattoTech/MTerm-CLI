// SPDX-License-Identifier: MIT
// Module: MTerm-CLI single-pass patch, syntax and heuristic refinement
import { SyntaxValidator } from '../editing/syntax-validator.js';
import {
  parseUnifiedDiff,
  applyHunks,
  createDiffPreviewReport,
  type DiffPreviewReport,
} from '../editing/semantic-editor.js';
import { CodeFormatter } from './formatter.js';
import { CodeLinter, type LintDiagnostic } from './linter.js';
import type { TypeCheckDiagnostic } from './typecheck.js';

export interface RefinePipelineOptions {
  path: string;
  /** Reporting identity only; validation and applicability still use path. */
  displayPath?: string;
  originalText: string;
  proposedPatch?: string;
  proposedContent?: string;
  autoFormat?: boolean;
  runLinter?: boolean;
  runTypeCheck?: boolean;
  autoFix?: boolean;
  maxAttempts?: number;
}

export interface RefinePipelineReport {
  /** Existing selected-check admission result, not full quality qualification. */
  ok: boolean;
  path: string;
  stagesPassed: string[];
  finalContent: string;
  changed: boolean;
  /** Result of the existing pre-format syntax check; null means not reached. */
  syntaxValid: boolean | null;
  syntaxStatus: 'not_reached' | 'passed' | 'failed';
  /** Null means no clean/dirty observation is available. */
  lintClean: boolean | null;
  lintStatus: 'not_requested' | 'not_reached' | 'passed' | 'failed';
  typeCheckClean: boolean | null;
  typeCheckStatus: 'not_requested' | 'not_applicable' | 'not_reached' | 'unavailable' | 'passed' | 'failed';
  lintDiagnostics: LintDiagnostic[];
  /** Null means the lint check was not performed. */
  lintDiagnosticCount: number | null;
  lintOmittedDiagnosticCount: number | null;
  typeCheckDiagnostics: TypeCheckDiagnostic[];
  diffPreview?: string;
  diffPreviewStatus?: DiffPreviewReport['diffPreviewStatus'];
  attemptsUsed: number;
  failureReason?: string;
}

export class RefineEngine {
  /**
   * Runs one deterministic check/normalization pass on proposed file changes.
   * No autonomous repair loop or project compiler is admitted by this interface.
   */
  static async run(options: RefinePipelineOptions): Promise<RefinePipelineReport> {
    const stagesPassed: string[] = [];
    const maxAttempts = options.maxAttempts || 3;
    let attemptsUsed = 0;
    let workingContent = options.proposedContent ?? options.originalText;

    // PASS 1: Patch Application (if a diff was provided)
    if (options.proposedPatch) {
      const parsedDiffs = parseUnifiedDiff(options.proposedPatch);
      if (parsedDiffs.length === 0 || !parsedDiffs[0] || parsedDiffs[0].hunks.length === 0) {
        return this.failureReport(
          options,
          stagesPassed,
          workingContent,
          'Failed to parse unified diff hunks.',
        );
      }

      const patchResult = applyHunks(options.originalText, parsedDiffs[0].hunks);
      if (!patchResult.ok) {
        return this.failureReport(
          options,
          stagesPassed,
          workingContent,
          patchResult.error || 'Diff hunk conflict.',
        );
      }

      workingContent = patchResult.patchedText;
      stagesPassed.push('pass-1:patch-applied');
    } else {
      stagesPassed.push('pass-1:direct-content-accepted');
    }

    // PASS 2: Syntactic AST Pre-Validation
    const syntaxResult = SyntaxValidator.validate(workingContent, options.path);
    if (!syntaxResult.valid) {
      const first = syntaxResult.diagnostics[0];
      const detail = first ? ` at line ${first.line}, col ${first.column}: ${first.message}` : '';
      return this.failureReport(
        options,
        stagesPassed,
        workingContent,
        `Syntax validation failed${detail}`,
        'failed',
      );
    }
    stagesPassed.push('pass-2:syntax-valid');

    // PASS 3: Automated Formatting
    if (options.autoFormat !== false) {
      const formatResult = await CodeFormatter.formatText(workingContent, options.path);
      workingContent = formatResult.formattedText;
      stagesPassed.push(
        formatResult.engine === 'builtin-preserve'
          ? 'pass-3:format-preserved'
          : `pass-3:formatted-via-${formatResult.engine}`,
      );
    }

    // PASS 4: Linting & Static Analysis
    let lintDiagnostics: LintDiagnostic[] = [];
    let lintDiagnosticCount: number | null = null;
    let lintOmittedDiagnosticCount: number | null = null;
    let lintClean: boolean | null = null;
    let lintStatus: RefinePipelineReport['lintStatus'] = 'not_requested';
    if (options.runLinter !== false) {
      const lintReport = await CodeLinter.lintFile(options.path, workingContent, {
        displayPath: options.displayPath ?? options.path,
      });
      lintDiagnostics = lintReport.diagnostics;
      lintDiagnosticCount = lintReport.diagnosticCount;
      lintOmittedDiagnosticCount = lintReport.omittedDiagnosticCount;
      lintClean = lintReport.clean;
      lintStatus = lintClean ? 'passed' : 'failed';
      if (lintClean) {
        stagesPassed.push('pass-4:lint-clean');
      } else {
        stagesPassed.push(`pass-4:lint-diagnostics-${lintDiagnosticCount}`);
      }
    }

    // PASS 5: TypeScript TypeCheck
    // This interface never admits compiler execution. Do not discover a project
    // or invoke TypeChecker merely to learn that permission is unavailable.
    // Preserve the existing .ts applicability and selected-check write refusal.
    const typeCheckRequired = Boolean(options.runTypeCheck && options.path.endsWith('.ts'));
    const typeCheckClean = null;
    const typeCheckDiagnostics: TypeCheckDiagnostic[] = [];
    const typeCheckStatus: RefinePipelineReport['typeCheckStatus'] = typeCheckRequired
      ? 'unavailable'
      : options.runTypeCheck
        ? 'not_applicable'
        : 'not_requested';
    if (typeCheckRequired) {
      stagesPassed.push('pass-5:typecheck-unavailable');
    }

    attemptsUsed = 1;
    const changed = workingContent !== options.originalText;
    const preview = changed
      ? createDiffPreviewReport(options.displayPath ?? options.path, options.originalText, workingContent)
      : undefined;

    return {
      ok: lintClean !== false && !typeCheckRequired,
      path: options.displayPath ?? options.path,
      stagesPassed,
      finalContent: workingContent,
      changed,
      syntaxValid: true,
      syntaxStatus: 'passed',
      lintClean,
      lintStatus,
      typeCheckClean,
      typeCheckStatus,
      lintDiagnostics,
      lintDiagnosticCount,
      lintOmittedDiagnosticCount,
      typeCheckDiagnostics,
      diffPreview: preview?.diffPreview,
      diffPreviewStatus: preview?.diffPreviewStatus,
      attemptsUsed,
      ...(typeCheckRequired
        ? {
            failureReason:
              'Typechecking was not performed because this refinement interface does not grant process-execution permission.',
          }
        : {}),
    };
  }

  private static failureReport(
    options: RefinePipelineOptions,
    stagesPassed: string[],
    content: string,
    reason: string,
    syntaxStatus: 'not_reached' | 'failed' = 'not_reached',
  ): RefinePipelineReport {
    return {
      ok: false,
      path: options.displayPath ?? options.path,
      stagesPassed,
      finalContent: content,
      changed: false,
      syntaxValid: syntaxStatus === 'failed' ? false : null,
      syntaxStatus,
      lintClean: null,
      lintStatus: 'not_reached',
      typeCheckClean: null,
      typeCheckStatus: 'not_reached',
      lintDiagnostics: [],
      lintDiagnosticCount: null,
      lintOmittedDiagnosticCount: null,
      typeCheckDiagnostics: [],
      attemptsUsed: 1,
      failureReason: reason,
    };
  }
}
