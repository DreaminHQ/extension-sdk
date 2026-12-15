import { DEFAULT_THEME } from "./jwt.js";
import type { DreaminDocumentLike, DreaminTheme } from "./types.js";

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const NAMED_RE = /^[a-zA-Z]{3,32}$/;
const FN_RE = /^(?:rgb|rgba|hsl|hsla)\(\s*[\d.,%\s/]+\)$/;

function isSafeColor(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (v.length === 0 || v.length > 64) return false;
  return HEX_RE.test(v) || NAMED_RE.test(v) || FN_RE.test(v);
}

function pickColor(theme: DreaminTheme, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = theme[key];
    if (isSafeColor(value)) return value.trim();
  }
  return undefined;
}

/**
 * Inject the host theme as CSS custom properties on `:root` so extensions
 * look native out of the box:
 *
 * ```css
 * body { background: var(--dhq-paper); color: var(--dhq-ink); }
 * a    { color: var(--dhq-accent); }
 * ```
 *
 * Only this SDK's `--dhq-*` properties and the host-portal names it mirrors
 * (`--paper`, `--ink`, `--sf-blue`, `--sf-deep`) are written. Unsanitised
 * values (anything that is not a plain colour) are dropped so a hostile host
 * payload cannot smuggle CSS into the extension page.
 */
export function applyTheme(theme: DreaminTheme, doc: DreaminDocumentLike): void {
  const root = doc?.documentElement;
  const style = root?.style as CSSStyleDeclaration | undefined;
  if (!style || typeof style.setProperty !== "function") return;

  const paper = pickColor(theme, "paper", "--dhq-paper", "--paper") ?? DEFAULT_THEME.paper;
  const ink = pickColor(theme, "ink", "--dhq-ink", "--ink") ?? DEFAULT_THEME.ink;
  const accent =
    pickColor(theme, "accent", "--dhq-accent", "--sf-blue", "--sf-deep", "--dhq-terra", "--dhq-teal") ??
    DEFAULT_THEME.accent;

  style.setProperty("--dhq-paper", paper);
  style.setProperty("--dhq-ink", ink);
  style.setProperty("--dhq-accent", accent);

  // GD-32 host theme extras, mirrored when the host supplied them.
  const surface = pickColor(theme, "surface", "--dhq-surface");
  const line = pickColor(theme, "line", "--dhq-line");
  const muted = pickColor(theme, "muted", "--dhq-muted");
  const inkSoft = pickColor(theme, "inkSoft", "--dhq-ink-2");
  if (surface) style.setProperty("--dhq-surface", surface);
  if (line) style.setProperty("--dhq-line", line);
  if (muted) style.setProperty("--dhq-muted", muted);
  if (inkSoft) style.setProperty("--dhq-ink-2", inkSoft);
  const font = theme.font;
  if (typeof font === "string" && font.trim().length > 0 && font.length <= 200 && !/[;{}<>]/.test(font)) {
    style.setProperty("--dhq-font-ui", font.trim());
  }

  // Mirror the portal's own token names so extension CSS written against
  // either naming scheme works.
  style.setProperty("--paper", paper);
  style.setProperty("--ink", ink);
  style.setProperty("--sf-blue", accent);
  style.setProperty("--sf-deep", ink);
}

/** Remove every custom property the SDK injected (used by `destroy()`). */
export function clearTheme(doc: DreaminDocumentLike): void {
  const style = doc?.documentElement?.style as CSSStyleDeclaration | undefined;
  if (!style || typeof style.removeProperty !== "function") return;
  for (const name of [
    "--dhq-paper",
    "--dhq-ink",
    "--dhq-accent",
    "--dhq-surface",
    "--dhq-line",
    "--dhq-muted",
    "--dhq-ink-2",
    "--dhq-font-ui",
    "--paper",
    "--ink",
    "--sf-blue",
    "--sf-deep",
  ]) {
    style.removeProperty(name);
  }
}
