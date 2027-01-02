// SPDX-License-Identifier: MIT
// Module: MTerm-CLI safe deterministic syntax/style diagnostics
import { SyntaxValidator } from '../editing/syntax-validator.js';
import { supportsBuiltinNormalization } from './formatter.js';

export interface LintDiagnostic {
  file: string;
  line: number;
  column: number;
  severity: 'error' | 'warning';
  ruleId?: string;
  message: string;
  fixable?: boolean;
}

export interface LintReport {
  file: string;
  clean: boolean;
  diagnostics: LintDiagnostic[];
  diagnosticCount: number;
  omittedDiagnosticCount: number;
  engine: string;
}

const MAX_LINT_DIAGNOSTICS = 200;

export class CodeLinter {
  /**
   * Performs bounded syntax and whitespace checks without launching npm, Ruff,
   * project-configured plugins, or any external executable. This is a heuristic
   * checker, not ESLint/PSScriptAnalyzer/Ruff parity.
   */
  static async lintFile(
    filePath: string,
    content?: string,
    options: { root?: string; displayPath?: string } = {},
  ): Promise<LintReport> {
    // Display labels do not participate in syntax or normalization decisions.
    const displayPath = options.displayPath ?? filePath;
    if (content === undefined) {
      return {
        file: displayPath,
        clean: false,
        diagnostics: [
          {
            file: displayPath,
            line: 1,
            column: 1,
            severity: 'error',
            ruleId: 'content-required',
            message: 'Bounded file content is required for the safe in-process linter.',
          },
        ],
        diagnosticCount: 1,
        omittedDiagnosticCount: 0,
        engine: 'builtin-syntax-style',
      };
    }
    const diagnostics: LintDiagnostic[] = [];
    let diagnosticCount = 0;
    let clean = true;
    // Bound retained entries, not the count or the error status.
    const recordDiagnostic = (diagnostic: LintDiagnostic): void => {
      diagnosticCount++;
      if (diagnostic.severity === 'error') clean = false;
      if (diagnostics.length < MAX_LINT_DIAGNOSTICS) diagnostics.push(diagnostic);
    };
    const syntax = SyntaxValidator.validate(content, filePath);
    const normalizationSupported = syntax.valid && supportsBuiltinNormalization(content, syntax.language);
    for (const diagnostic of syntax.diagnostics) {
      recordDiagnostic({
        file: displayPath,
        line: diagnostic.line,
        column: diagnostic.column,
        severity: diagnostic.severity,
        ruleId: 'syntax-error',
        message: diagnostic.message,
      });
    }

    // Match the parser's ECMAScript line boundaries for JS/TS diagnostics.
    // Other languages retain their existing LF/CRLF heuristic.
    const ecmaScript = syntax.language === 'javascript' || syntax.language === 'typescript';
    const lines = content.split(ecmaScript ? /\r\n|[\r\n\u2028\u2029]/ : /\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (line.length > 140 && !line.includes('http://') && !line.includes('https://')) {
        // Count Unicode code points, but retain one-based UTF-16 coordinates.
        let characterCount = 0;
        let column = 1;
        let firstExcessColumn = 0;
        for (const character of line) {
          characterCount++;
          if (characterCount === 141) firstExcessColumn = column;
          column += character.length;
        }
        if (characterCount > 140) {
          recordDiagnostic({
            file: displayPath,
            line: i + 1,
            column: firstExcessColumn,
            severity: 'warning',
            ruleId: 'max-line-length',
            message: `Line exceeds 140 characters (${characterCount} chars). Consider breaking it up.`,
          });
        }
      }
      const trailingWhitespace = /[ \t]+$/.exec(line);
      if (trailingWhitespace) {
        recordDiagnostic({
          file: displayPath,
          line: i + 1,
          column: trailingWhitespace.index + 1,
          severity: 'warning',
          ruleId: 'no-trailing-whitespace',
          message: 'Trailing whitespace found at end of line.',
          fixable: normalizationSupported,
        });
      }
    }
    return {
      file: displayPath,
      clean,
      diagnostics,
      diagnosticCount,
      omittedDiagnosticCount: diagnosticCount - diagnostics.length,
      engine: 'builtin-syntax-style',
    };
  }
}
