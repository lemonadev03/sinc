import { defineTheme } from "@astryxdesign/core/theme";

/**
 * sinc's tokens and component looks. After a change, run
 * `npx astryx theme build theme/sinc.ts` and commit the generated files.
 */

const ink = "#111111";
const body = "#4A4A50";
const details = "#6A6A70";
const edge = "#8F8E94";
const line = "#E8E7E4";
const disabledLabel = "#5C5C62";
const soft = "#F6F5F3";
const page = "#FFFFFF";
const attention = "#A34700";
const error = "#B42318";

const ease = "cubic-bezier(0.4, 0, 0.2, 1)";
const inactive = ':is(:disabled, [aria-disabled="true"])';
const inactiveButton = { backgroundColor: line, borderColor: line, color: disabledLabel, opacity: "1" };

export const sincTheme = defineTheme({
  name: "sinc",
  tokens: {
    "--color-accent": ink,
    "--color-accent-muted": line,
    "--color-on-accent": page,
    "--color-neutral": page,
    "--color-background-body": page,
    "--color-background-surface": page,
    "--color-background-card": page,
    "--color-background-popover": page,
    "--color-background-muted": soft,
    "--color-background-inverted": ink,
    "--color-overlay": "#11111159",
    "--color-overlay-hover": soft,
    "--color-overlay-pressed": line,
    "--color-text-primary": ink,
    "--color-text-secondary": details,
    "--color-text-disabled": disabledLabel,
    "--color-text-accent": ink,
    "--color-text-gray": body,
    "--color-text-red": error,
    "--color-icon-primary": ink,
    "--color-icon-secondary": details,
    "--color-icon-disabled": edge,
    "--color-icon-accent": ink,
    "--color-error": error,
    "--color-on-error": page,
    "--color-warning": attention,
    "--color-on-warning": page,
    "--color-border": line,
    "--color-border-emphasized": edge,
    "--color-skeleton": line,
    "--color-track": line,

    "--focus-outline-offset": "2px",
    "--radius-element": "10px",
    "--radius-container": "12px",
    "--radius-page": "16px",
    "--shadow-med": "0px 8px 24px #1111111F",
    "--shadow-high": "none",
    // Controls grow with the visitor's text size, a little slower than the text.
    "--size-element-sm": "max(44px, 2.475rem)",
    "--size-element-md": "max(44px, 2.475rem)",
    "--size-element-lg": "max(48px, 2.7rem)",

    "--duration-fast-min": "120ms",
    "--duration-fast": "160ms",
    "--duration-fast-max": "200ms",
    "--duration-medium-min": "200ms",
    "--duration-medium": "220ms",
    "--duration-medium-max": "240ms",
    "--ease-standard": ease,

    "--font-family-body": "var(--font-geist), -apple-system, sans-serif",
    "--font-family-heading": "var(--font-geist), -apple-system, sans-serif",

    // The seven sizes: 12, 14, 16, 20, 32, 40, 64.
    "--font-size-sm": "0.75rem",
    "--font-size-base": "0.875rem",
    "--font-size-lg": "1rem",
    "--font-size-xl": "1.25rem",
    "--font-size-2xl": "2rem",
    // The two largest keep their size when a visitor enlarges text, so long words still fit a phone.
    "--font-size-3xl": "40px",
    "--font-size-4xl": "64px",
    "--text-body-size": "var(--font-size-lg)",
    "--text-body-leading": "1.5",
    "--text-label-size": "var(--font-size-base)",
    "--text-label-weight": "500",
    "--text-label-leading": "1.42857",
    "--text-supporting-size": "var(--font-size-base)",
    "--text-supporting-leading": "1.42857",
    "--text-heading-1-size": "var(--font-size-2xl)",
    "--text-heading-1-leading": "1.25",
    "--text-heading-2-size": "var(--font-size-xl)",
    "--text-heading-2-leading": "1.4",
    "--text-heading-3-size": "var(--font-size-lg)",
    "--text-heading-3-weight": "500",
    "--text-heading-3-leading": "1.5",
  },
  components: {
    heading: {
      "level:1": { letterSpacing: "-0.04em" },
      "level:2": { letterSpacing: "-0.02em" },
    },
    text: {
      "color:body": { color: body },
      "color:warning": { color: attention },
      "color:error": { color: error },
      "size:sm": { lineHeight: "1.33333" },
    },
    button: {
      base: {
        border: `1px solid ${ink}`,
        paddingInline: "16px",
        fontWeight: "600",
        flexShrink: "0",
        [inactive]: inactiveButton,
      },
      "size:lg": { fontSize: "var(--font-size-lg)", lineHeight: "1.5" },
      "variant:secondary": { borderColor: edge, [inactive]: inactiveButton },
      "variant:destructive": { borderColor: error, [inactive]: inactiveButton },
      "variant:destructive-outline": { borderColor: edge, backgroundColor: page, color: error, [inactive]: inactiveButton },
    },
    field: { base: { gap: "8px", width: "100%" } },
    "field-label": { base: { color: ink, fontWeight: "500" } },
    "field-status": {
      base: { margin: "0", paddingInline: "0", paddingBlock: "0", backgroundColor: "transparent", fontWeight: "500", textWrap: "pretty" },
    },
    "field-status-icon": { base: { display: "none" } },
    "text-input": { base: { paddingInline: "16px" } },
    dialog: {
      base: { maxWidth: "calc(100vw - 32px)", borderRadius: "var(--radius-page)", "::backdrop": { backdropFilter: "none" } },
    },
    "popover-surface": { base: { marginBlock: "4px", boxShadow: "var(--shadow-med)" } },
    "dropdown-menu": { base: { padding: "8px", gap: "0", border: `1px solid ${line}`, maxHeight: "none" } },
    "dropdown-menu-item": {
      base: {
        minHeight: "48px",
        gap: "12px",
        paddingInline: "12px",
        paddingBlock: "0",
        borderRadius: "var(--radius-element)",
        fontSize: "var(--font-size-lg)",
        fontWeight: "500",
        alignItems: "center",
      },
    },
    "tab-list": { base: { gap: "24px" } },
    tab: {
      base: { height: "48px", paddingInline: "0", fontWeight: "500" },
      selected: { fontWeight: "600" },
    },
    "tab-indicator": { base: { insetInline: "0", bottom: "0", borderRadius: "0" } },
  },
});
